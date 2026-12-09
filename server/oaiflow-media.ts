import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseCookie } from "cookie";
import type { Request, Response } from "express";
import type {
  DriveFolder,
  DriveMediaFile,
  DriveMediaKind,
  DriveOrientation,
  InfoelSchedulerStatus,
  PipelineStepId,
  PipelineJobOutput,
} from "../src/types.ts";

export class PipelineServiceError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function resolveOaiflowBaseUrl(): string {
  if (process.env.OAIFLOW_API_URL) {
    return new URL(process.env.OAIFLOW_API_URL).origin;
  }
  if (process.env.AUTH_VERIFY_URL) {
    try {
      return new URL(process.env.AUTH_VERIFY_URL).origin;
    } catch {
      // fall through
    }
  }
  return "https://haloandrei.com";
}

export function extractOaiflowToken(req: Request): string | null {
  const cookieName = process.env.AUTH_COOKIE_NAME ?? "oaiflow_access_token";
  const fromCookie = parseCookie(req.headers.cookie ?? "")[cookieName];
  if (fromCookie) return fromCookie;
  const header = req.headers["x-oaiflow-user-token"];
  if (typeof header === "string" && header.trim()) return header.trim();
  return null;
}

export function isDevBypass(): boolean {
  return process.env.DEV_BYPASS_AUTH === "true" && process.env.NODE_ENV !== "production";
}

export function classifyMediaKind(mimeType: string, filename: string): DriveMediaKind {
  const lowerMime = (mimeType || "").toLowerCase();
  const lowerName = (filename || "").toLowerCase();
  if (lowerMime.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/.test(lowerName)) return "video";
  if (lowerMime.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/.test(lowerName)) return "image";
  if (lowerMime.startsWith("audio/") || /\.(wav|mp3|aac|m4a|ogg|flac)$/.test(lowerName)) return "audio";
  return "other";
}

export function inferOrientation(filename: string, width?: number, height?: number): DriveOrientation {
  if (width && height) {
    if (width === height) return "square";
    return width > height ? "landscape" : "portrait";
  }
  const lower = (filename || "").toLowerCase();
  if (/(9x16|9_16|portrait|vertical|shorts|reel|480x832|576x1024|1080x1920)/.test(lower)) {
    return "portrait";
  }
  if (/(1x1|square|768x768)/.test(lower)) {
    return "square";
  }
  return "landscape";
}

export function mapOaiflowFile(raw: any): DriveMediaFile {
  const filename = String(raw.filename ?? "untitled");
  const mimeType = String(raw.mimeType ?? "application/octet-stream");
  const kind = classifyMediaKind(mimeType, filename);
  const id = String(raw.id);
  const orientation = inferOrientation(filename);
  const baseStream = `/api/v1/drive/files/${id}/stream`;
  return {
    id,
    folderId: raw.folderId ?? null,
    filename,
    description: raw.description ?? null,
    mimeType,
    sizeBytes: typeof raw.sizeBytes === "number" ? raw.sizeBytes : null,
    createdAt: String(raw.createdAt ?? new Date().toISOString()),
    kind,
    orientation,
    streamUrl: `${baseStream}?variant=original`,
    posterUrl: kind === "video" ? `${baseStream}?variant=poster&format=jpeg` : `${baseStream}?variant=preview`,
    thumbnailUrl: `${baseStream}?variant=thumbnail`,
  };
}

async function oaiflowFetch(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<globalThis.Response> {
  const base = resolveOaiflowBaseUrl();
  const headers = new Headers(init.headers || {});
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${base}${path}`, {
    ...init,
    headers,
    redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(30_000),
  });
}

export async function generateNarration(token: string, brief: string, language: "en" | "ro", seconds: number): Promise<string> {
  const maxWords = Math.max(4, Math.floor(seconds * 2.2));
  const instructions = `Write spoken narration in ${language === "ro" ? "Romanian" : "English"}. Use at most ${maxWords} words for ${seconds} seconds. Return only the spoken text without labels or directions.`;
  const text = await generateInfoelText(token, instructions, brief, 640, 110_000);
  if (!text || text.length > 2000) {
    throw new PipelineServiceError(502, "NARRATION_EMPTY", "Tenet Qwen4 did not return a usable script.");
  }
  return text;
}

export async function generateInfoelText(token: string, instructions: string, input: string, maxTokens: number, timeout: number): Promise<string> {
  const response = await oaiflowFetch("/v1/infoel-ai/responses", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "tenet-qwen4-35b-a3b-v3",
      instructions,
      input,
      reasoning: { effort: "low" },
      max_output_tokens: maxTokens,
      stream: false
    }),
    signal: AbortSignal.timeout(timeout)
  }).catch(() => {
    throw new PipelineServiceError(503, "QWEN_UNAVAILABLE", "Could not reach Tenet Qwen4. Check the InfoelAI queue and try again.");
  });
  if (!response.ok) {
    throw new PipelineServiceError(response.status, "QWEN_REJECTED", "Tenet Qwen4 rejected the request. Check OAIFLow model access and quota.");
  }
  const body = await response.json() as { output_text?: string; output?: { type: string; content?: { type: string; text?: string }[] }[] };
  return (body.output_text || body.output?.filter(item => item.type === "message")
    .flatMap(item => item.content ?? []).filter(part => part.type === "output_text")
    .map(part => part.text ?? "").join("\n") || "").trim();
}

export async function ensureDriveFolder(token: string, folderName: string): Promise<DriveFolder> {
  const listRes = await oaiflowFetch("/v1/file-folders", token);
  if (!listRes.ok) {
    throw new Error(`OAIFLow folders lookup failed (${listRes.status})`);
  }
  const listData = (await listRes.json()) as { folders: DriveFolder[] };
  const normalized = folderName.trim().toLowerCase();
  const existing = listData.folders.find((f) => f.name.trim().toLowerCase() === normalized);
  if (existing) return existing;

  const createRes = await oaiflowFetch("/v1/file-folders", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: folderName.trim() }),
  });
  if (!createRes.ok) {
    throw new Error(`OAIFLow folder creation failed (${createRes.status})`);
  }
  const created = (await createRes.json()) as { folder: DriveFolder };
  return created.folder;
}

export async function listDriveFolders(token: string): Promise<DriveFolder[]> {
  const res = await oaiflowFetch("/v1/file-folders", token);
  if (!res.ok) throw new Error(`OAIFLow folders failed (${res.status})`);
  const data = (await res.json()) as { folders: DriveFolder[] };
  return data.folders;
}

export async function listDriveFilesInFolder(token: string, folderId: string | null): Promise<DriveMediaFile[]> {
  const query = new URLSearchParams({ limit: "100" });
  if (folderId) query.set("folderId", folderId);
  const res = await oaiflowFetch(`/v1/files?${query.toString()}`, token);
  if (!res.ok) throw new Error(`OAIFLow files lookup failed (${res.status})`);
  const data = (await res.json()) as { files: any[] };
  return (data.files ?? []).map(mapOaiflowFile);
}

export async function getDriveFile(token: string, id: string): Promise<DriveMediaFile> {
  const res = await oaiflowFetch(`/v1/files/${encodeURIComponent(id)}`, token);
  if (!res.ok) throw new PipelineServiceError(res.status, "DRIVE_FILE_UNAVAILABLE", "Could not read the selected Drive file.");
  const data = await res.json() as { file: Parameters<typeof mapOaiflowFile>[0] };
  return mapOaiflowFile(data.file);
}

export async function uploadDriveFile(
  token: string,
  folderId: string | null,
  filename: string,
  contentType: string,
  bytes: Buffer,
): Promise<DriveMediaFile> {
  const reserveRes = await oaiflowFetch("/v1/files/reserve", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename,
      contentType,
      expectedSize: bytes.length,
      folderId: folderId || undefined,
    }),
  });
  if (!reserveRes.ok) {
    const err = await reserveRes.json().catch(() => ({}));
    const detail = typeof (err as any)?.message === "string" ? (err as any).message : (err as any)?.error;
    throw new PipelineServiceError(
      reserveRes.status === 413 || reserveRes.status === 507 ? 413 : 502,
      "DRIVE_RESERVE_FAILED",
      detail ? `OAIFLow Drive upload rejected: ${detail}` : `OAIFLow Drive could not reserve space (${reserveRes.status}).`
    );
  }
  const reserved = (await reserveRes.json()) as { fileId: string; token: string };

  const form = new FormData();
  form.set("fileId", reserved.fileId);
  form.set("token", reserved.token);
  form.set("file", new Blob([new Uint8Array(bytes)], { type: contentType }), filename);

  const uploadRes = await oaiflowFetch("/v1/files/upload", token, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(120_000),
  });
  if (!uploadRes.ok) {
    const err = await uploadRes.json().catch(() => ({}));
    const detail = typeof (err as any)?.message === "string" ? (err as any).message : (err as any)?.error;
    throw new PipelineServiceError(
      uploadRes.status,
      "DRIVE_UPLOAD_FAILED",
      detail ? `OAIFLow Drive upload failed: ${detail}` : `OAIFLow Drive upload failed (${uploadRes.status}).`
    );
  }
  const uploaded = (await uploadRes.json()) as { file: any };
  return mapOaiflowFile(uploaded.file);
}

export async function downloadDriveFileBytes(
  token: string,
  fileId: string,
): Promise<{ bytes: Buffer; mimeType: string }> {
  const upstream = await oaiflowFetch(`/v1/files/${encodeURIComponent(fileId)}/download?inline=true&variant=original`, token, {
    method: "GET",
    signal: AbortSignal.timeout(60_000),
  });
  if (!upstream.ok) {
    throw new PipelineServiceError(
      upstream.status === 404 ? 404 : 502,
      "DRIVE_FILE_NOT_FOUND",
      `Reference asset (${fileId}) could not be read from your OAIFLow Drive (${upstream.status}).`
    );
  }
  const mimeType = (upstream.headers.get("content-type") || "image/png").split(";")[0].trim();
  const arrayBuf = await upstream.arrayBuffer();
  return { bytes: Buffer.from(arrayBuf), mimeType };
}

export async function moveDriveFileToFolder(token: string, fileId: string, folderId: string): Promise<void> {
  const res = await oaiflowFetch(`/v1/files/${fileId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderId }),
  });
  if (!res.ok) {
    throw new Error(`Could not assign folder (${res.status})`);
  }
}

export async function streamDriveFile(
  req: Request,
  res: Response,
  token: string,
  fileId: string,
  variant: string,
  format?: string,
) {
  const query = new URLSearchParams({ inline: "true", variant });
  if (format) query.set("format", format);
  const headers: Record<string, string> = {};
  const range = req.get("Range");
  if (range) headers.Range = range;
  const ifRange = req.get("If-Range");
  if (ifRange) headers["If-Range"] = ifRange;

  const upstream = await oaiflowFetch(`/v1/files/${fileId}/download?${query.toString()}`, token, {
    method: req.method === "HEAD" ? "HEAD" : "GET",
    headers,
    signal: AbortSignal.timeout(60_000),
  });
  if (![200, 206, 416].includes(upstream.status)) {
    await upstream.body?.cancel().catch(() => {});
    res.status(upstream.status).json({ error: { code: "DRIVE_STREAM_ERROR", message: "Media unavailable in OAIFLow Drive." } });
    return;
  }
  for (const name of ["accept-ranges", "content-range", "content-length", "content-type", "etag", "cache-control"]) {
    const val = upstream.headers.get(name);
    if (val) res.set(name, val);
  }
  res.status(upstream.status);
  if (!upstream.body || req.method === "HEAD") {
    res.end();
    return;
  }
  try {
    await pipeline(Readable.fromWeb(upstream.body as any), res);
  } catch (error) {
    if (!res.destroyed) throw error;
  }
}

export async function fetchInfoelSchedulerUsage(token: string): Promise<InfoelSchedulerStatus> {
  const res = await oaiflowFetch("/v1/infoel-ai/usage", token);
  if (!res.ok) {
    return { connected: false, mode: "oaiflow", models: [] };
  }
  const data = (await res.json()) as any;
  return {
    connected: true,
    mode: "oaiflow",
    models: Array.isArray(data.models) ? data.models : [],
    limits: data.limits,
    usage: data.usage,
  };
}

export async function submitToInfoelScheduler(
  token: string,
  payload: {
    step: PipelineStepId;
    model: string;
    prompt?: string;
    negativePrompt?: string;
    aspectRatio?: "16:9" | "9:16" | "1:1";
    durationSeconds?: number;
    folderId?: string;
    sourceFileId?: string;
    startImageFileId?: string;
    poseFileId?: string;
    faceFileId?: string;
    depthFileId?: string;
    maskFileId?: string;
    backgroundVideoFileId?: string;
    audioFileId?: string;
    referenceFileIds?: string[];
    extractors?: string[];
    targetLabel?: string;
    fps?: number;
    upscaleFactor?: number;
    ttsText?: string;
    ttsLanguage?: "en" | "ro";
  },
): Promise<{ id: string; status: string; model: string; kind: string }> {
  const idempotencyKey = randomUUID();

  // First try the unified /v1/infoel-ai/pipeline route on OAIFLow
  const pipelineRes = await oaiflowFetch("/v1/infoel-ai/pipeline", token, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
  if (pipelineRes.ok) {
    return (await pipelineRes.json()) as any;
  }

  // Graceful compatibility fallback for older OAIFLow revisions that only expose /image, /evaluation/flux2-dev, and /video
  if (pipelineRes.status === 404 && payload.step === "asset_prep") {
    const endpoint = payload.model === "flux2-dev" ? "/v1/infoel-ai/evaluation/flux2-dev" : "/v1/infoel-ai/image";
    const imageRes = await oaiflowFetch(endpoint, token, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ prompt: payload.prompt || "Studio reference asset", variants: 1 }),
    });
    if (!imageRes.ok) {
      const err = await imageRes.json().catch(() => ({}));
      throw new Error((err as any).error ?? `Infoel image queue error (${imageRes.status})`);
    }
    return (await imageRes.json()) as any;
  }

  if (pipelineRes.status === 404 && payload.step === "video_gen" && payload.model === "wan2.2-t2v-a14b") {
    const duration = Math.min(5, Math.max(2, payload.durationSeconds ?? 4));
    const videoRes = await oaiflowFetch("/v1/infoel-ai/video", token, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({
        prompt: payload.prompt || "Cinematic motion sequence",
        durationSeconds: duration,
      }),
    });
    if (!videoRes.ok) {
      const err = await videoRes.json().catch(() => ({}));
      throw new Error((err as any).error ?? `Infoel video queue error (${videoRes.status})`);
    }
    return (await videoRes.json()) as any;
  }

  const err = await pipelineRes.json().catch(() => ({}));
  const rawCode = typeof (err as any)?.error === "string" ? (err as any).error : "";
  throw mapOaiflowSchedulerError(pipelineRes.status, rawCode, payload.model);
}

function mapOaiflowSchedulerError(status: number, rawCode: string, model: string): PipelineServiceError {
  if (status === 401 || rawCode === "unauthorized") {
    return new PipelineServiceError(401, "OAIFLOW_SESSION_EXPIRED", "Your HaloAndrei SSO session expired. Please sign in again.");
  }
  if (status === 402 || rawCode === "plan_required") {
    return new PipelineServiceError(
      403,
      "QUOTA_REQUIRED",
      "Your account does not have active InfoelAI credits or quota enabled."
    );
  }
  if (rawCode === "folder_not_found") {
    return new PipelineServiceError(
      404,
      "DRIVE_FOLDER_NOT_FOUND",
      "The target OAIFLow Drive folder does not belong to your signed-in account."
    );
  }
  if (rawCode === "file_not_found") {
    return new PipelineServiceError(
      404,
      "DRIVE_FILE_NOT_FOUND",
      "The selected media file was not found in your OAIFLow Drive (ensure it finished uploading under this account)."
    );
  }
  if (status === 403 || rawCode === "forbidden" || rawCode === "model_access_denied") {
    return new PipelineServiceError(
      403,
      "QUOTA_FORBIDDEN",
      "Your account does not have permission or quota for this asset or model."
    );
  }
  if (status === 429 || rawCode === "rate_limited") {
    return new PipelineServiceError(
      429,
      "RATE_LIMITED",
      "InfoelAI rate limit reached. Please wait a minute and try again."
    );
  }
  if (status === 404) {
    return new PipelineServiceError(
      503,
      "MODEL_UNSUPPORTED",
      `The InfoelAI scheduler does not accept ${model} pipeline jobs yet.`
    );
  }
  if (rawCode === "model_unavailable") {
    return new PipelineServiceError(
      503,
      "MODEL_UNAVAILABLE",
      `Model "${model}" is not installed or enabled on the InfoelAI worker yet. Skip this optional step or choose an installed model (FLUX.2, Wan 2.2, or Google Flow Veo).`
    );
  }
  if (rawCode === "queue_full") {
    return new PipelineServiceError(
      503,
      "QUEUE_FULL",
      "The InfoelAI scheduler queue is currently full."
    );
  }
  if (status === 503 || rawCode === "worker_unavailable") {
    return new PipelineServiceError(
      503,
      "WORKER_UNAVAILABLE",
      `The InfoelAI GPU worker is currently busy or offline.`
    );
  }
  return new PipelineServiceError(
    status >= 400 && status < 600 ? status : 502,
    "SCHEDULER_ERROR",
    rawCode ? `InfoelAI scheduler rejected request: ${rawCode}` : `InfoelAI scheduler error (HTTP ${status}).`
  );
}

export function collectJobOutputs(result?: {
  fileId?: unknown;
  fileIds?: unknown;
  audioFileId?: unknown;
  faceFileId?: unknown;
  backgroundVideoFileId?: unknown;
}): PipelineJobOutput[] {
  const outputs: PipelineJobOutput[] = [];
  const add = (fileId: unknown, label: string) => {
    if (typeof fileId === "string" && fileId && !outputs.some((item) => item.fileId === fileId)) {
      outputs.push({ fileId, label });
    }
  };
  if (!result) return outputs;
  add(result.audioFileId, "Audio");
  add(result.faceFileId, "Facial motion");
  add(result.backgroundVideoFileId, "Source scene");
  add(result.fileId, "Generated file");
  if (Array.isArray(result.fileIds)) {
    result.fileIds.forEach((fileId, index) => add(fileId, `Variant ${index + 1}`));
  }
  return outputs;
}

export async function pollInfoelSchedulerJob(token: string, jobId: string): Promise<any> {
  const res = await oaiflowFetch(`/v1/infoel-ai/jobs/${jobId}`, token);
  if (!res.ok) {
    throw new Error(`Could not poll Infoel job (${res.status})`);
  }
  return res.json();
}
