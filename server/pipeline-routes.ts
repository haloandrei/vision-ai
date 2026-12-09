import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import express, { type Request, type Response, type Router } from "express";
import { z } from "zod";
import type {
  DriveMediaFile,
  MediaProject,
  PipelineJobRecord,
  PipelineRun,
  PipelineStepId,
  PublicSentiment,
  SentimentPrompt,
} from "../src/types.ts";
import type { RequestPrincipal } from "./auth.ts";
import { UnifiedGpuQueueManager } from "./gpu-queue.ts";
import {
  getGoogleFlowConfigStatus,
  pollGoogleVeoJob,
  resolveGoogleFlowApiKey,
  saveGoogleFlowApiKey,
  submitGoogleVeoJob,
  type VeoReferenceImage,
} from "./google-veo.ts";
import {
  classifyMediaKind,
  collectJobOutputs,
  downloadDriveFileBytes,
  ensureDriveFolder,
  extractOaiflowToken,
  fetchInfoelSchedulerUsage,
  generateNarration,
  generateInfoelText,
  getDriveFile,
  inferOrientation,
  isDevBypass,
  listDriveFilesInFolder,
  listDriveFolders,
  moveDriveFileToFolder,
  PipelineServiceError,
  pollInfoelSchedulerJob,
  streamDriveFile,
  uploadDriveFile,
} from "./oaiflow-media.ts";
import { SOTA_PIPELINE_MODELS } from "./pipeline-models.ts";
import { reviewPersonas, sentimentPersonas } from "./public-sentiment.ts";
import type { JsonStore } from "./store.ts";

const DEFAULT_FOLDER_NAME = "Vision AI Studio";

const stepEnum = z.enum(["extract", "asset_prep", "video_gen", "narration", "lipsync", "postprocess", "sentiment"]);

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
  folderId: z.string().trim().max(120).optional(),
  sourceFileIds: z.array(z.string().trim().min(1)).max(12).optional(),
  artifacts: z
    .object({
      poseFileId: z.string().optional(),
      faceFileId: z.string().optional(),
      depthFileId: z.string().optional(),
      maskFileId: z.string().optional(),
      avatarFileId: z.string().optional(),
      backgroundFileId: z.string().optional(),
      backgroundVideoFileId: z.string().optional(),
      generatedVideoFileId: z.string().optional(),
      lipSyncedVideoFileId: z.string().optional(),
      finalVideoFileId: z.string().optional(),
      audioFileId: z.string().optional(),
    })
    .optional(),
  narration: z.object({ text: z.string().trim().min(1).max(2000), language: z.enum(["en", "ro"]) }).optional(),
  stepStates: z.partialRecord(stepEnum, z.enum(["pending", "skipped", "waiting_gpu", "queued", "running", "ready", "failed"])).optional(),
});

const googleFlowKeySchema = z.object({
  apiKey: z.string().max(300),
});

const executeStepSchema = z.object({
  step: stepEnum.exclude(["narration", "sentiment"]),
  model: z.string().trim().min(1).max(80),
  provider: z.enum(["infoelai", "google_flow"]).optional(),
  googleApiKey: z.string().trim().max(300).optional(),
  saveGoogleApiKey: z.boolean().optional(),
  folderId: z.string().trim().max(120).optional(),
  prompt: z.string().trim().max(4000).optional(),
  negativePrompt: z.string().trim().max(2000).optional(),
  aspectRatio: z.enum(["16:9", "9:16", "1:1"]).optional(),
  durationSeconds: z.number().int().min(2).max(30).optional(),
  assetRole: z.enum(["avatar", "background"]).optional(),
  sourceFileId: z.string().trim().optional(),
  startImageFileId: z.string().trim().optional(),
  poseFileId: z.string().trim().optional(),
  faceFileId: z.string().trim().optional(),
  depthFileId: z.string().trim().optional(),
  maskFileId: z.string().trim().optional(),
  backgroundVideoFileId: z.string().trim().optional(),
  audioFileId: z.string().trim().optional(),
  referenceFileIds: z.array(z.string().trim()).max(4).optional(),
  extractors: z.array(z.string().trim()).max(3).optional(),
  targetLabel: z.string().trim().max(160).optional(),
  fps: z.number().int().min(16).max(120).optional(),
  upscaleFactor: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
  ttsText: z.string().trim().max(2000).optional(),
  ttsLanguage: z.enum(["en", "ro"]).optional(),
});

function pipelinePrompts(step: PipelineStepId, input: {
  prompt?: unknown; negativePrompt?: unknown; assetRole?: unknown; ttsText?: unknown; targetLabel?: unknown; ttsLanguage?: unknown;
}): SentimentPrompt[] {
  const subject = step === "video_gen" ? "Video" : step === "asset_prep"
    ? (input.assetRole === "background" ? "Background" : "Avatar") : step === "extract" ? "Extraction" : "Audio";
  const values: [string, unknown][] = [
    [`${subject} prompt`, input.prompt],
    [`${subject} negative prompt`, input.negativePrompt],
    ["Mask target", input.targetLabel],
    ["Audio and lip-sync dialogue", input.ttsText],
  ];
  return values.flatMap(([label, text]) => typeof text === "string" && text.trim()
    ? [{ label, text: text.trim() }] : []);
}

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
    gpuQueue?: UnifiedGpuQueueManager;
  },
) {
  const { requireRoles, asyncRoute, canViewProject } = options;
  const gpuQueue = options.gpuQueue ?? new UnifiedGpuQueueManager(store);
  const activeSentiment = new Set<string>();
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
      if (!error || req.aborted || res.destroyed || (error as NodeJS.ErrnoException).code === "ECONNABORTED") return;
      if (res.headersSent) return next(error);
      const { status, headers } = error as Error & { status?: number; headers?: Record<string, string> };
      if (status === 416) return res.set(headers ?? {}).status(416).end();
      return res.status(404).json({ error: { code: "MEDIA_NOT_FOUND", message: "Pipeline media not found." } });
    });
  });

  api.get(
    "/pipeline/google-flow-config",
    asyncRoute(async (_req, res) => {
      const status = await getGoogleFlowConfigStatus(store.filePath);
      res.json(status);
    }),
  );

  api.put(
    "/pipeline/google-flow-config",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const user = res.locals.principal as RequestPrincipal;
      if (!user.quotaAllowed) {
        throw new PipelineServiceError(
          403,
          "QUOTA_REQUIRED",
          `Account ${user.email} is not registered for pipeline quota.`
        );
      }
      const { apiKey } = googleFlowKeySchema.parse(req.body ?? {});
      const status = await saveGoogleFlowApiKey(store.filePath, apiKey);
      res.json(status);
    }),
  );

  api.get(
    "/pipeline/queue",
    asyncRoute(async (req, res) => {
      const user = res.locals.principal as RequestPrincipal;
      gpuQueue.resumeOwnerJobs(user.id, user.currentOrgId, extractOaiflowToken(req));
      await gpuQueue.refreshRemoteGpu();
      res.json(gpuQueue.getSnapshot(user.currentOrgId));
    }),
  );

  api.get(
    "/pipeline/queue/stream",
    asyncRoute(async (req, res) => {
      const user = res.locals.principal as RequestPrincipal;
      gpuQueue.resumeOwnerJobs(user.id, user.currentOrgId, extractOaiflowToken(req));
      await gpuQueue.refreshRemoteGpu();
      gpuQueue.subscribe(user.currentOrgId, res);
    }),
  );

  api.delete(
    "/pipeline/queue/:jobId",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const user = res.locals.principal as RequestPrincipal;
      const jobId = String(req.params.jobId);
      const result = await gpuQueue.cancelWaitingJob(jobId, user.currentOrgId);
      res.json({ ...result, queue: gpuQueue.getSnapshot(user.currentOrgId) });
    }),
  );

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

  api.get("/drive/files/:id", asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    const token = extractOaiflowToken(req);
    if (token) return res.json({ file: await getDriveFile(token, id) });
    const file = isDevBypass() ? store.snapshot().devDriveFiles.find((item) => item.id === id) : undefined;
    if (!file) throw new PipelineServiceError(404, "DRIVE_FILE_UNAVAILABLE", "Could not read the selected Drive file.");
    return res.json({ file });
  }));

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
      .filter((run) => {
        if (projectId || campaignId) {
          return (!campaignId || run.campaignId === campaignId) && (!projectId || run.projectId === projectId);
        }
        return Boolean(run.projectId) || !run.ownerUserId || run.ownerUserId === user.id;
      })
      .sort((a, b) => {
        const aOwn = a.ownerUserId === user.id ? 1 : 0;
        const bOwn = b.ownerUserId === user.id ? 1 : 0;
        if (aOwn !== bOwn) return bOwn - aOwn;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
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
        ownerUserId: user.id,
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
          narration: "pending",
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
        if (input.folderId !== undefined) run.folderId = input.folderId;
        if (input.sourceFileIds) run.sourceFileIds = input.sourceFileIds;
        if (input.artifacts) run.artifacts = { ...run.artifacts, ...input.artifacts };
        if (input.narration) {
          run.narration = input.narration;
          run.steps.narration = "ready";
        }
        if (input.stepStates) run.steps = { ...run.steps, ...input.stepStates };
        run.updatedAt = new Date().toISOString();
        updated = structuredClone(run);
      });
      if (!updated) return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      return res.json({ run: updated });
    }),
  );

  api.post(
    "/pipeline/runs/:id/narration",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const user = res.locals.principal as RequestPrincipal;
      const run = visibleRun(String(req.params.id), user);
      if (!run) throw new PipelineServiceError(404, "PIPELINE_NOT_FOUND", "Pipeline run not found.");
      if (!user.quotaAllowed) throw new PipelineServiceError(403, "QUOTA_REQUIRED", "Pipeline quota is required.");
      const token = extractOaiflowToken(req);
      if (!token) throw new PipelineServiceError(401, "OAIFLOW_TOKEN_REQUIRED", "Sign in via OAIFLow to generate narration.");
      const { brief, language, seconds } = z.object({
        brief: z.string().trim().min(1).max(2000),
        language: z.enum(["en", "ro"]),
        seconds: z.number().int().min(2).max(30)
      }).parse(req.body);
      const text = await generateNarration(token, brief, language, seconds);
      await store.update((draft) => {
        const current = draft.pipelineRuns.find((item) => item.id === run.id);
        if (current) current.narrationBrief = brief;
      });
      res.json({ script: { text, language } });
    }),
  );

  api.get("/pipeline/runs/:id/sentiment", asyncRoute(async (req, res) => {
    const run = visibleRun(String(req.params.id), res.locals.principal);
    if (!run) throw new PipelineServiceError(404, "PIPELINE_NOT_FOUND", "Pipeline run not found.");
    const sentiment = run.sentiment?.status === "running" && !activeSentiment.has(run.id)
      ? { ...run.sentiment, status: "failed" as const, error: "Generation stopped before it finished. Generate the reviews again." }
      : run.sentiment;
    res.json({ sentiment, personas: sentimentPersonas });
  }));

  api.post("/pipeline/runs/:id/sentiment", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const user = res.locals.principal as RequestPrincipal;
    const run = visibleRun(String(req.params.id), user);
    if (!run) throw new PipelineServiceError(404, "PIPELINE_NOT_FOUND", "Pipeline run not found.");
    if (!user.quotaAllowed) throw new PipelineServiceError(403, "QUOTA_REQUIRED", "Pipeline quota is required.");
    const token = extractOaiflowToken(req);
    if (!token) throw new PipelineServiceError(401, "OAIFLOW_TOKEN_REQUIRED", "Sign in via OAIFLow to generate persona reviews.");
    if (activeSentiment.has(run.id)) throw new PipelineServiceError(409, "SENTIMENT_RUNNING", "Reviews are already generating.");
    const { videoPrompt } = z.object({ videoPrompt: z.string().trim().max(4000).optional() }).parse(req.body ?? {});
    const legacy = new Map(store.snapshot().gpuQueue.filter((entry) => entry.runId === run.id).map((entry) => [entry.id, entry.payload]));
    const history = run.jobs.flatMap((job) => job.prompts ?? pipelinePrompts(job.step, legacy.get(job.id) ?? {}));
    const prompts: SentimentPrompt[] = [];
    if (run.narration) prompts.push({ label: "Saved dialogue", text: run.narration.text, language: run.narration.language });
    if (run.narrationBrief) prompts.push({ label: "Narration brief", text: run.narrationBrief });
    if (videoPrompt) prompts.push({ label: "Current video prompt", text: videoPrompt });
    const candidates = new Map<string, SentimentPrompt[]>();
    for (const prompt of history) {
      const group = candidates.get(prompt.label) ?? [];
      if (!group.some((item) => item.text === prompt.text)) group.push(prompt);
      candidates.set(prompt.label, group);
    }
    const groups = [...candidates.values()];
    while (groups.some((group) => group.length)) {
      for (const group of groups) {
        const prompt = group.shift();
        if (prompt && !prompts.some((item) => item.text === prompt.text)) prompts.push(prompt);
      }
    }
    if (!prompts.length) throw new PipelineServiceError(400, "SENTIMENT_INPUT_REQUIRED", "Add a video prompt or save dialogue before generating reviews.");

    let remainingChars = 48_000;
    const reviewInputs = prompts.flatMap((prompt) => {
      if (remainingChars <= 0) return [];
      const text = prompt.text.length > remainingChars ? `${prompt.text.slice(0, remainingChars)}…` : prompt.text;
      remainingChars -= text.length + prompt.label.length;
      return [{ ...prompt, text }];
    });
    const sentiment: PublicSentiment = { status: "running", prompts: reviewInputs, reviews: [], startedAt: new Date().toISOString() };
    activeSentiment.add(run.id);
    const save = async () => {
      await store.update((draft) => {
        const current = draft.pipelineRuns.find((item) => item.id === run.id);
        if (!current) return;
        current.sentiment = structuredClone(sentiment);
        current.steps.sentiment = sentiment.status;
        current.updatedAt = new Date().toISOString();
      });
    };
    try {
      await save();
    } catch (error) {
      activeSentiment.delete(run.id);
      throw error;
    }
    res.status(202).json({ sentiment, personas: sentimentPersonas });

    void (async () => {
      try {
        for (let offset = 0; offset < sentimentPersonas.length; offset += 10) {
          const reviews = await reviewPersonas(sentiment.prompts, sentimentPersonas.slice(offset, offset + 10),
            (instructions, input) => generateInfoelText(token, instructions, input, 1800, 210_000));
          sentiment.reviews.push(...reviews);
          await save();
        }
        sentiment.status = "ready";
      } catch (error) {
        sentiment.status = "failed";
        sentiment.error = error instanceof Error ? error.message : "Persona review generation failed.";
      } finally {
        sentiment.finishedAt = new Date().toISOString();
        await save();
        activeSentiment.delete(run.id);
      }
    })().catch((error) => {
      activeSentiment.delete(run.id);
      console.error("Could not save pipeline sentiment status", error);
    });
  }));

  api.post(
    "/pipeline/runs/:id/execute",
    requireRoles("admin", "associate"),
    asyncRoute(async (req, res) => {
      const runId = String(req.params.id);
      const input = executeStepSchema.parse(req.body);
      const user = res.locals.principal as RequestPrincipal;
      const existing = visibleRun(runId, user);
      if (!existing) {
        return res.status(404).json({ error: { code: "PIPELINE_NOT_FOUND", message: "Pipeline run not found." } });
      }
      if (!user.quotaAllowed) {
        throw new PipelineServiceError(
          403,
          "QUOTA_REQUIRED",
          `Your account (${user.email}) does not have pipeline quota enabled. Quota is registered for authorized accounts only.`
        );
      }

      const token = extractOaiflowToken(req);
      const aspectRatio = input.aspectRatio ?? (existing.orientation === "portrait" ? "9:16" : "16:9");
      const resolvedSourceFileId = input.sourceFileId ?? existing.sourceFileIds[0];

      if (input.step === "extract" && !resolvedSourceFileId) {
        throw new PipelineServiceError(
          400,
          "SOURCE_FILE_REQUIRED",
          "Select or upload a source video or image in OAIFLow Drive before running extraction."
        );
      }

      const isGoogleFlow =
        input.step === "video_gen" && (input.provider === "google_flow" || input.model.startsWith("veo-"));

      const prompts = pipelinePrompts(input.step, input);
      let prompt = input.prompt;
      if (input.step === "video_gen" && existing.narration && existing.steps.narration !== "skipped") {
        if (input.model !== "minimax-h3" && !(isGoogleFlow && input.model.startsWith("veo-3.1-"))) {
          throw new PipelineServiceError(400, "VIDEO_DIALOGUE_UNSUPPORTED", "Choose MiniMax H3 or Veo 3.1 to render the saved dialogue, or skip Narration Script.");
        }
        const language = existing.narration.language === "ro" ? "Romanian" : "English";
        const dialogue = `Speak this dialogue in ${language}: ${existing.narration.text}`;
        prompt = [prompt, dialogue].filter(Boolean).join("\n");
        if (prompt.length > 4000) {
          throw new PipelineServiceError(400, "VIDEO_PROMPT_TOO_LONG", "Shorten the video prompt or narration script before rendering.");
        }
      }

      if (isGoogleFlow) {
        if (input.saveGoogleApiKey && input.googleApiKey?.trim()) {
          await saveGoogleFlowApiKey(store.filePath, input.googleApiKey);
        }
        const apiKey = await resolveGoogleFlowApiKey(store.filePath, input.googleApiKey);

        const candidateImageIds = [
          ...new Set(
            [
              input.startImageFileId,
              ...(input.referenceFileIds ?? []),
              existing.artifacts.avatarFileId,
              existing.artifacts.backgroundFileId,
            ].filter((v): v is string => Boolean(v && v.trim()))
          ),
        ].slice(0, 3);

        const referenceImages: VeoReferenceImage[] = [];
        for (const imgId of candidateImageIds) {
          if (token) {
            try {
              const dl = await downloadDriveFileBytes(token, imgId);
              if (dl.mimeType.startsWith("image/")) {
                referenceImages.push({ base64: dl.bytes.toString("base64"), mimeType: dl.mimeType });
              }
            } catch {
              // Skip unreadable/non-image references
            }
          } else if (existing.importedMedia?.[imgId]?.mimeType.startsWith("image/")) {
            try {
              const bytes = await readFile(resolve(mediaRoot, runId, imgId));
              referenceImages.push({
                base64: bytes.toString("base64"),
                mimeType: existing.importedMedia[imgId].mimeType,
              });
            } catch {
              // Ignore missing local file
            }
          }
        }

        const submittedVeo = await submitGoogleVeoJob({
          apiKey,
          model: input.model,
          prompt: prompt || "Natural cinematic presenter video replacement preserving scene lighting and motion.",
          negativePrompt: input.negativePrompt,
          aspectRatio,
          durationSeconds: input.durationSeconds,
          referenceImages,
        });

        const veoJob: PipelineJobRecord = {
          id: `veo-${randomUUID().slice(0, 8)}`,
          step: "video_gen",
          model: input.model,
          provider: "google_flow",
          externalOperationName: submittedVeo.operationName,
          prompts,
          status: "running",
          createdAt: new Date().toISOString(),
        };
        let updatedRun: PipelineRun | undefined;
        await store.update((draft) => {
          const run = draft.pipelineRuns.find((r) => r.id === runId)!;
          if (input.folderId && input.folderId !== "__ALL__") run.folderId = input.folderId;
          run.steps.video_gen = "running";
          run.jobs.unshift(veoJob);
          run.updatedAt = new Date().toISOString();
          updatedRun = structuredClone(run);
        });
        return res.status(202).json({ run: updatedRun, job: veoJob });
      }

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
          prompts,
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

      const requestedFolderId =
        input.folderId && input.folderId !== "__ALL__"
          ? input.folderId
          : existing.ownerUserId === user.id && existing.folderId && !existing.folderId.startsWith("folder-")
            ? existing.folderId
            : undefined;

      const schedulerPayload = {
        prompt,
        negativePrompt: input.negativePrompt,
        aspectRatio,
        durationSeconds: input.durationSeconds,
        sourceFileId: resolvedSourceFileId,
        startImageFileId: input.startImageFileId ?? existing.artifacts.avatarFileId ?? existing.artifacts.backgroundFileId,
        poseFileId: input.poseFileId ?? existing.artifacts.poseFileId,
        faceFileId: input.faceFileId ?? existing.artifacts.faceFileId,
        depthFileId: input.depthFileId ?? existing.artifacts.depthFileId,
        maskFileId: input.maskFileId ?? existing.artifacts.maskFileId,
        backgroundVideoFileId: input.backgroundVideoFileId ?? existing.artifacts.backgroundVideoFileId,
        audioFileId: input.audioFileId ?? existing.artifacts.audioFileId,
        referenceFileIds:
          input.referenceFileIds ??
          [existing.artifacts.avatarFileId, existing.artifacts.backgroundFileId].filter((v): v is string => Boolean(v)),
        extractors: input.extractors,
        targetLabel: input.targetLabel,
        fps: input.fps,
        upscaleFactor: input.upscaleFactor,
        ttsText: input.ttsText ?? (input.step === "lipsync" ? existing.narration?.text : undefined),
        ttsLanguage: input.ttsLanguage ?? (input.step === "lipsync" ? existing.narration?.language : undefined),
      };

      const projectTitle =
        (existing.projectId &&
          store.snapshot().mediaProjects.find((p) => p.id === existing.projectId)?.title) ||
        existing.title;

      const enqueued = await gpuQueue.enqueueJob({
        organizationId: existing.organizationId,
        runId,
        projectId: existing.projectId,
        projectTitle,
        ownerUserId: user.id,
        ownerEmail: user.email,
        step: input.step,
        model: input.model,
        assetRole: input.assetRole,
        folderId: requestedFolderId,
        folderName: existing.folderName || DEFAULT_FOLDER_NAME,
        payload: schedulerPayload,
        prompts,
        token,
        sourceFileId: resolvedSourceFileId,
        audioFileId: input.audioFileId,
      });

      return res.status(202).json({
        run: enqueued.run,
        job: enqueued.job,
        queue: gpuQueue.getSnapshot(existing.organizationId),
      });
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
      if (existingJob.status === "ready" || existingJob.status === "failed") {
        return res.json({ run: runSnapshot, job: existingJob });
      }

      if (existingJob.provider === "google_flow") {
        const apiKey = await resolveGoogleFlowApiKey(store.filePath);
        const veoPoll = await pollGoogleVeoJob({
          apiKey,
          operationName: existingJob.externalOperationName || "",
        });
        if (veoPoll.status === "running") {
          return res.json({ run: runSnapshot, job: existingJob });
        }
        let updatedRun: PipelineRun | undefined;
        let updatedVeoJob: PipelineJobRecord | undefined;
        if (veoPoll.status === "failed") {
          await store.update((draft) => {
            const run = draft.pipelineRuns.find((r) => r.id === runId)!;
            const job = run.jobs.find((j) => j.id === jobId)!;
            job.status = "failed";
            job.error = veoPoll.error;
            job.finishedAt = new Date().toISOString();
            run.steps.video_gen = "failed";
            run.updatedAt = new Date().toISOString();
            updatedRun = structuredClone(run);
            updatedVeoJob = structuredClone(job);
          });
          return res.json({ run: updatedRun, job: updatedVeoJob });
        }

        const outFilename = `google-flow-${existingJob.model}-${runSnapshot.orientation === "portrait" ? "9x16" : "16x9"}-${Date.now()}.mp4`;
        let savedFileId: string;
        if (token) {
          let targetFolder = runSnapshot.folderId && !runSnapshot.folderId.startsWith("folder-") ? runSnapshot.folderId : null;
          if (!targetFolder) {
            targetFolder = (await ensureDriveFolder(token, runSnapshot.folderName || DEFAULT_FOLDER_NAME)).id;
          }
          let uploaded: DriveMediaFile;
          try {
            uploaded = await uploadDriveFile(token, targetFolder, outFilename, veoPoll.mimeType, veoPoll.videoBytes);
          } catch {
            const ownFolder = await ensureDriveFolder(token, runSnapshot.folderName || DEFAULT_FOLDER_NAME);
            uploaded = await uploadDriveFile(token, ownFolder.id, outFilename, veoPoll.mimeType, veoPoll.videoBytes);
          }
          savedFileId = uploaded.id;
        } else {
          savedFileId = `veo-media-${randomUUID().slice(0, 8)}`;
          const runMediaDir = resolve(mediaRoot, runId);
          await mkdir(runMediaDir, { recursive: true });
          await writeFile(resolve(runMediaDir, savedFileId), veoPoll.videoBytes);
        }

        await store.update((draft) => {
          const run = draft.pipelineRuns.find((r) => r.id === runId)!;
          const job = run.jobs.find((j) => j.id === jobId)!;
          job.status = "ready";
          job.fileId = savedFileId;
          job.finishedAt = new Date().toISOString();
          if (!token) {
            run.importedMedia = {
              ...(run.importedMedia ?? {}),
              [savedFileId]: { filename: outFilename, mimeType: veoPoll.mimeType },
            };
          }
          run.artifacts.generatedVideoFileId = savedFileId;
          run.steps.video_gen = "ready";
          run.updatedAt = new Date().toISOString();
          updatedRun = structuredClone(run);
          updatedVeoJob = structuredClone(job);
        });
        return res.json({ run: updatedRun, job: updatedVeoJob });
      }

      if (existingJob.provider === "external" || (isDevBypass() && !token)) {
        return res.json({ run: runSnapshot, job: existingJob });
      }
      if (!token) {
        return res.status(401).json({ error: { code: "OAIFLOW_TOKEN_REQUIRED", message: "Sign in via OAIFLow to check job status." } });
      }
      const user = res.locals.principal as RequestPrincipal;
      gpuQueue.resumeOwnerJobs(user.id, user.currentOrgId, token);
      if (existingJob.status === "waiting_gpu") {
        await gpuQueue.tick();
        const refreshedRun = visibleRun(runId, res.locals.principal) ?? runSnapshot;
        const refreshedJob = refreshedRun.jobs.find((j) => j.id === jobId) ?? existingJob;
        return res.json({ run: refreshedRun, job: refreshedJob });
      }
      const remote = await pollInfoelSchedulerJob(token, existingJob.remoteJobId || jobId);
      const fileId = typeof remote?.result?.fileId === "string" ? remote.result.fileId : undefined;
      const audioFileId = typeof remote?.result?.audioFileId === "string" ? remote.result.audioFileId : undefined;
      const outputs = collectJobOutputs(remote?.result);
      if (remote.status === "ready" && runSnapshot.folderId) {
        await Promise.all(outputs.map(({ fileId }) =>
          moveDriveFileToFolder(token, fileId, runSnapshot.folderId).catch(() => undefined)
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
        if (outputs.length) job.outputs = outputs;
        if (fileId) {
          job.fileId = fileId;
          assignJobResultToArtifacts(run, job.step, job.model, fileId, job.assetRole ?? assetRole);
        }
        if (job.step === "lipsync" && audioFileId) run.artifacts.audioFileId = audioFileId;
        if (job.step === "extract" && remote.status === "ready") {
          if (typeof remote.result?.faceFileId === "string") run.artifacts.faceFileId = remote.result.faceFileId;
          if (typeof remote.result?.backgroundVideoFileId === "string") run.artifacts.backgroundVideoFileId = remote.result.backgroundVideoFileId;
        }
        run.steps[job.step] = remote.status;
        run.updatedAt = new Date().toISOString();
        updated = structuredClone(run);
        updatedJob = structuredClone(job);
      });
      return res.json({ run: updated, job: updatedJob });
    }),
  );
}
