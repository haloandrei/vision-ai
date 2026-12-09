import { randomUUID } from "node:crypto";
import type { Response } from "express";
import type {
  GpuQueueJobItem,
  PipelineJobRecord,
  PipelineRun,
  PipelineStepId,
  UnifiedGpuQueueSnapshot,
} from "../src/types.ts";
import {
  collectJobOutputs,
  ensureDriveFolder,
  moveDriveFileToFolder,
  PipelineServiceError,
  pollInfoelSchedulerJob,
  submitToInfoelScheduler,
} from "./oaiflow-media.ts";
import type { StoredGpuQueueEntry } from "./seed.ts";
import type { JsonStore } from "./store.ts";

interface RemoteGpuEntry {
  id: string;
  source: string;
  model: string;
  label: string;
  pid?: number;
  enqueuedAt?: string;
  startedAt?: string;
  status?: string;
  position?: number;
}

interface RemoteGpuState {
  online: boolean;
  gpuBusy: boolean;
  active: RemoteGpuEntry | null;
  waiting: RemoteGpuEntry[];
  updatedAt: string;
}

interface SseSubscriber {
  id: string;
  orgId: string;
  res: Response;
  heartbeat: ReturnType<typeof setInterval>;
}

function assignArtifact(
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

function isTransientBusyError(error: unknown): boolean {
  if (error instanceof PipelineServiceError) {
    if (error.code === "MODEL_UNAVAILABLE" || error.code === "MODEL_UNSUPPORTED") {
      return false;
    }
    return (
      error.status === 429 ||
      error.status === 502 ||
      error.code === "RATE_LIMITED" ||
      error.code === "QUEUE_FULL" ||
      error.code === "WORKER_UNAVAILABLE"
    );
  }
  if (error instanceof Error) {
    return /timeout|ECONNREFUSED|ECONNRESET|fetch failed|busy|queue_full|429/i.test(error.message);
  }
  return false;
}

function isDispatched(entry: StoredGpuQueueEntry): boolean {
  return entry.status === "queued" || entry.status === "running";
}

export class UnifiedGpuQueueManager {
  private readonly tokens = new Map<string, string>();
  private readonly subscribers = new Map<string, SseSubscriber>();
  private remoteGpu: RemoteGpuState = {
    online: false,
    gpuBusy: false,
    active: null,
    waiting: [],
    updatedAt: new Date().toISOString(),
  };
  private lastDigestByOrg = new Map<string, string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;

  constructor(private readonly store: JsonStore) {}

  start() {
    if (this.timer) return;
    if (process.env.NODE_ENV === "test" || process.env.VITEST === "true") return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 3_000);
    void this.tick();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const sub of this.subscribers.values()) {
      clearInterval(sub.heartbeat);
      if (!sub.res.destroyed) sub.res.end();
    }
    this.subscribers.clear();
  }

  resumeOwnerJobs(ownerId: string, orgId: string, token: string | null) {
    if (!token) return;
    for (const entry of this.store.snapshot().gpuQueue) {
      if (entry.ownerUserId === ownerId && entry.organizationId === orgId &&
          (entry.status === "waiting_gpu" || isDispatched(entry))) {
        this.tokens.set(entry.id, token);
      }
    }
  }

  async refreshRemoteGpu(): Promise<RemoteGpuState> {
    const queueUrl = process.env.INFOEL_GPU_QUEUE_URL?.trim();
    if (!queueUrl) {
      return this.remoteGpu;
    }
    try {
      const res = await fetch(queueUrl, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(2_500),
      });
      if (!res.ok) throw new Error(`GPU queue snapshot failed (${res.status})`);
      const data = (await res.json()) as any;
      this.remoteGpu = {
        online: true,
        gpuBusy: Boolean(data?.gpuBusy),
        active: data?.active && typeof data.active === "object" ? data.active : null,
        waiting: Array.isArray(data?.waiting) ? data.waiting : [],
        updatedAt: typeof data?.updatedAt === "string" ? data.updatedAt : new Date().toISOString(),
      };
    } catch {
      this.remoteGpu = {
        online: false,
        gpuBusy: false,
        active: null,
        waiting: [],
        updatedAt: new Date().toISOString(),
      };
    }
    return this.remoteGpu;
  }

  getRemoteGpu(): RemoteGpuState {
    return this.remoteGpu;
  }

  async enqueueJob(params: {
    organizationId: string;
    runId: string;
    projectId?: string;
    projectTitle: string;
    ownerUserId: string;
    ownerEmail: string;
    step: StoredGpuQueueEntry["step"];
    model: string;
    assetRole?: "avatar" | "background";
    folderId?: string;
    folderName: string;
    prompts?: PipelineJobRecord["prompts"];
    payload: Record<string, unknown>;
    token: string;
    sourceFileId?: string;
    audioFileId?: string;
  }): Promise<{ run: PipelineRun; job: PipelineJobRecord; queueEntry: StoredGpuQueueEntry }> {
    await this.refreshRemoteGpu();

    const jobId = `gpuq-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    this.tokens.set(jobId, params.token);

    const activeLabel = this.remoteGpu.active?.label || this.remoteGpu.active?.model;
    const initialReason = this.remoteGpu.gpuBusy
      ? `Waiting for InfoelAI GPU — active: ${activeLabel || "GPU busy"}`
      : "Waiting for next InfoelAI GPU slot";

    const entry: StoredGpuQueueEntry = {
      id: jobId,
      organizationId: params.organizationId,
      runId: params.runId,
      projectId: params.projectId,
      projectTitle: params.projectTitle,
      ownerUserId: params.ownerUserId,
      ownerEmail: params.ownerEmail,
      step: params.step,
      model: params.model,
      assetRole: params.assetRole,
      folderId: params.folderId,
      folderName: params.folderName,
      status: "waiting_gpu",
      waitingReason: initialReason,
      payload: params.payload,
      enqueuedAt: now,
    };

    const jobRecord: PipelineJobRecord = {
      id: jobId,
      step: params.step,
      model: params.model,
      prompts: params.prompts,
      assetRole: params.assetRole,
      status: "waiting_gpu",
      waitingReason: initialReason,
      createdAt: now,
    };

    let updatedRun: PipelineRun | undefined;
    await this.store.update((draft) => {
      draft.gpuQueue.push(entry);
      const run = draft.pipelineRuns.find((r) => r.id === params.runId);
      if (run) {
        if (params.folderId) run.folderId = params.folderId;
        if (params.sourceFileId && !run.sourceFileIds.includes(params.sourceFileId)) {
          run.sourceFileIds = [params.sourceFileId, ...run.sourceFileIds];
        }
        if (params.step === "lipsync" && params.audioFileId) {
          run.artifacts.audioFileId = params.audioFileId;
        }
        run.steps[params.step] = "waiting_gpu";
        run.jobs.unshift(jobRecord);
        run.updatedAt = now;
        updatedRun = structuredClone(run);
      }
    });

    // Attempt immediate dispatch if GPU is currently free and this job is at the head of the FIFO queue
    await this.tick();

    const snap = this.store.snapshot();
    const freshRun = snap.pipelineRuns.find((r) => r.id === params.runId) ?? updatedRun!;
    const freshEntry = snap.gpuQueue.find((q) => q.id === jobId) ?? entry;
    const freshJob = freshRun.jobs.find((j) => j.id === jobId) ?? jobRecord;
    return { run: freshRun, job: freshJob, queueEntry: freshEntry };
  }

  async cancelWaitingJob(jobId: string, orgId: string): Promise<{ ok: boolean; run?: PipelineRun }> {
    const snap = this.store.snapshot();
    const existing = snap.gpuQueue.find((q) => q.id === jobId && q.organizationId === orgId);
    if (!existing) {
      throw new PipelineServiceError(404, "JOB_NOT_FOUND", "Queued GPU job not found.");
    }
    if (existing.status !== "waiting_gpu") {
      throw new PipelineServiceError(
        409,
        "JOB_ALREADY_RUNNING",
        `Cannot cancel job while status is "${existing.status}". Only jobs waiting for the GPU can be cancelled.`
      );
    }

    this.tokens.delete(jobId);
    let updatedRun: PipelineRun | undefined;
    await this.store.update((draft) => {
      draft.gpuQueue = draft.gpuQueue.filter((q) => q.id !== jobId);
      const run = draft.pipelineRuns.find((r) => r.id === existing.runId);
      if (run) {
        run.jobs = run.jobs.filter((j) => j.id !== jobId);
        const otherJobForStep = run.jobs.find((j) => j.step === existing.step);
        run.steps[existing.step] = otherJobForStep ? otherJobForStep.status : "pending";
        run.updatedAt = new Date().toISOString();
        updatedRun = structuredClone(run);
      }
    });

    this.broadcastAll();
    return { ok: true, run: updatedRun };
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.reconcileFinishedJobs();
      await this.refreshRemoteGpu();
      await this.pollDispatchedJobs();
      await this.dispatchNextWaitingJob();
      this.broadcastAll();
    } finally {
      this.ticking = false;
    }
  }

  private async reconcileFinishedJobs(): Promise<void> {
    const snapshot = this.store.snapshot();
    const finishedJobs = new Map<string, PipelineJobRecord>();
    for (const entry of snapshot.gpuQueue.filter(isDispatched)) {
      const job = snapshot.pipelineRuns.find((run) => run.id === entry.runId)
        ?.jobs.find((job) => job.id === entry.id && job.remoteJobId === entry.remoteJobId);
      if (job?.status === "ready" || job?.status === "failed") {
        finishedJobs.set(entry.id, job);
      }
    }
    if (finishedJobs.size === 0) return;

    await this.store.update((draft) => {
      for (const entry of draft.gpuQueue) {
        const job = finishedJobs.get(entry.id);
        if (!job) continue;
        entry.status = job.status;
        entry.finishedAt = job.finishedAt ?? entry.finishedAt;
        entry.error = job.error;
        entry.waitingReason = undefined;
        this.tokens.delete(entry.id);
      }
    });
  }

  private async pollDispatchedJobs(): Promise<void> {
    const dispatched = this.store.snapshot().gpuQueue.filter(isDispatched);

    for (const entry of dispatched) {
      const token = this.tokens.get(entry.id);
      if (!token || !entry.remoteJobId) continue;
      try {
        const remote = await pollInfoelSchedulerJob(token, entry.remoteJobId);
        const fileId = typeof remote?.result?.fileId === "string" ? remote.result.fileId : undefined;
        const audioFileId = typeof remote?.result?.audioFileId === "string" ? remote.result.audioFileId : undefined;
        const faceFileId = typeof remote?.result?.faceFileId === "string" ? remote.result.faceFileId : undefined;
        const backgroundVideoFileId =
          typeof remote?.result?.backgroundVideoFileId === "string" ? remote.result.backgroundVideoFileId : undefined;

        const outputs = collectJobOutputs(remote?.result);
        if (remote.status === "ready" && entry.folderId) {
          await Promise.all(
            outputs.map(({ fileId }) => moveDriveFileToFolder(token, fileId, entry.folderId!).catch(() => undefined))
          );
        }

        const nextStatus = remote.status as StoredGpuQueueEntry["status"];
        if (nextStatus === "ready" || nextStatus === "failed") {
          this.tokens.delete(entry.id);
        }

        await this.store.update((draft) => {
          const q = draft.gpuQueue.find((item) => item.id === entry.id);
          if (q) {
            q.status = nextStatus;
            q.waitingReason = undefined;
            if (remote.error) q.error = String(remote.error);
            if (nextStatus === "running" && !q.startedAt) q.startedAt = new Date().toISOString();
            if (nextStatus === "ready" || nextStatus === "failed") {
              q.finishedAt = remote.finishedAt ?? new Date().toISOString();
            }
          }
          const run = draft.pipelineRuns.find((r) => r.id === entry.runId);
          if (run) {
            const job = run.jobs.find((j) => j.id === entry.id);
            if (job) {
              job.status = nextStatus;
              job.waitingReason = undefined;
              job.finishedAt = remote.finishedAt ?? (nextStatus === "ready" || nextStatus === "failed" ? new Date().toISOString() : null);
              if (remote.error) job.error = String(remote.error);
              if (outputs.length) job.outputs = outputs;
              if (fileId) {
                job.fileId = fileId;
                assignArtifact(run, job.step, job.model, fileId, job.assetRole);
              }
            }
            if (entry.step === "lipsync" && audioFileId) run.artifacts.audioFileId = audioFileId;
            if (entry.step === "extract" && nextStatus === "ready") {
              if (faceFileId) run.artifacts.faceFileId = faceFileId;
              if (backgroundVideoFileId) run.artifacts.backgroundVideoFileId = backgroundVideoFileId;
            }
            run.steps[entry.step] = nextStatus;
            run.updatedAt = new Date().toISOString();
          }
        });
      } catch {
        // Retry on next tick
      }
    }
  }

  private async dispatchNextWaitingJob(): Promise<void> {
    const snap = this.store.snapshot();
    const hasDispatched = snap.gpuQueue.some(isDispatched);
    const waiting = snap.gpuQueue.filter((q) => q.status === "waiting_gpu");
    if (waiting.length === 0) return;

    if (this.remoteGpu.gpuBusy || hasDispatched) {
      const reason = this.remoteGpu.gpuBusy
        ? `Waiting for InfoelAI GPU — active: ${this.remoteGpu.active?.label || this.remoteGpu.active?.model || "GPU busy"}`
        : "Waiting for previous Vision AI job to finish on InfoelAI GPU";
      const needsUpdate = waiting.some((w) => w.waitingReason !== reason);
      if (needsUpdate) {
        await this.store.update((draft) => {
          for (const q of draft.gpuQueue) {
            if (q.status === "waiting_gpu") q.waitingReason = reason;
          }
          for (const run of draft.pipelineRuns) {
            for (const j of run.jobs) {
              if (j.status === "waiting_gpu") j.waitingReason = reason;
            }
          }
        });
      }
      return;
    }

    // GPU is free and no other Vision AI job is dispatched: dispatch the head FIFO job!
    const next = waiting[0];
    const token = this.tokens.get(next.id);
    if (!token) {
      const reason = "Waiting for the job owner to sign in to Vision AI";
      if (next.waitingReason !== reason) {
        await this.store.update((draft) => {
          const entry = draft.gpuQueue.find((item) => item.id === next.id);
          const job = draft.pipelineRuns.find((run) => run.id === next.runId)?.jobs.find((item) => item.id === next.id);
          if (entry) entry.waitingReason = reason;
          if (job) job.waitingReason = reason;
        });
      }
      return;
    }

    try {
      let effectiveFolderId = next.folderId;
      if (!effectiveFolderId) {
        effectiveFolderId = (await ensureDriveFolder(token, next.folderName || "Vision AI Studio")).id;
      }

      const submitWithFolder = (folderId?: string) =>
        submitToInfoelScheduler(token, {
          ...(next.payload as any),
          step: next.step,
          model: next.model,
          folderId,
        });

      let submitted: Awaited<ReturnType<typeof submitToInfoelScheduler>>;
      try {
        submitted = await submitWithFolder(effectiveFolderId);
      } catch (err) {
        if (err instanceof PipelineServiceError && err.code === "DRIVE_FOLDER_NOT_FOUND") {
          const ownFolder = await ensureDriveFolder(token, next.folderName || "Vision AI Studio");
          effectiveFolderId = ownFolder.id;
          submitted = await submitWithFolder(effectiveFolderId);
        } else {
          throw err;
        }
      }

      const dispatchedStatus = submitted.status === "running" ? "running" : "queued";
      const now = new Date().toISOString();
      await this.store.update((draft) => {
        const q = draft.gpuQueue.find((item) => item.id === next.id);
        if (q) {
          q.status = dispatchedStatus;
          q.remoteJobId = submitted.id;
          q.folderId = effectiveFolderId;
          q.waitingReason = undefined;
          if (dispatchedStatus === "running") q.startedAt = now;
        }
        const run = draft.pipelineRuns.find((r) => r.id === next.runId);
        if (run) {
          if (effectiveFolderId) run.folderId = effectiveFolderId;
          run.steps[next.step] = dispatchedStatus;
          const job = run.jobs.find((j) => j.id === next.id);
          if (job) {
            job.status = dispatchedStatus;
            job.remoteJobId = submitted.id;
            job.waitingReason = undefined;
          }
          run.updatedAt = now;
        }
      });
    } catch (error) {
      if (isTransientBusyError(error)) {
        const reason =
          error instanceof Error
            ? `Waiting for InfoelAI GPU (${error.message}) — retrying automatically`
            : "Waiting for InfoelAI GPU — retrying automatically";
        await this.store.update((draft) => {
          const q = draft.gpuQueue.find((item) => item.id === next.id);
          if (q) q.waitingReason = reason;
          const run = draft.pipelineRuns.find((r) => r.id === next.runId);
          const job = run?.jobs.find((j) => j.id === next.id);
          if (job) job.waitingReason = reason;
        });
        return;
      }

      // Permanent error (invalid file, forbidden, expired auth, etc.)
      this.tokens.delete(next.id);
      const errMsg = error instanceof Error ? error.message : "Failed to dispatch job to InfoelAI.";
      const now = new Date().toISOString();
      await this.store.update((draft) => {
        const q = draft.gpuQueue.find((item) => item.id === next.id);
        if (q) {
          q.status = "failed";
          q.error = errMsg;
          q.waitingReason = undefined;
          q.finishedAt = now;
        }
        const run = draft.pipelineRuns.find((r) => r.id === next.runId);
        if (run) {
          run.steps[next.step] = "failed";
          const job = run.jobs.find((j) => j.id === next.id);
          if (job) {
            job.status = "failed";
            job.error = errMsg;
            job.waitingReason = undefined;
            job.finishedAt = now;
          }
          run.updatedAt = now;
        }
      });
    }
  }

  getSnapshot(orgId: string): UnifiedGpuQueueSnapshot {
    const snap = this.store.snapshot();
    const orgQueue = snap.gpuQueue.filter((q) => q.organizationId === orgId);
    const items: GpuQueueJobItem[] = [];
    let nextPos = 1;

    // 1. Active GPU occupant from infoelai (Codex or media worker)
    const remoteActive = this.remoteGpu.active;
    const activeVisionEntry = remoteActive?.source === "media"
      ? orgQueue.find((entry) => isDispatched(entry) && entry.remoteJobId === remoteActive.id)
      : undefined;

    if (remoteActive) {
      const isCodex = remoteActive.source === "codex";
      if (activeVisionEntry) {
        items.push({
          id: activeVisionEntry.id,
          source: "vision-ai",
          status: "running",
          position: 0,
          model: activeVisionEntry.model,
          label: `${activeVisionEntry.projectTitle} · ${activeVisionEntry.step.replace("_", " ")}`,
          step: activeVisionEntry.step,
          runId: activeVisionEntry.runId,
          projectId: activeVisionEntry.projectId,
          projectTitle: activeVisionEntry.projectTitle,
          ownerEmail: activeVisionEntry.ownerEmail,
          enqueuedAt: activeVisionEntry.enqueuedAt,
          startedAt: remoteActive.startedAt ?? activeVisionEntry.startedAt ?? activeVisionEntry.enqueuedAt,
          cancellable: false,
        });
      } else {
        items.push({
          id: remoteActive.id,
          source: isCodex ? "codex" : "media",
          status: "running",
          position: 0,
          model: remoteActive.model,
          label: remoteActive.label || (isCodex ? `Codex · ${remoteActive.model}` : remoteActive.model),
          enqueuedAt: remoteActive.enqueuedAt ?? this.remoteGpu.updatedAt,
          startedAt: remoteActive.startedAt ?? this.remoteGpu.updatedAt,
          cancellable: false,
        });
      }
    }

    // 2. Waiting Codex / remote media jobs on infoelai
    let codexWaitingCount = 0;
    for (const remoteWait of this.remoteGpu.waiting) {
      const isCodex = remoteWait.source === "codex";
      if (isCodex) codexWaitingCount++;
      items.push({
        id: remoteWait.id,
        source: isCodex ? "codex" : "media",
        status: "waiting_gpu",
        position: nextPos++,
        model: remoteWait.model,
        label: remoteWait.label || (isCodex ? `Codex · ${remoteWait.model}` : remoteWait.model),
        waitingReason: remoteActive ? `Waiting for ${remoteActive.label || remoteActive.model}` : "Waiting for GPU lock",
        enqueuedAt: remoteWait.enqueuedAt ?? this.remoteGpu.updatedAt,
        cancellable: false,
      });
    }

    // 3. Remaining active/waiting Vision AI jobs in FIFO order
    let visionAiWaitingCount = 0;
    for (const q of orgQueue) {
      if (items.some((existing) => existing.id === q.id)) continue;
      if (q.status === "waiting_gpu" || isDispatched(q)) {
        if (q.status === "waiting_gpu") visionAiWaitingCount++;
        items.push({
          id: q.id,
          source: "vision-ai",
          status: q.status,
          position: nextPos++,
          model: q.model,
          label: `${q.projectTitle} · ${q.step.replace("_", " ")}`,
          step: q.step,
          runId: q.runId,
          projectId: q.projectId,
          projectTitle: q.projectTitle,
          ownerEmail: q.ownerEmail,
          waitingReason: q.waitingReason,
          enqueuedAt: q.enqueuedAt,
          startedAt: q.startedAt ?? null,
          cancellable: q.status === "waiting_gpu",
        });
      }
    }

    const totalPending = items.length;

    // 4. Running Google Flow (Veo) jobs (cloud parallel)
    for (const run of snap.pipelineRuns) {
      if (run.organizationId !== orgId) continue;
      for (const job of run.jobs) {
        if (job.provider === "google_flow" && (job.status === "running" || job.status === "queued")) {
          items.push({
            id: job.id,
            source: "google_flow",
            status: job.status,
            position: 0,
            model: job.model,
            label: `${run.title} · Google Flow (${job.model})`,
            step: job.step,
            runId: run.id,
            projectId: run.projectId,
            projectTitle: run.title,
            enqueuedAt: job.createdAt,
            cancellable: false,
          });
        }
      }
    }

    // 5. Most recent completed/failed Vision AI jobs (up to 5)
    const finished = orgQueue
      .filter((q) => q.status === "ready" || q.status === "failed")
      .sort((a, b) => (b.finishedAt ?? b.enqueuedAt).localeCompare(a.finishedAt ?? a.enqueuedAt))
      .slice(0, 5);
    for (const q of finished) {
      items.push({
        id: q.id,
        source: "vision-ai",
        status: q.status,
        position: -1,
        model: q.model,
        label: `${q.projectTitle} · ${q.step.replace("_", " ")}`,
        step: q.step,
        runId: q.runId,
        projectId: q.projectId,
        projectTitle: q.projectTitle,
        ownerEmail: q.ownerEmail,
        enqueuedAt: q.enqueuedAt,
        startedAt: q.startedAt ?? null,
        finishedAt: q.finishedAt ?? null,
        error: q.error,
        cancellable: false,
      });
    }

    const activeSource = remoteActive
      ? remoteActive.source === "codex"
        ? "codex"
        : activeVisionEntry
          ? "vision-ai"
          : remoteActive.source === "system"
            ? "system"
            : "media"
      : null;

    const activeModel = remoteActive?.model ?? null;
    const activeLabel = remoteActive
      ? remoteActive.source === "codex"
        ? remoteActive.label || `Codex · ${remoteActive.model}`
        : activeVisionEntry
          ? `${activeVisionEntry.projectTitle} · ${activeVisionEntry.model}`
          : remoteActive.label || remoteActive.model
      : null;

    return {
      gpu: {
        online: this.remoteGpu.online,
        busy: this.remoteGpu.gpuBusy,
        activeSource,
        activeModel,
        activeLabel,
        activeStartedAt: remoteActive?.startedAt ?? null,
        codexWaitingCount,
        visionAiWaitingCount,
        totalPending,
      },
      items,
      updatedAt: new Date().toISOString(),
    };
  }

  subscribe(orgId: string, res: Response, onClose?: () => void) {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const subId = randomUUID();
    const initial = this.getSnapshot(orgId);
    res.write(`event: queue\ndata: ${JSON.stringify(initial)}\n\n`);

    const heartbeat = setInterval(() => {
      if (!res.destroyed) {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      }
    }, 15_000);

    this.subscribers.set(subId, { id: subId, orgId, res, heartbeat });

    res.on("close", () => {
      clearInterval(heartbeat);
      this.subscribers.delete(subId);
      onClose?.();
    });
  }

  broadcastAll(force = false) {
    const orgIds = new Set([...this.subscribers.values()].map((s) => s.orgId));
    for (const orgId of orgIds) {
      const snapshot = this.getSnapshot(orgId);
      const digest = JSON.stringify({ gpu: snapshot.gpu, items: snapshot.items });
      if (!force && this.lastDigestByOrg.get(orgId) === digest) continue;
      this.lastDigestByOrg.set(orgId, digest);
      const frame = `event: queue\ndata: ${JSON.stringify(snapshot)}\n\n`;
      for (const sub of this.subscribers.values()) {
        if (sub.orgId === orgId && !sub.res.destroyed) {
          sub.res.write(frame);
        }
      }
    }
  }
}
