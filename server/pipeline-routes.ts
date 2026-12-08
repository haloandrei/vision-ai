import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import type {
  DriveMediaFile,
  MediaProject,
  PipelineJobRecord,
  PipelineRun,
  PipelineStepId,
} from "../src/types.ts";
import type { RequestPrincipal } from "./auth.ts";
import {
  classifyMediaKind,
  ensureDriveFolder,
  extractOaiflowToken,
  fetchInfoelSchedulerUsage,
  inferOrientation,
  isDevBypass,
  listDriveFilesInFolder,
  listDriveFolders,
  moveDriveFileToFolder,
  pollInfoelSchedulerJob,
  streamDriveFile,
  submitToInfoelScheduler,
  uploadDriveFile,
} from "./oaiflow-media.ts";
import { SOTA_PIPELINE_MODELS } from "./pipeline-models.ts";
import type { JsonStore } from "./store.ts";

const DEFAULT_FOLDER_NAME = "Vision AI Studio";

const stepEnum = z.enum(["extract", "asset_prep", "video_gen", "lipsync", "postprocess"]);

const createFolderSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const createRunSchema = z.object({
  title: z.string().trim().min(1).max(160).default("Untitled Pipeline"),
  campaignId: z.string().trim().max(120).optional(),
  projectId: z.string().regex(/^proj-[\w-]+$/).optional(),
  folderId: z.string().trim().max(120).optional(),
  folderName: z.string().trim().min(1).max(120).optional(),
  orientation: z.enum(["landscape", "portrait"]).default("portrait"),
  sourceFileIds: z.array(z.string().trim().min(1)).max(12).default([]),
});

const patchRunSchema = z.object({
  orientation: z.enum(["landscape", "portrait"]).optional(),
  sourceFileIds: z.array(z.string().trim().min(1)).max(12).optional(),
  artifacts: z
    .object({
      poseFileId: z.string().optional(),
      depthFileId: z.string().optional(),
      maskFileId: z.string().optional(),
      avatarFileId: z.string().optional(),
      backgroundFileId: z.string().optional(),
      generatedVideoFileId: z.string().optional(),
      lipSyncedVideoFileId: z.string().optional(),
      finalVideoFileId: z.string().optional(),
      audioFileId: z.string().optional(),
    })
    .optional(),
  stepStates: z.partialRecord(stepEnum, z.enum(["pending", "skipped", "queued", "running", "ready", "failed"])).optional(),
});

const executeStepSchema = z.object({
  step: stepEnum,
  model: z.string().trim().min(1).max(80),
  prompt: z.string().trim().max(4000).optional(),
  negativePrompt: z.string().trim().max(2000).optional(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional(),
  durationSeconds: z.number().int().min(2).max(30).optional(),
  assetRole: z.enum(["avatar", "background"]).optional(),
  sourceFileId: z.string().trim().optional(),
  startImageFileId: z.string().trim().optional(),
  poseFileId: z.string().trim().optional(),
  depthFileId: z.string().trim().optional(),
  maskFileId: z.string().trim().optional(),
  audioFileId: z.string().trim().optional(),
  referenceFileIds: z.array(z.string().trim()).max(4).optional(),
  extractors: z.array(z.string().trim()).max(3).optional(),
  targetLabel: z.string().trim().max(160).optional(),
  fps: z.number().int().min(16).max(120).optional(),
  upscaleFactor: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
  ttsText: z.string().trim().max(2000).optional(),
  ttsLanguage: z.enum(["en", "ro"]).optional(),
});

function assignJobResultToArtifacts(
  run: PipelineRun,
  step: PipelineStepId,
  model: string,
  fileId: string,
  assetRole?: "avatar" | "background",
) {
  if (step === "extract") {
    if (model === "dwpose") run.artifacts.poseFileId = fileId;
    else if (model.startsWith("depth-anything")) run.artifacts.depthFileId = fileId;
    else run.artifacts.maskFileId = fileId;
  } else if (step === "asset_prep") {
    if (assetRole === "background") run.artifacts.backgroundFileId = fileId;
    else run.artifacts.avatarFileId = fileId;
  } else if (step === "video_gen") {
    run.artifacts.generatedVideoFileId = fileId;
  } else if (step === "lipsync") {
    run.artifacts.lipSyncedVideoFileId = fileId;
  } else if (step === "postprocess") {
    run.artifacts.finalVideoFileId = fileId;
  }
}

export function registerPipelineRoutes(
  api: Router,
  store: JsonStore,
  options: {
    requireRoles: (...roles: ("admin" | "associate" | "viewer")[]) => any;
    asyncRoute: (handler: (req: Request, res: Response) => Promise<unknown>) => any;
    canViewProject: (project: MediaProject, user: RequestPrincipal) => boolean;
  },
) {
  const { requireRoles, asyncRoute, canViewProject } = options;
  const mediaRoot = resolve(dirname(store.filePath), "pipeline-media");
  const mediaId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/;
  const mediaTypes = new Set(["video/mp4", "video/webm", "image/png", "image/jpeg", "image/webp", "audio/wav", "audio/mpeg", "audio/mp4"]);

  function canAccessRun(run: PipelineRun, user: RequestPrincipal, projects: MediaProject[]) {
    if (run.organizationId !== user.currentOrgId) return false;
    if (!run.projectId) return true;
    const project = projects.find((item) => item.id === run.projectId && item.organizationId === run.organizationId);
    return !!project && canViewProject(project, user);
  }

  function visibleRun(id: string, user: RequestPrincipal) {
    const state = store.snapshot();
    return state.pipelineRuns.find((run) => run.id === id && canAccessRun(run, user, state.mediaProjects));
  }

  api.get("/pipeline/runs/:id/media/:fileId", (req, res, next) => {
    const id = String(req.params.id);
    const fileId = String(req.params.fileId);
    const asset = mediaId.test(id) && mediaId.test(fileId)
      ? visibleRun(id, res.locals.principal)?.importedMedia?.[fileId]
      : undefined;
    if (!asset || !mediaTypes.has(asset.mimeType)) {
      return res.status(404).json({ error: { code: "MEDIA_NOT_FOUND", message: "Pipeline media not found." } });
    }

    res.sendFile(fileId, {
      root: resolve(mediaRoot, id),
      cacheControl: false,
      headers: { "Content-Type": asset.mimeType, "Cache-Control": "private, no-store" },
    }, (error) => {
      if (!error || res.destroyed) return;
      if (res.headersSent) return next(error);
      const { status, headers } = error as Error & { status?: number; headers?: Record<string, string> };
      if (status === 416) return res.set(headers ?? {}).status(416).end();
      return res.status(404).json({ error: { code: "MEDIA_NOT_FOUND", message: "Pipeline media not found." } });
    });
  });

  api.get(
    "/drive/folders",
    asyncRoute(async (req, res) => {
      const requestedDefault = String(req.query.defaultName || DEFAULT_FOLDER_NAME);
      const token = extractOaiflowToken(req);
      if (isDevBypass() || !token) {
        if (!isDevBypass()) {
          return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to access Drive storage." } });
        }
        let folders = store.snapshot().devDriveFolders;
        let designated = folders.find((f) => f.name.toLowerCase() === requestedDefault.toLowerCase());
        if (!designated) {
          designated = {
            id: `folder-${randomUUID().slice(0, 8)}`,
            name: requestedDefault,
            parentId: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          await store.update((draft) => {
            draft.devDriveFolders.push(designated!);
          });
          folders = store.snapshot().devDriveFolders;
        }
        return res.json({ folders, designatedFolder: designated });
      }

      const designated = await ensureDriveFolder(token, requestedDefault);
      const folders = await listDriveFolders(token);
      return res.json({ folders, designatedFolder: designated });
    }),
  );

  api.post(
    "/drive/folders",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const body = createFolderSchema.parse(req.body);
      const token = extractOaiflowToken(req);
      if (isDevBypass() && !token) {
        const existing = store.snapshot().devDriveFolders.find((f) => f.name.toLowerCase() === body.name.toLowerCase());
        if (existing) return res.json({ folder: existing });
        const folder = {
          id: `folder-${randomUUID().slice(0, 8)}`,
          name: body.name,
          parentId: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        await store.update((draft) => {
          draft.devDriveFolders.push(folder);
        });
        return res.status(201).json({ folder });
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to create Drive folders." } });
      }
      const folder = await ensureDriveFolder(token, body.name);
      return res.status(201).json({ folder });
    }),
  );

  api.get(
    "/drive/files",
    asyncRoute(async (req, res) => {
      const folderId = typeof req.query.folderId === "string" && req.query.folderId ? req.query.folderId : null;
      const token = extractOaiflowToken(req);
      if (isDevBypass() && !token) {
        const files = store
          .snapshot()
          .devDriveFiles.filter((f) => !folderId || f.folderId === folderId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return res.json({ files });
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to browse Drive files." } });
      }
      const files = await listDriveFilesInFolder(token, folderId);
      return res.json({ files });
    }),
  );

  api.post(
    "/drive/upload",
    requireRoles("admin", "associate"),
    express.raw({ type: "application/octet-stream", limit: "256mb" }),
    asyncRoute(async (req, res) => {
      const filename = String(req.query.filename || req.headers["x-file-name"] || "upload.bin").trim();
      const contentType = String(req.query.contentType || req.headers["x-content-type"] || "application/octet-stream").trim();
      const folderId = typeof req.query.folderId === "string" && req.query.folderId
        ? req.query.folderId
        : typeof req.headers["x-folder-id"] === "string" && req.headers["x-folder-id"]
          ? req.headers["x-folder-id"]
          : null;
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!body.length) {
        return res.status(400).json({ error: { code: "EMPTY_UPLOAD", message: "Upload body cannot be empty." } });
      }

      const token = extractOaiflowToken(req);
      if (isDevBypass() && !token) {
        const kind = classifyMediaKind(contentType, filename);
        const orientation = inferOrientation(filename);
        const id = randomUUID();
        const file: DriveMediaFile = {
          id,
          folderId: folderId || "folder-vision-ai-studio",
          filename,
          description: "Uploaded in Vision AI Studio",
          mimeType: contentType,
          sizeBytes: body.length,
          createdAt: new Date().toISOString(),
          kind,
          orientation,
          width: orientation === "portrait" ? 480 : 832,
          height: orientation === "portrait" ? 832 : 480,
          streamUrl:
            kind === "video"
              ? "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4"
              : "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=800&q=80",
          posterUrl:
            "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=800&q=80",
          thumbnailUrl:
            "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=800&q=80",
        };
        await store.update((draft) => {
          draft.devDriveFiles.unshift(file);
        });
        return res.status(201).json({ file });
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to upload to Drive." } });
      }
      const file = await uploadDriveFile(token, folderId, filename, contentType, body);
      return res.status(201).json({ file });
    }),
  );

  api.get(
    "/drive/files/:id/stream",
    asyncRoute(async (req, res) => {
      const fileId = String(req.params.id || "");
      const variant = String(req.query.variant || "original");
      const format = typeof req.query.format === "string" ? req.query.format : undefined;
      const token = extractOaiflowToken(req);
      if (isDevBypass() && !token) {
        const file = store.snapshot().devDriveFiles.find((f) => f.id === fileId);
        if (!file) return res.status(404).json({ error: { code: "NOT_FOUND", message: "File not found." } });
        return res.redirect(variant === "poster" || variant === "thumbnail" ? file.posterUrl : file.streamUrl);
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to stream files." } });
      }
      await streamDriveFile(req, res, token, fileId, variant, format);
    }),
  );

  api.get(
    "/pipeline/models",
    asyncRoute(async (req, res) => {
      const token = extractOaiflowToken(req);
      if (isDevBypass() && !token) {
        return res.json({
          models: SOTA_PIPELINE_MODELS,
          scheduler: {
            connected: true,
            mode: "dev",
            models: SOTA_PIPELINE_MODELS.map((m) => m.id),
            limits: { allowed: true, runsPerDay: 200, runsPerMinute: 10 },
            usage: { runsLastMinute: 0, runsLastDay: 1 },
          },
        });
      }
      const scheduler = token
        ? await fetchInfoelSchedulerUsage(token)
        : { connected: false, mode: "oaiflow" as const, models: [] };
      return res.json({ models: SOTA_PIPELINE_MODELS, scheduler });
    }),
  );

  api.get("/pipeline/runs", (req, res) => {
    const user = res.locals.principal as RequestPrincipal;
    const campaignId = typeof req.query.campaignId === "string" ? req.query.campaignId : undefined;
    const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
    const state = store.snapshot();
    const runs = state.pipelineRuns
      .filter((run) => canAccessRun(run, user, state.mediaProjects))
      .filter((run) => (!campaignId || run.campaignId === campaignId) && (!projectId || run.projectId === projectId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ runs });
  });

  api.post(
    "/pipeline/runs",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const input = createRunSchema.parse(req.body ?? {});
      const user = res.locals.principal;
      const orgId = user.currentOrgId || store.snapshot().organizations[0]?.id || "org-acme-media";
      if (input.projectId && !store.snapshot().mediaProjects.some((project) =>
        project.id === input.projectId && project.organizationId === orgId && canViewProject(project, user)
      )) {
        return res.status(404).json({ error: { code: "PROJECT_NOT_FOUND", message: "Media project not found." } });
      }
      const token = extractOaiflowToken(req);

      let folderId = input.folderId || "";
      const folderName = input.folderName || DEFAULT_FOLDER_NAME;
      if (!folderId) {
        if (isDevBypass() && !token) {
          folderId =
            store.snapshot().devDriveFolders.find((f) => f.name.toLowerCase() === folderName.toLowerCase())?.id ??
            "folder-vision-ai-studio";
        } else if (token) {
          folderId = (await ensureDriveFolder(token, folderName)).id;
        }
      }

      const now = new Date().toISOString();
      const run: PipelineRun = {
        id: `pipe-${randomUUID().slice(0, 8)}`,
        organizationId: orgId,
        title: input.title,
        campaignId: input.campaignId,
        projectId: input.projectId,
        folderId,
        folderName,
        orientation: input.orientation,
        sourceFileIds: input.sourceFileIds,
        artifacts: {},
        steps: {
          extract: "pending",
          asset_prep: "pending",
          video_gen: "pending",
          lipsync: "pending",
          postprocess: "pending",
        },
        jobs: [],
        createdAt: now,
        updatedAt: now,
      };
      await store.update((draft) => {
        draft.pipelineRuns.unshift(run);
      });
      return res.status(201).json({ run });
    }),
  );

  api.patch(
    "/pipeline/runs/:id",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const input = patchRunSchema.parse(req.body ?? {});
      const runId = String(req.params.id);
      if (!visibleRun(runId, res.locals.principal)) {
        return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      }
      let updated: PipelineRun | undefined;
      await store.update((draft) => {
        const run = draft.pipelineRuns.find((r) => r.id === runId);
        if (!run) return;
        if (input.orientation) run.orientation = input.orientation;
        if (input.sourceFileIds) run.sourceFileIds = input.sourceFileIds;
        if (input.artifacts) run.artifacts = { ...run.artifacts, ...input.artifacts };
        if (input.stepStates) run.steps = { ...run.steps, ...input.stepStates };
        run.updatedAt = new Date().toISOString();
        updated = structuredClone(run);
      });
      if (!updated) return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      return res.json({ run: updated });
    }),
  );

  api.post(
    "/pipeline/runs/:id/execute",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const runId = String(req.params.id);
      const input = executeStepSchema.parse(req.body);
      const existing = visibleRun(runId, res.locals.principal);
      if (!existing) {
        return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      }
      const token = extractOaiflowToken(req);
      const aspectRatio = input.aspectRatio ?? (existing.orientation === "portrait" ? "9:16" : "16:9");

      if (isDevBypass() && !token) {
        const jobId = randomUUID();
        const fileId = randomUUID();
        const isImage = input.step === "asset_prep";
        const newFile: DriveMediaFile = {
          id: fileId,
          folderId: existing.folderId || "folder-vision-ai-studio",
          filename: `${input.step}-${input.model}-${existing.orientation === "portrait" ? "9x16" : "16x9"}.${isImage ? "png" : "mp4"}`,
          description: `Generated via infoelai scheduler (${input.model})`,
          mimeType: isImage ? "image/png" : "video/mp4",
          sizeBytes: isImage ? 1_048_576 : 4_194_304,
          createdAt: new Date().toISOString(),
          kind: isImage ? "image" : "video",
          orientation: existing.orientation,
          width: existing.orientation === "portrait" ? 480 : 832,
          height: existing.orientation === "portrait" ? 832 : 480,
          durationSeconds: input.durationSeconds ?? 5,
          streamUrl: isImage
            ? "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=800&q=80"
            : "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
          posterUrl: "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80",
          thumbnailUrl: "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80",
        };
        const job: PipelineJobRecord = {
          id: jobId,
          step: input.step,
          model: input.model,
          assetRole: input.assetRole,
          status: "ready",
          fileId,
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
        };
        let updated: PipelineRun | undefined;
        await store.update((draft) => {
          draft.devDriveFiles.unshift(newFile);
          const run = draft.pipelineRuns.find((r) => r.id === runId)!;
          run.steps[input.step] = "ready";
          assignJobResultToArtifacts(run, input.step, input.model, fileId, input.assetRole);
          if (input.step === "lipsync" && input.audioFileId) run.artifacts.audioFileId = input.audioFileId;
          run.jobs.unshift(job);
          run.updatedAt = new Date().toISOString();
          updated = structuredClone(run);
        });
        return res.status(202).json({ run: updated, job, file: newFile });
      }

      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to queue jobs on infoelai." } });
      }

      const submitted = await submitToInfoelScheduler(token, {
        step: input.step,
        model: input.model,
        prompt: input.prompt,
        negativePrompt: input.negativePrompt,
        aspectRatio,
        durationSeconds: input.durationSeconds,
        folderId: existing.folderId || undefined,
        sourceFileId: input.sourceFileId ?? existing.sourceFileIds[0],
        startImageFileId: input.startImageFileId ?? existing.artifacts.avatarFileId ?? existing.artifacts.backgroundFileId,
        poseFileId: input.poseFileId ?? existing.artifacts.poseFileId,
        depthFileId: input.depthFileId ?? existing.artifacts.depthFileId,
        maskFileId: input.maskFileId ?? existing.artifacts.maskFileId,
        audioFileId: input.audioFileId ?? existing.artifacts.audioFileId,
        referenceFileIds:
          input.referenceFileIds ??
          [existing.artifacts.avatarFileId, existing.artifacts.backgroundFileId].filter((v): v is string => Boolean(v)),
        extractors: input.extractors,
        targetLabel: input.targetLabel,
        fps: input.fps,
        upscaleFactor: input.upscaleFactor,
        ttsText: input.ttsText,
        ttsLanguage: input.ttsLanguage,
      });

      const job: PipelineJobRecord = {
        id: submitted.id,
        step: input.step,
        model: submitted.model || input.model,
        assetRole: input.assetRole,
        status: submitted.status === "running" ? "running" : "queued",
        createdAt: new Date().toISOString(),
      };
      let updated: PipelineRun | undefined;
      await store.update((draft) => {
        const run = draft.pipelineRuns.find((r) => r.id === runId)!;
        run.steps[input.step] = job.status;
        if (input.step === "lipsync" && input.audioFileId) run.artifacts.audioFileId = input.audioFileId;
        run.jobs.unshift(job);
        run.updatedAt = new Date().toISOString();
        updated = structuredClone(run);
      });
      return res.status(202).json({ run: updated, job });
    }),
  );

  api.get(
    "/pipeline/runs/:id/jobs/:jobId",
    asyncRoute(async (req, res) => {
      const runId = String(req.params.id);
      const jobId = String(req.params.jobId);
      const assetRole = req.query.assetRole === "background" ? "background" : "avatar";
      const runSnapshot = visibleRun(runId, res.locals.principal);
      if (!runSnapshot) {
        return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      }
      const existingJob = runSnapshot.jobs.find((j) => j.id === jobId);
      if (!existingJob) {
        return res.status(404).json({ error: { code: "JOB_NOT_FOUND", message: "Job not found on pipeline run." } });
      }
      const token = extractOaiflowToken(req);
      if (existingJob.provider === "external" || (isDevBypass() && !token) || existingJob.status === "ready" || existingJob.status === "failed") {
        return res.json({ run: runSnapshot, job: existingJob });
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to check job status." } });
      }
      const remote = await pollInfoelSchedulerJob(token, jobId);
      const fileId = typeof remote?.result?.fileId === "string" ? remote.result.fileId : undefined;
      const audioFileId = typeof remote?.result?.audioFileId === "string" ? remote.result.audioFileId : undefined;
      if (remote.status === "ready" && runSnapshot.folderId) {
        await Promise.all([fileId, audioFileId].filter((id): id is string => !!id).map((id) =>
          moveDriveFileToFolder(token, id, runSnapshot.folderId).catch(() => undefined)
        ));
      }
      let updated: PipelineRun | undefined;
      let updatedJob: PipelineJobRecord | undefined;
      await store.update((draft) => {
        const run = draft.pipelineRuns.find((r) => r.id === runId)!;
        const job = run.jobs.find((j) => j.id === jobId)!;
        job.status = remote.status;
        job.finishedAt = remote.finishedAt ?? null;
        if (remote.error) job.error = remote.error;
        if (fileId) {
          job.fileId = fileId;
          assignJobResultToArtifacts(run, job.step, job.model, fileId, job.assetRole ?? assetRole);
        }
        if (job.step === "lipsync" && audioFileId) run.artifacts.audioFileId = audioFileId;
        run.steps[job.step] = remote.status;
        run.updatedAt = new Date().toISOString();
        updated = structuredClone(run);
        updatedJob = structuredClone(job);
      });
      return res.json({ run: updated, job: updatedJob });
    }),
  );
}
