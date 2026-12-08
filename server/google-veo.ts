import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import type { GoogleFlowConfigStatus } from "../src/types.ts";
import { PipelineServiceError } from "./oaiflow-media.ts";

const GEMINI_API_BASE = process.env.GOOGLE_FLOW_API_BASE ?? "https://generativelanguage.googleapis.com/v1beta";

interface StoredKeyFile {
  apiKey?: string;
  updatedAt?: string;
}

function secretFilePath(storeFilePath: string): string {
  return resolve(dirname(storeFilePath), "google-flow-secret.json");
}

function maskKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

function envApiKey(): string {
  return (
    process.env.GOOGLE_FLOW_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    ""
  );
}

export async function resolveGoogleFlowApiKey(storeFilePath: string, inlineKey?: string): Promise<string> {
  if (inlineKey && inlineKey.trim()) return inlineKey.trim();
  try {
    const raw = JSON.parse(await readFile(secretFilePath(storeFilePath), "utf8")) as StoredKeyFile;
    if (typeof raw.apiKey === "string" && raw.apiKey.trim()) {
      return raw.apiKey.trim();
    }
  } catch {
    // Fall back to environment key
  }
  return envApiKey();
}

export async function getGoogleFlowConfigStatus(storeFilePath: string): Promise<GoogleFlowConfigStatus> {
  try {
    const raw = JSON.parse(await readFile(secretFilePath(storeFilePath), "utf8")) as StoredKeyFile;
    if (typeof raw.apiKey === "string" && raw.apiKey.trim()) {
      return {
        configured: true,
        source: "saved",
        maskedKey: maskKey(raw.apiKey),
      };
    }
  } catch {
    // Check env key next
  }
  const fromEnv = envApiKey();
  if (fromEnv) {
    return {
      configured: true,
      source: "env",
      maskedKey: maskKey(fromEnv),
    };
  }
  return { configured: false, source: "none" };
}

export async function saveGoogleFlowApiKey(storeFilePath: string, apiKey: string): Promise<GoogleFlowConfigStatus> {
  const target = secretFilePath(storeFilePath);
  const trimmed = apiKey.trim();
  if (!trimmed) {
    await rm(target, { force: true });
    return getGoogleFlowConfigStatus(storeFilePath);
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(
    target,
    JSON.stringify({ apiKey: trimmed, updatedAt: new Date().toISOString() }, null, 2),
    { mode: 0o600 }
  );
  return getGoogleFlowConfigStatus(storeFilePath);
}

export interface VeoReferenceImage {
  base64: string;
  mimeType: string;
}

function normalizeVeoDuration(model: string, requested: number | undefined, hasReferenceImages: boolean): number {
  if (model.startsWith("veo-3") && hasReferenceImages) {
    return 8;
  }
  if (model.startsWith("veo-2")) {
    const val = requested ?? 5;
    return Math.min(8, Math.max(5, val));
  }
  const val = requested ?? 6;
  if (val <= 4) return 4;
  if (val <= 6) return 6;
  return 8;
}

export async function submitGoogleVeoJob(params: {
  apiKey: string;
  model: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: "16:9" | "9:16" | "1:1";
  durationSeconds?: number;
  referenceImages?: VeoReferenceImage[];
}): Promise<{ operationName: string }> {
  const { apiKey, model } = params;
  if (!apiKey) {
    throw new PipelineServiceError(
      400,
      "GOOGLE_FLOW_KEY_REQUIRED",
      "Add your Google AI Studio / Gemini API key in Step 3 to run Google Flow (Veo) video replacement."
    );
  }

  const refs = (params.referenceImages ?? []).slice(0, 3);
  const aspectRatio = params.aspectRatio === "9:16" ? "9:16" : "16:9";
  const durationSeconds = normalizeVeoDuration(model, params.durationSeconds, refs.length > 0);
  const promptText = params.prompt.trim() || "Natural cinematic presenter video replacement preserving scene lighting and motion.";

  const buildBody = (useRefArray: boolean, includeDuration: boolean) => {
    const instance: Record<string, unknown> = { prompt: promptText };
    if (refs.length > 0) {
      if (useRefArray && model.startsWith("veo-3")) {
        instance.referenceImages = refs.map((ref) => ({
          image: {
            bytesBase64Encoded: ref.base64,
            mimeType: ref.mimeType,
          },
          referenceType: "asset",
        }));
      } else {
        instance.image = {
          bytesBase64Encoded: refs[0].base64,
          mimeType: refs[0].mimeType,
        };
      }
    }
    const parameters: Record<string, unknown> = {
      aspectRatio,
      sampleCount: 1,
    };
    if (includeDuration) {
      parameters.durationSeconds = durationSeconds;
    }
    if (params.negativePrompt?.trim()) {
      parameters.negativePrompt = params.negativePrompt.trim();
    }
    return { instances: [instance], parameters };
  };

  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:predictLongRunning`;
  let response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(buildBody(true, true)),
    signal: AbortSignal.timeout(45_000),
  });

  // Compatibility fallback if a model variant prefers single `image` over `referenceImages` or omits durationSeconds
  if (response.status === 400 && refs.length > 0 && model.startsWith("veo-3")) {
    const firstErr = (await response.json().catch(() => null)) as any;
    const msg = String(firstErr?.error?.message ?? "");
    if (/referenceImages|durationSeconds|negativePrompt/i.test(msg)) {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          instances: [
            {
              prompt: promptText,
              image: {
                bytesBase64Encoded: refs[0].base64,
                mimeType: refs[0].mimeType,
              },
            },
          ],
          parameters: { aspectRatio, sampleCount: 1 },
        }),
        signal: AbortSignal.timeout(45_000),
      });
    } else {
      throw new PipelineServiceError(400, "GOOGLE_FLOW_REJECTED", msg || "Google Veo API rejected the request.");
    }
  }

  const payload = (await response.json().catch(() => null)) as any;
  if (!response.ok) {
    const googleMessage = payload?.error?.message || `Google Veo API error (HTTP ${response.status}).`;
    const code =
      response.status === 429
        ? "GOOGLE_FLOW_QUOTA_EXCEEDED"
        : response.status === 401 || response.status === 403
          ? "GOOGLE_FLOW_AUTH_FAILED"
          : "GOOGLE_FLOW_ERROR";
    throw new PipelineServiceError(response.status, code, googleMessage);
  }

  const operationName = typeof payload?.name === "string" ? payload.name.trim() : "";
  if (!operationName) {
    throw new PipelineServiceError(502, "GOOGLE_FLOW_INVALID_OP", "Google Veo API did not return an operation ID.");
  }

  return { operationName };
}

export async function pollGoogleVeoJob(params: {
  apiKey: string;
  operationName: string;
}): Promise<
  | { status: "running" }
  | { status: "failed"; error: string }
  | { status: "ready"; videoBytes: Buffer; mimeType: string }
> {
  const { apiKey, operationName } = params;
  if (!apiKey) {
    return { status: "failed", error: "Google Flow / Gemini API key is missing." };
  }
  const cleanOp = operationName.replace(/^\/+/, "");
  const pollUrl = `${GEMINI_API_BASE}/${cleanOp}`;

  const res = await fetch(pollUrl, {
    method: "GET",
    headers: { "x-goog-api-key": apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    return {
      status: "failed",
      error: data?.error?.message || `Google Veo operation check failed (HTTP ${res.status}).`,
    };
  }

  if (!data?.done) {
    return { status: "running" };
  }

  if (data.error) {
    return {
      status: "failed",
      error: data.error.message || "Google Veo video generation failed.",
    };
  }

  const sample =
    data.response?.generateVideoResponse?.generatedSamples?.[0]?.video ??
    data.response?.videos?.[0] ??
    data.response?.generatedSamples?.[0]?.video;

  if (typeof sample?.bytesBase64Encoded === "string" && sample.bytesBase64Encoded) {
    return {
      status: "ready",
      videoBytes: Buffer.from(sample.bytesBase64Encoded, "base64"),
      mimeType: sample.mimeType || "video/mp4",
    };
  }

  const videoUri = typeof sample?.uri === "string" ? sample.uri : "";
  if (!videoUri) {
    const filteredReason =
      data.response?.generateVideoResponse?.raiMediaFilteredReasons?.[0] ||
      "Google Veo completed without returning a video sample (check safety filters or prompt).";
    return { status: "failed", error: String(filteredReason) };
  }

  const downloadRes = await fetch(videoUri, {
    method: "GET",
    headers: { "x-goog-api-key": apiKey },
    redirect: "follow",
    signal: AbortSignal.timeout(120_000),
  });
  if (!downloadRes.ok) {
    return {
      status: "failed",
      error: `Failed to download generated Google Veo video (HTTP ${downloadRes.status}).`,
    };
  }

  const arrayBuffer = await downloadRes.arrayBuffer();
  return {
    status: "ready",
    videoBytes: Buffer.from(arrayBuffer),
    mimeType: (downloadRes.headers.get("content-type") || "video/mp4").split(";")[0].trim(),
  };
}
