import { useEffect, useRef, useState } from "react";
import { OaiflowFileControl } from "./OaiflowFileControl.tsx";
import { PipelineOutputs } from "./PipelineOutputs.tsx";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Cpu,
  FolderOpen,
  FolderPlus,
  Mic,
  MessagesSquare,
  Play,
  Plus,
  Scissors,
  SkipForward,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api.ts";
import type {
  DriveFolder,
  DriveMediaFile,
  GoogleFlowConfigStatus,
  GpuQueueJobItem,
  InfoelSchedulerStatus,
  MediaProject,
  PipelineModelSpec,
  PipelineRun,
  PipelineStepId,
  PublicSentiment,
  SentimentPersona,
  UnifiedGpuQueueSnapshot,
  VideoGenProvider,
} from "../types.ts";
import { VideoPreviewCard } from "./VideoPreviewCard.tsx";

const STEP_ORDER: { id: PipelineStepId; number: string; title: string; subtitle: string; optional: boolean }[] = [
  { id: "extract", number: "01", title: "Extraction", subtitle: "Pose, Depth & Segmentation", optional: true },
  { id: "asset_prep", number: "02", title: "Asset Prep", subtitle: "Target Avatar & Background (FLUX)", optional: true },
  { id: "narration", number: "03", title: "Narration Script", subtitle: "Draft dialogue with Tenet Qwen4", optional: true },
  { id: "video_gen", number: "04", title: "Video Generator", subtitle: "Character replacement and generation", optional: true },
  { id: "lipsync", number: "05", title: "Audio & Lip Sync", subtitle: "InfiniteTalk, Wan S2V & MultiTalk", optional: true },
  { id: "postprocess", number: "06", title: "Post Processing", subtitle: "Motion Smooth, Upscale & FFmpeg Mux", optional: true },
  { id: "sentiment", number: "07", title: "Public Sentiment", subtitle: "40 simulated persona reviews", optional: true },
];

interface MediaPipelineStudioProps {
  canEdit: boolean;
  quotaAllowed?: boolean;
  userEmail?: string;
  projects?: MediaProject[];
  initialCampaignId?: string;
  initialProjectId?: string;
  initialProjectTitle?: string;
  initialStep?: PipelineStepId;
  initialStepNonce?: number;
  initialFolderName?: string;
  returnUrl?: string;
  onSelectProject?: (projectId: string | undefined, step?: PipelineStepId) => void;
  onCreateProject?: () => void;
  onRunChange?: (run: PipelineRun) => void;
  onToast: (message: string) => void;
  onInspectVideo?: (video: { title: string; url: string }) => void;
}

export function MediaPipelineStudio({
  canEdit,
  quotaAllowed = true,
  userEmail,
  projects = [],
  initialCampaignId,
  initialProjectId,
  initialProjectTitle,
  initialStep,
  initialStepNonce,
  initialFolderName = "Vision AI Studio",
  returnUrl,
  onSelectProject,
  onCreateProject,
  onRunChange,
  onToast,
  onInspectVideo,
}: MediaPipelineStudioProps) {

  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("");
  const [newFolderName, setNewFolderName] = useState("");
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);

  const [files, setFiles] = useState<DriveMediaFile[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);

  const [models, setModels] = useState<PipelineModelSpec[]>([]);
  const [scheduler, setScheduler] = useState<InfoelSchedulerStatus | null>(null);
  const [gpuQueue, setGpuQueue] = useState<UnifiedGpuQueueSnapshot | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [activeRun, setActiveRun] = useState<PipelineRun | null>(null);
  const [activeStep, setActiveStep] = useState<PipelineStepId>(initialStep ?? "extract");

  useEffect(() => {
    if (initialStep) {
      setActiveStep(initialStep);
    }
  }, [initialStep, initialStepNonce, initialProjectId]);

  const activeRunId = useRef<string | undefined>(undefined);
  const applyActiveRun = (next: PipelineRun | null) => {
    if (activeRunId.current !== next?.id) setSelectedFileIds(next?.sourceFileIds ?? []);
    activeRunId.current = next?.id;
    setActiveRun(next);
    if (next) {
      onRunChange?.(next);
    }
  };

  const [submittingStep, setSubmittingStep] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  // Step 1 Extraction inputs
  const [extractPose, setExtractPose] = useState(true);
  const [extractDepth, setExtractDepth] = useState(true);
  const [extractMask, setExtractMask] = useState(true);
  const [extractDepthModel, setExtractDepthModel] = useState<"depth-anything-3" | "depth-anything-v2">("depth-anything-3");
  const [extractSegModel, setExtractSegModel] = useState<"sam3" | "sam2.1">("sam3");
  const [extractTargetLabel, setExtractTargetLabel] = useState("person");

  // Step 2 Asset Prep (FLUX) inputs
  const [fluxModel, setFluxModel] = useState<"flux2-klein-4b" | "flux2-dev">("flux2-klein-4b");
  const [avatarPrompt, setAvatarPrompt] = useState(
    "Editorial studio presenter avatar, crisp key lighting, clean posture, photorealistic"
  );
  const [bgPrompt, setBgPrompt] = useState(
    "Modern architectural creator studio background, soft depth of field, warm ambient light"
  );
  const [assetRole, setAssetRole] = useState<"avatar" | "background">("avatar");

  const [videoProvider, setVideoProvider] = useState<VideoGenProvider>("infoelai");
  const [wanModel, setWanModel] = useState("wan2.2-animate-14b");
  const [veoModel, setVeoModel] = useState("veo-3.1-generate-preview");
  const [googleFlowConfig, setGoogleFlowConfig] = useState<GoogleFlowConfigStatus>({ configured: false, source: "none" });
  const [googleApiKeyInput, setGoogleApiKeyInput] = useState("");
  const [editingGoogleKey, setEditingGoogleKey] = useState(false);
  const [savingGoogleKey, setSavingGoogleKey] = useState(false);
  const [videoPrompt, setVideoPrompt] = useState(
    "Confident studio presenter demonstrating the product with smooth natural camera movement"
  );
  const videoPromptDraftRun = useRef<string | undefined>(undefined);
  const [negativePrompt, setNegativePrompt] = useState("blurry, flicker, distorted hands, watermark");
  const [durationSeconds, setDurationSeconds] = useState<number>(5);

  // Step 4 Audio Lip Sync inputs
  const [lipSyncModel, setLipSyncModel] = useState<"infinitetalk" | "wan2.2-s2v" | "multitalk" | "latentsync-1.6">(
    "infinitetalk"
  );
  const [ttsText, setTtsText] = useState("");
  const [ttsLanguage, setTtsLanguage] = useState<"en" | "ro">("en");
  const [narrationBrief, setNarrationBrief] = useState("");
  useEffect(() => {
    setTtsText(activeRun?.narration?.text ?? "");
    setTtsLanguage(activeRun?.narration?.language ?? "en");
  }, [activeRun?.id, activeRun?.narration?.text, activeRun?.narration?.language]);

  const [sentimentData, setSentimentData] = useState<{ runId: string; personas: SentimentPersona[]; sentiment?: PublicSentiment }>();
  const [sentimentVideoPrompt, setSentimentVideoPrompt] = useState("");
  useEffect(() => { setSentimentVideoPrompt(""); }, [activeRun?.id]);

  const currentSentiment = sentimentData?.runId === activeRun?.id ? sentimentData : undefined;
  const sentiment = currentSentiment?.sentiment ?? activeRun?.sentiment;

  useEffect(() => {
    const runId = activeRun?.id;
    if (activeStep !== "sentiment" || !runId) return;
    let live = true;
    let next: ReturnType<typeof setTimeout>;
    let failures = 0;
    const poll = async () => {
      try {
        const response = await api.getPublicSentiment(runId);
        if (!live) return;
        failures = 0;
        setSentimentData({ runId, ...response });
        if (response.sentiment?.status === "running") next = setTimeout(poll, 2500);
      } catch (error) {
        if (!live) return;
        if (++failures <= 3) next = setTimeout(poll, 2500);
        else setStepError(error instanceof Error ? error.message : "Could not load persona reviews.");
      }
    };
    void poll();
    return () => { live = false; clearTimeout(next); };
  }, [activeStep, activeRun?.id, sentiment?.startedAt]);

  // Step 5 Post Processing inputs
  const [vfiModel, setVfiModel] = useState<"gimm-vfi" | "rife">("gimm-vfi");
  const [upscaleModel, setUpscaleModel] = useState<"seedvr2" | "realesrgan">("seedvr2");
  const [targetFps, setTargetFps] = useState<number>(60);
  const [upscaleFactor, setUpscaleFactor] = useState<1 | 2 | 4>(2);
  const [runFFmpegMux, setRunFFmpegMux] = useState(true);

  const loadStudio = async () => {
    try {
      const runsRes = await api.getPipelineRuns(initialCampaignId, initialProjectId);
      const scopedRuns = initialProjectId
        ? runsRes.runs.filter((r) => r.projectId === initialProjectId)
        : runsRes.runs.filter((r) => !r.projectId);
      setRuns(scopedRuns);
      const [folderRes, modelsRes, veoCfg] = await Promise.all([
        api.getDriveFolders(initialFolderName),
        api.getPipelineModels(),
        api.getGoogleFlowConfig().catch(() => ({ configured: false, source: "none" as const })),
      ]);
      setFolders(folderRes.folders);
      setGoogleFlowConfig(veoCfg);
      const targetFolderId = activeFolderId || folderRes.designatedFolder?.id || folderRes.folders[0]?.id || "";
      setActiveFolderId(targetFolderId);
      setModels(modelsRes.models);
      setScheduler(modelsRes.scheduler);

      if (scopedRuns.length > 0) {
        applyActiveRun(scopedRuns[0]);
      } else if (canEdit) {
        const created = await api.createPipelineRun({
          title: initialProjectTitle ?? (initialCampaignId ? `Campaign ${initialCampaignId} Media` : "Studio Pipeline"),
          campaignId: initialCampaignId,
          projectId: initialProjectId,
          folderId: targetFolderId,
          folderName: initialFolderName,
          orientation: "portrait",
        });
        setRuns([created.run]);
        applyActiveRun(created.run);
      } else {
        applyActiveRun(null);
      }
    } catch (error: any) {
      onToast(error.message || "Could not load OAIFLow Drive & Pipeline Studio.");
    }
  };

  useEffect(() => {
    void loadStudio();
  }, [initialCampaignId, initialProjectId]);

  // Live SSE subscription to the unified InfoelAI GPU queue (Codex + Vision AI + Google Flow)
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;

    void api.getGpuQueue().then((snap) => {
      if (!closed) setGpuQueue(snap);
    }).catch(() => undefined);

    if (typeof EventSource !== "undefined") {
      source = new EventSource("/api/v1/pipeline/queue/stream", { withCredentials: true });
      source.onopen = () => {
        if (!closed) setSseConnected(true);
      };
      source.addEventListener("queue", (event) => {
        if (closed) return;
        try {
          const snap = JSON.parse((event as MessageEvent).data) as UnifiedGpuQueueSnapshot;
          setGpuQueue(snap);
          setSseConnected(true);
        } catch {
          // Ignore malformed frame
        }
      });
      source.onerror = () => {
        if (!closed) setSseConnected(false);
      };
    }

    return () => {
      closed = true;
      source?.close();
    };
  }, []);

  const handleCancelQueuedJob = async (jobId: string) => {
    try {
      const res = await api.cancelGpuQueueJob(jobId);
      setGpuQueue(res.queue);
      if (res.run && activeRun && res.run.id === activeRun.id) {
        applyActiveRun(res.run);
      }
      onToast("Removed job from GPU waiting queue");
    } catch (error: any) {
      const msg = error.message || "Could not cancel queued job";
      setStepError(msg);
      onToast(msg);
    }
  };

  useEffect(() => {
    let current = true;
    const missingIds = selectedFileIds.filter((id) => !files.some((file) => file.id === id));
    if (missingIds.length) {
      void Promise.allSettled(missingIds.map((id) => api.getDriveFile(id))).then((results) => {
        if (!current) return;
        const loaded = results.flatMap((result) => result.status === "fulfilled" ? [result.value.file] : []);
        if (loaded.length) setFiles((previous) => [...previous, ...loaded.filter((file) => !previous.some((item) => item.id === file.id))]);
      });
    }
    return () => { current = false; };
  }, [selectedFileIds]);

  // Poll active InfoelAI / Google Flow jobs automatically
  useEffect(() => {
    if (!activeRun) return;
    const pendingJobs = activeRun.jobs.filter(
      (j) => j.provider !== "external" && (j.status === "waiting_gpu" || j.status === "queued" || j.status === "running")
    );
    if (pendingJobs.length === 0) return;

    const timer = window.setInterval(async () => {
      try {
        for (const job of pendingJobs) {
          const res = await api.pollPipelineJob(activeRun.id, job.id);
          applyActiveRun(res.run);
          setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
          const label = res.job.provider === "google_flow" ? "Google Flow (Veo)" : "InfoelAI";
          if (res.job.status === "ready") {
            onToast(`${label} completed ${res.job.model}`);
          } else if (res.job.status === "failed") {
            const failMsg = `${label} job failed: ${res.job.error || "worker error"}`;
            setStepError(failMsg);
            onToast(failMsg);
          }
        }
      } catch {
        // retry on next tick
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, [activeRun?.id, activeRun?.jobs.map((j) => `${j.id}:${j.status}`).join(","), activeFolderId]);

  const updateSelection = async (ids: string[]) => {
    setSelectedFileIds(ids);
    if (!activeRun || !canEdit) return;
    try {
      const res = await api.updatePipelineRun(activeRun.id, { sourceFileIds: ids });
      if (activeRunId.current === res.run.id) applyActiveRun(res.run);
    } catch (error) {
      onToast(error instanceof Error ? error.message : "Could not save pipeline inputs.");
    }
  };

  const selectInput = (file: DriveMediaFile) => {
    if (selectedFileIds.includes(file.id)) return;
    if (selectedFileIds.length >= 12) {
      onToast("Remove an input before adding another file. A run can have up to 12 inputs.");
      return;
    }
    setFiles((previous) => [file, ...previous.filter((item) => item.id !== file.id)]);
    void updateSelection([...selectedFileIds, file.id]);
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !canEdit) return;
    try {
      const res = await api.createDriveFolder(newFolderName.trim());
      setFolders((prev) => (prev.some((f) => f.id === res.folder.id) ? prev : [...prev, res.folder]));
      setActiveFolderId(res.folder.id);
      setNewFolderName("");
      setShowNewFolderInput(false);
      onToast(`Drive folder "${res.folder.name}" ready`);
    } catch (error: any) {
      onToast(error.message || "Could not create folder");
    }
  };

  const ensureRun = async (): Promise<PipelineRun> => {
    if (activeRun) return activeRun;
    const folder = folders.find((f) => f.id === activeFolderId);
    const created = await api.createPipelineRun({
      title: initialProjectTitle ?? (initialCampaignId ? `Campaign ${initialCampaignId}` : "Studio Pipeline"),
      campaignId: initialCampaignId,
      projectId: initialProjectId,
      folderId: activeFolderId,
      folderName: folder?.name || initialFolderName,
      orientation: "portrait",
      sourceFileIds: selectedFileIds,
    });
    applyActiveRun(created.run);
    setRuns((prev) => [created.run, ...prev]);
    return created.run;
  };

  const handleSkipStep = async (step: PipelineStepId) => {
    const run = await ensureRun();
    const res = await api.updatePipelineRun(run.id, { stepStates: { [step]: "skipped" } });
    applyActiveRun(res.run);
    const idx = STEP_ORDER.findIndex((s) => s.id === step);
    if (idx >= 0 && idx < STEP_ORDER.length - 1) {
      setActiveStep(STEP_ORDER[idx + 1].id);
    }
  };

  const handleSaveGoogleKey = async () => {
    if (!canEdit) return;
    setSavingGoogleKey(true);
    setStepError(null);
    try {
      const saved = await api.saveGoogleFlowConfig(googleApiKeyInput.trim());
      setGoogleFlowConfig(saved);
      setGoogleApiKeyInput("");
      setEditingGoogleKey(false);
      onToast(saved.configured ? "Saved Google Flow / Gemini API key" : "Cleared Google Flow API key");
    } catch (error: any) {
      const msg = error.message || "Could not save Google Flow API key";
      setStepError(msg);
      onToast(msg);
    } finally {
      setSavingGoogleKey(false);
    }
  };

  const handleNarration = async (generate: boolean) => {
    if (!canEdit) return;
    setSubmittingStep(true);
    setStepError(null);
    try {
      const run = await ensureRun();
      if (generate) {
        const { script } = await api.generateNarration(run.id, {
          brief: narrationBrief.trim() || videoPrompt.trim(),
          language: ttsLanguage,
          seconds: durationSeconds,
        });
        if (activeRunId.current === run.id) setTtsText(script.text);
      } else {
        const { run: updated } = await api.updatePipelineRun(run.id, {
          narration: { text: ttsText.trim(), language: ttsLanguage },
        });
        setRuns((prev) => prev.map((item) => item.id === updated.id ? updated : item));
        if (activeRunId.current === run.id) {
          applyActiveRun(updated);
          if (videoProvider === "infoelai") setWanModel("minimax-h3");
          else if (!veoModel.startsWith("veo-3.1-")) setVeoModel("veo-3.1-generate-preview");
          setActiveStep("video_gen");
        }
      }
    } catch (error) {
      setStepError(error instanceof Error ? error.message : "Could not update the narration script.");
    } finally {
      setSubmittingStep(false);
    }
  };

  const handlePublicSentiment = async () => {
    if (!canEdit || !quotaAllowed) return;
    setSubmittingStep(true);
    setStepError(null);
    try {
      const run = await ensureRun();
      const draftPrompt = videoPromptDraftRun.current === run.id ? videoPrompt.trim() : undefined;
      const response = await api.startPublicSentiment(run.id, sentimentVideoPrompt.trim() || draftPrompt);
      if (activeRunId.current === run.id) setSentimentData({ runId: run.id, ...response });
    } catch (error) {
      setStepError(error instanceof Error ? error.message : "Could not generate persona reviews.");
    } finally {
      setSubmittingStep(false);
    }
  };

  const handleRunStep = async (step: PipelineStepId, overrideModel?: string) => {
    if (!canEdit) return;
    setSubmittingStep(true);
    setStepError(null);
    try {
      const run = await ensureRun();
      const aspectRatio = run.orientation === "portrait" ? "9:16" : "16:9";
      const folderIdParam = activeFolderId && activeFolderId !== "__ALL__" ? activeFolderId : undefined;
      let model = overrideModel || "";
      let payload: Parameters<typeof api.executePipelineStep>[1] = {
        step,
        model: "",
        aspectRatio,
        folderId: folderIdParam,
      };

      if (step === "extract") {
        const selectedExtractors = [
          ...(extractPose ? ["dwpose"] : []),
          ...(extractDepth ? [extractDepthModel] : []),
          ...(extractMask ? [extractSegModel] : []),
        ];
        const targetModels = overrideModel ? [overrideModel] : selectedExtractors;
        if (targetModels.length === 0) {
          const msg = "Select at least one extractor (Pose, Depth, or Mask) to create.";
          setStepError(msg);
          onToast(msg);
          return;
        }
        const sourceFileId = selectedFileIds[0] || run.sourceFileIds[0];
        const queuedModels: string[] = [];
        const waitingModels: string[] = [];
        const failedMessages: string[] = [];
        for (const extractorModel of targetModels) {
          const res = await api.executePipelineStep(run.id, {
            step: "extract",
            model: extractorModel,
            aspectRatio,
            folderId: folderIdParam,
            sourceFileId,
            extractors: targetModels,
            targetLabel: extractTargetLabel,
          });
          applyActiveRun(res.run);
          setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
          if (res.file) {
            setFiles((prev) => [res.file!, ...prev.filter((f) => f.id !== res.file!.id)]);
          }
          if (res.job.status === "failed") {
            failedMessages.push(`${extractorModel}: ${res.job.error || "failed"}`);
          } else if (res.job.status === "waiting_gpu") {
            waitingModels.push(extractorModel);
          } else {
            queuedModels.push(extractorModel);
          }
        }
        if (failedMessages.length > 0) {
          const failMsg = failedMessages.join(" · ");
          setStepError(failMsg);
          onToast(failMsg);
        } else if (waitingModels.length > 0 && queuedModels.length === 0) {
          onToast(`Added ${waitingModels.join(", ")} to unified GPU queue — waiting for GPU`);
        } else {
          const allStarted = [...queuedModels, ...waitingModels];
          onToast(`Queued ${allStarted.join(", ")} on InfoelAI GPU queue`);
        }
        return;
      } else if (step === "asset_prep") {
        model = overrideModel || fluxModel;
        payload = {
          step,
          model,
          aspectRatio,
          folderId: folderIdParam,
          assetRole,
          prompt: assetRole === "avatar" ? avatarPrompt : bgPrompt,
          referenceFileIds: selectedFileIds.slice(0, 4),
        };
      } else if (step === "video_gen") {
        const isGoogle = videoProvider === "google_flow";
        model = overrideModel || (isGoogle ? veoModel : wanModel);
        payload = {
          step,
          model,
          provider: videoProvider,
          googleApiKey: isGoogle && googleApiKeyInput.trim() ? googleApiKeyInput.trim() : undefined,
          saveGoogleApiKey: isGoogle && Boolean(googleApiKeyInput.trim()),
          aspectRatio,
          folderId: folderIdParam,
          sourceFileId: selectedFileIds.find((id) => files.find((file) => file.id === id)?.kind === "video") ?? run.sourceFileIds[0],
          prompt: videoPrompt,
          negativePrompt,
          durationSeconds,
          startImageFileId: run.artifacts.avatarFileId || selectedFileIds.find((id) => files.find((f) => f.id === id)?.kind === "image"),
          poseFileId: run.artifacts.poseFileId,
          faceFileId: run.artifacts.faceFileId,
          depthFileId: run.artifacts.depthFileId,
          maskFileId: run.artifacts.maskFileId,
          backgroundVideoFileId: run.artifacts.backgroundVideoFileId,
          referenceFileIds: [
            run.artifacts.avatarFileId,
            run.artifacts.backgroundFileId,
            ...selectedFileIds.filter((id) => files.find((f) => f.id === id)?.kind === "image"),
          ]
            .filter((v, idx, arr): v is string => Boolean(v) && arr.indexOf(v) === idx)
            .slice(0, 3),
        };
      } else if (step === "lipsync") {
        model = overrideModel || lipSyncModel;
        const selectedAudio = selectedFileIds.find((id) => files.find((f) => f.id === id)?.kind === "audio");
        const selectedVideo =
          run.artifacts.generatedVideoFileId ||
          selectedFileIds.find((id) => files.find((f) => f.id === id)?.kind === "video");
        payload = {
          step,
          model,
          aspectRatio,
          folderId: folderIdParam,
          sourceFileId: selectedVideo,
          audioFileId: run.artifacts.audioFileId || selectedAudio,
          ttsText: ttsText.trim() || undefined,
          ttsLanguage,
        };
      } else if (step === "postprocess") {
        model = overrideModel || (runFFmpegMux ? "ffmpeg-mux" : upscaleModel);
        const sourceVideo =
          run.artifacts.lipSyncedVideoFileId ||
          run.artifacts.generatedVideoFileId ||
          selectedFileIds.find((id) => files.find((f) => f.id === id)?.kind === "video");
        payload = {
          step,
          model,
          aspectRatio,
          folderId: folderIdParam,
          sourceFileId: sourceVideo,
          audioFileId: run.artifacts.audioFileId,
          fps: targetFps,
          upscaleFactor,
          extractors: [vfiModel, upscaleModel],
        };
      }

      const res = await api.executePipelineStep(run.id, payload);
      if (step === "video_gen" && videoProvider === "google_flow" && googleApiKeyInput.trim()) {
        const refreshedCfg = await api.getGoogleFlowConfig().catch(() => null);
        if (refreshedCfg) setGoogleFlowConfig(refreshedCfg);
        setGoogleApiKeyInput("");
        setEditingGoogleKey(false);
      }
      applyActiveRun(res.run);
      setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
      if (res.file) {
        setFiles((prev) => [res.file!, ...prev.filter((f) => f.id !== res.file!.id)]);
      }
      const providerName = step === "video_gen" && videoProvider === "google_flow" ? "Google Flow (Veo)" : "InfoelAI GPU queue";
      if (res.job.status === "failed") {
        const failMsg = res.job.error || `Could not run ${model} on ${providerName}`;
        setStepError(failMsg);
        onToast(failMsg);
      } else {
        onToast(
          res.job.status === "waiting_gpu"
            ? `Added ${model} to unified GPU queue — waiting for GPU`
            : `Queued ${model} on ${providerName} (${res.job.status})`
        );
      }
    } catch (error: any) {
      const msg = error.message || "Failed to queue pipeline job";
      setStepError(msg);
      onToast(msg);
    } finally {
      setSubmittingStep(false);
    }
  };

  const roleForFile = (id: string) => {
    if (!activeRun) return undefined;
    const a = activeRun.artifacts;
    if (a.finalVideoFileId === id) return "Final Master";
    if (a.lipSyncedVideoFileId === id) return "Lip-Synced";
    if (a.generatedVideoFileId === id) return "WAN Video";
    if (a.avatarFileId === id) return "Target Avatar";
    if (a.backgroundFileId === id) return "Target BG";
    if (a.poseFileId === id) return "DWPose";
    if (a.depthFileId === id) return "Depth Map";
    if (a.maskFileId === id) return "SAM Mask";
    return undefined;
  };

  const narrationForRender = activeRun?.steps.narration !== "skipped" ? activeRun?.narration : undefined;
  const supportsDialogue = videoProvider === "google_flow" ? veoModel.startsWith("veo-3.1-") : wanModel === "minimax-h3";

  const scopedRuns = activeRun ? [activeRun, ...runs.filter((run) => run.id !== activeRun.id)] : runs;
  const queueRows: GpuQueueJobItem[] = [...(gpuQueue?.items ?? [])];
  const visibleJobs = new Map(scopedRuns.flatMap((run) => run.jobs.map((job) => [job.id, { run, job }] as const)));
  for (const [id, { run, job }] of visibleJobs) {
    if (queueRows.some((item) => item.id === id)) continue;
    queueRows.push({
      id, source: job.provider === "google_flow" ? "google_flow" : "vision-ai",
      model: job.model, status: job.status, position: job.queuePosition ?? -1,
      step: job.step, runId: run.id, label: run.title, enqueuedAt: job.createdAt,
      finishedAt: job.finishedAt, error: job.error,
    });
  }

  const stepModels = (step: PipelineStepId, providerFilter?: VideoGenProvider) =>
    models.filter((m) => m.step === step && (!providerFilter || (m.provider ?? "infoelai") === providerFilter));

  return (
    <div className="pipeline-studio">
      {/* Project Switcher Pill Bar */}
      {(projects.length > 0 || onCreateProject) && (
        <div className="pipeline-project-pills-bar" role="region" aria-label="Pipeline projects">
          <span className="pipeline-project-pills-label">
            <Clapperboard size={14} /> Project:
          </span>
          <div className="pipeline-project-pills-scroll">
            {projects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                className={`project-pipeline-pill ${initialProjectId === proj.id ? "active" : ""}`}
                onClick={() => onSelectProject?.(proj.id, activeStep)}
              >
                <span>{proj.title}</span>
              </button>
            ))}
            <button
              type="button"
              className={`project-pipeline-pill ${!initialProjectId ? "active" : ""}`}
              onClick={() => onSelectProject?.(undefined, activeStep)}
            >
              <span>Scratch Studio</span>
            </button>
            {canEdit && onCreateProject && (
              <button
                type="button"
                className="project-pipeline-pill create-new"
                onClick={onCreateProject}
              >
                <Plus size={12} />
                <span>New Project</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top InfoelAI Scheduler & Drive Folder Header */}
      <div className="pipeline-topbar">
        <div className="pipeline-topbar-left">
          <div className="drive-folder-control">
            <FolderOpen size={16} />
            <label htmlFor="drive-folder-select" className="sr-only">
              OAIFLow Drive Folder
            </label>
            <select
              id="drive-folder-select"
              className="filter-select"
              value={activeFolderId}
              onChange={(e) => {
                setActiveFolderId(e.target.value);
              }}
            >
              {folders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  Drive / {folder.name}
                </option>
              ))}
            </select>

            {canEdit && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setShowNewFolderInput((v) => !v)}
                title="Create designated OAIFLow Drive folder"
              >
                <FolderPlus size={14} />
                <span>Folder</span>
              </button>
            )}
          </div>

          {showNewFolderInput && (
            <div className="new-folder-inline">
              <input
                type="text"
                className="form-input"
                placeholder="New Drive folder name..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
              />
              <button type="button" className="btn-primary" onClick={handleCreateFolder}>
                Create
              </button>
            </div>
          )}
        </div>

        <div className="pipeline-topbar-right">
          <div
            className={`scheduler-pill ${
              gpuQueue?.gpu.busy
                ? gpuQueue.gpu.activeSource === "codex"
                  ? "busy-codex"
                  : "busy-media"
                : gpuQueue?.gpu.online
                  ? "online"
                  : "offline"
            }`}
          >
            <Cpu size={14} />
            <span>
              {gpuQueue?.gpu.busy
                ? `GPU Busy · ${gpuQueue.gpu.activeSource === "codex" ? "Codex" : "Vision AI"} (${gpuQueue.gpu.activeModel || "active"})`
                : gpuQueue?.gpu.online
                  ? "InfoelAI GPU Ready"
                  : "InfoelAI Scheduler"}
            </span>
            {sseConnected && <span className="sse-live-dot" title="Live SSE queue stream connected">LIVE</span>}
          </div>

          {returnUrl && (
            <a href={returnUrl} className="btn-secondary">
              <ArrowLeft size={14} />
              <span>Back to MonetiseFlow</span>
            </a>
          )}

        </div>
      </div>

      <div className="pipeline-workspace-grid">
        <section className="drive-library-pane" aria-label="Pipeline inputs">
          <div className="library-toolbar">
            <div>
              <h2>Pipeline inputs</h2>
              <p>Upload a file or choose an existing video, image, or audio file.</p>
            </div>
            {canEdit && (
              <OaiflowFileControl
                folderId={activeFolderId}
                defaultFolderName={initialFolderName}
                onMediaSelect={selectInput}
              />
            )}
          </div>
          {selectedFileIds.length > 0 && (
            <>
              <div className="selection-summary-bar">
                <strong>{selectedFileIds.length} selected</strong>
                {canEdit && <button type="button" className="action-btn-sm" onClick={() => void updateSelection([])}>Clear selection</button>}
              </div>
              <div className="drive-media-masonry">
                {selectedFileIds.map((id, index) => {
                  const file = files.find((item) => item.id === id);
                  return file ? (
                    <VideoPreviewCard
                      key={id}
                      file={file}
                      selectedIndex={index}
                      roleBadge={roleForFile(id)}
                      onToggleSelect={() => { if (canEdit) void updateSelection(selectedFileIds.filter((value) => value !== id)); }}
                      onInspect={(item) => {
                        if (item.kind === "video" && onInspectVideo) onInspectVideo({ title: item.filename, url: item.streamUrl });
                        else window.open(item.streamUrl, "_blank", "noopener,noreferrer");
                      }}
                    />
                  ) : <button key={id} type="button" className="btn-secondary" disabled={!canEdit}
                    onClick={() => void updateSelection(selectedFileIds.filter((value) => value !== id))}>Remove input {index + 1}</button>;
                })}
              </div>
            </>
          )}
        </section>

        <section className="pipeline-wizard-pane">
          <div className="wizard-header">
            <div>
              <span className="wizard-eyebrow">OPTIONAL MULTI-STAGE PIPELINE · INFOELAI QUEUE</span>
              <h2>{activeRun?.title || "Media Creation Pipeline"}</h2>
            </div>
            {runs.length > 1 && (
              <select
                aria-label="Pipeline run"
                className="filter-select"
                value={activeRun?.id || ""}
                onChange={(e) => {
                  const found = runs.find((r) => r.id === e.target.value);
                  if (found) applyActiveRun(found);
                }}
              >
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            )}
            <div className="orientation-toggle" role="group" aria-label="Target output orientation">
              <button
                type="button"
                className={`toggle-chip ${activeRun?.orientation !== "landscape" ? "active" : ""}`}
                onClick={async () => {
                  const run = await ensureRun();
                  const res = await api.updatePipelineRun(run.id, { orientation: "portrait" });
                  setActiveRun(res.run);
                }}
              >
                9:16 Portrait
              </button>
              <button
                type="button"
                className={`toggle-chip ${activeRun?.orientation === "landscape" ? "active" : ""}`}
                onClick={async () => {
                  const run = await ensureRun();
                  const res = await api.updatePipelineRun(run.id, { orientation: "landscape" });
                  setActiveRun(res.run);
                }}
              >
                16:9 Landscape
              </button>
            </div>
          </div>

          {/* Pipeline step navigation */}
          <div className="pipeline-stepper-nav">
            {STEP_ORDER.map((step) => {
              const status = (step.id === "sentiment" ? sentiment?.status : activeRun?.steps[step.id]) ?? "pending";
              const isCurrent = activeStep === step.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  className={`pipeline-step-tab ${isCurrent ? "active" : ""} status-${status}`}
                  onClick={() => setActiveStep(step.id)}
                >
                  <span className="step-num">{step.number}</span>
                  <span className="step-text">
                    <strong>{step.title}</strong>
                    <small>
                      {status === "ready"
                        ? "Ready"
                        : status === "skipped"
                          ? "Skipped"
                          : status === "waiting_gpu"
                            ? "Waiting for GPU"
                            : status === "queued" || status === "running"
                              ? activeRun?.jobs.find((j) => j.step === step.id)?.provider === "google_flow"
                                ? "Running on Google Flow"
                                : "Running on infoelai"
                              : "Optional"}
                    </small>
                  </span>
                  {status === "ready" && <CheckCircle2 size={14} className="step-done-icon" />}
                </button>
              );
            })}
          </div>

          {/* Quota & Inline Error Alerts */}
          {!quotaAllowed && (
            <div className="pipeline-inline-alert warning" role="alert">
              <div>
                <strong>No pipeline quota assigned to {userEmail || "this account"}</strong>
                <p>Pipeline GPU and Google Flow credits are restricted to registered quota accounts (haloandrei@gmail.com and ioana.moldovan320@gmail.com). Switch account in the top-right menu to run jobs.</p>
              </div>
            </div>
          )}
          {stepError && (
            <div className="pipeline-inline-alert error" role="alert">
              <div>
                <strong>Pipeline action could not run</strong>
                <p>{stepError}</p>
              </div>
              <button type="button" className="icon-btn" aria-label="Dismiss error" onClick={() => setStepError(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {/* Active Step Screen */}
          <div className="pipeline-step-body">
            {activeStep === "extract" && (() => {
              const selectedExtractors = [
                ...(extractPose ? ["dwpose"] : []),
                ...(extractDepth ? [extractDepthModel] : []),
                ...(extractMask ? [extractSegModel] : []),
              ];
              const latestExtractJob = (matcher: (m: string) => boolean) =>
                activeRun?.jobs.find((j) => j.step === "extract" && matcher(j.model));
              const poseJob = latestExtractJob((m) => m === "dwpose");
              const depthJob = latestExtractJob((m) => m.startsWith("depth-anything"));
              const maskJob = latestExtractJob((m) => m.startsWith("sam"));
              const hasSource = selectedFileIds.length > 0 || (activeRun?.sourceFileIds.length ?? 0) > 0;

              return (
                <div className="step-panel">
                  <div className="step-title-block">
                    <Scissors size={18} />
                    <div>
                      <h3>Step 1 · Extraction (Optional)</h3>
                      <p>Select any combination of Pose, Depth, and Mask containers to extract control videos on InfoelAI, or create each one individually.</p>
                    </div>
                  </div>

                  <div className="extractor-cards-grid">
                    {/* Pose Container */}
                    <div className={`extractor-option-card ${extractPose ? "selected" : ""}`}>
                      <label className="extractor-card-header">
                        <input
                          type="checkbox"
                          checked={extractPose}
                          onChange={(e) => setExtractPose(e.target.checked)}
                        />
                        <div className="extractor-card-title">
                          <strong>Pose Skeleton <span className="sota-tag">SOTA</span></strong>
                          <small>DWPose WholeBody · body, hands & facial keypoints</small>
                        </div>
                        {(activeRun?.artifacts.poseFileId || poseJob) && (
                          <span className={`extractor-status-pill status-${activeRun?.artifacts.poseFileId ? "ready" : poseJob?.status}`}>
                            {activeRun?.artifacts.poseFileId ? "Ready" : poseJob?.status === "waiting_gpu" ? "Waiting GPU" : poseJob?.status}
                          </span>
                        )}
                      </label>
                      <div className="extractor-card-body">
                        <div className="extractor-model-static">Model: DWPose WholeBody (`dwpose`)</div>
                      </div>
                      <div className="extractor-card-footer">
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          disabled={!canEdit || submittingStep || !hasSource}
                          onClick={() => void handleRunStep("extract", "dwpose")}
                        >
                          <Scissors size={12} /> {activeRun?.artifacts.poseFileId ? "Re-create Pose" : "Create Pose"}
                        </button>
                      </div>
                    </div>

                    {/* Depth Container */}
                    <div className={`extractor-option-card ${extractDepth ? "selected" : ""}`}>
                      <label className="extractor-card-header">
                        <input
                          type="checkbox"
                          checked={extractDepth}
                          onChange={(e) => setExtractDepth(e.target.checked)}
                        />
                        <div className="extractor-card-title">
                          <strong>Depth Map <span className="sota-tag">SOTA</span></strong>
                          <small>Temporal grayscale depth sequence for scene geometry</small>
                        </div>
                        {(activeRun?.artifacts.depthFileId || depthJob) && (
                          <span className={`extractor-status-pill status-${activeRun?.artifacts.depthFileId ? "ready" : depthJob?.status}`}>
                            {activeRun?.artifacts.depthFileId ? "Ready" : depthJob?.status === "waiting_gpu" ? "Waiting GPU" : depthJob?.status}
                          </span>
                        )}
                      </label>
                      <div className="extractor-card-body">
                        <label className="form-label" htmlFor="extract-depth-model">Depth Estimator</label>
                        <select
                          id="extract-depth-model"
                          className="form-select"
                          value={extractDepthModel}
                          onChange={(e) => {
                            setExtractDepthModel(e.target.value as "depth-anything-3" | "depth-anything-v2");
                            setExtractDepth(true);
                          }}
                        >
                          <option value="depth-anything-3">Depth Anything 3 (DA3) — 2026 SOTA</option>
                          <option value="depth-anything-v2">Video Depth Anything (V2)</option>
                        </select>
                      </div>
                      <div className="extractor-card-footer">
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          disabled={!canEdit || submittingStep || !hasSource}
                          onClick={() => void handleRunStep("extract", extractDepthModel)}
                        >
                          <Scissors size={12} /> {activeRun?.artifacts.depthFileId ? "Re-create Depth" : "Create Depth"}
                        </button>
                      </div>
                    </div>

                    {/* Segmentation Mask Container */}
                    <div className={`extractor-option-card ${extractMask ? "selected" : ""}`}>
                      <label className="extractor-card-header">
                        <input
                          type="checkbox"
                          checked={extractMask}
                          onChange={(e) => setExtractMask(e.target.checked)}
                        />
                        <div className="extractor-card-title">
                          <strong>Segmentation Mask <span className="sota-tag">SOTA</span></strong>
                          <small>Foreground subject silhouette matte for replacement</small>
                        </div>
                        {(activeRun?.artifacts.maskFileId || maskJob) && (
                          <span className={`extractor-status-pill status-${activeRun?.artifacts.maskFileId ? "ready" : maskJob?.status}`}>
                            {activeRun?.artifacts.maskFileId ? "Ready" : maskJob?.status === "waiting_gpu" ? "Waiting GPU" : maskJob?.status}
                          </span>
                        )}
                      </label>
                      <div className="extractor-card-body">
                        <label className="form-label" htmlFor="extract-seg-model">Segmentation Model</label>
                        <select
                          id="extract-seg-model"
                          className="form-select"
                          value={extractSegModel}
                          onChange={(e) => {
                            setExtractSegModel(e.target.value as "sam3" | "sam2.1");
                            setExtractMask(true);
                          }}
                        >
                          <option value="sam3">SAM 3 (Text-Prompted Tracking) — SOTA</option>
                          <option value="sam2.1">SAM 2.1 Hiera</option>
                        </select>
                        <label className="form-label" htmlFor="extract-target-label" style={{ marginTop: 8 }}>
                          Target Subject Label
                        </label>
                        <input
                          id="extract-target-label"
                          className="form-input"
                          value={extractTargetLabel}
                          onChange={(e) => {
                            setExtractTargetLabel(e.target.value);
                            setExtractMask(true);
                          }}
                          placeholder="e.g., person, speaker, product bottle"
                        />
                      </div>
                      <div className="extractor-card-footer">
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          disabled={!canEdit || submittingStep || !hasSource}
                          onClick={() => void handleRunStep("extract", extractSegModel)}
                        >
                          <Scissors size={12} /> {activeRun?.artifacts.maskFileId ? "Re-create Mask" : "Create Mask"}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="step-actions-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handleSkipStep("extract")}
                    >
                      <SkipForward size={14} /> Skip Extraction →
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!canEdit || submittingStep || !hasSource || selectedExtractors.length === 0}
                      onClick={() => void handleRunStep("extract")}
                    >
                      <Scissors size={14} /> Run Selected Extractions ({selectedExtractors.length})
                    </button>
                  </div>
                </div>
              );
            })()}

            {activeStep === "asset_prep" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Sparkles size={18} />
                  <div>
                    <h3>Step 2 · Asset Prep: Target Avatar & Background (Optional)</h3>
                    <p>Generate or restyle target avatars and studio backgrounds on infoelai using FLUX.2.</p>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">FLUX.2 Model (infoelai scheduler)</label>
                  <select className="form-select" value={fluxModel} onChange={(e) => setFluxModel(e.target.value as any)}>
                    {stepModels("asset_prep").map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} {m.sota ? "· SOTA" : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="role-switch">
                  <button
                    type="button"
                    className={`toggle-chip ${assetRole === "avatar" ? "active" : ""}`}
                    onClick={() => setAssetRole("avatar")}
                  >
                    Target Avatar
                  </button>
                  <button
                    type="button"
                    className={`toggle-chip ${assetRole === "background" ? "active" : ""}`}
                    onClick={() => setAssetRole("background")}
                  >
                    Target Background
                  </button>
                </div>

                <div className="form-group">
                  <label className="form-label">
                    {assetRole === "avatar" ? "Target Avatar Prompt" : "Target Background Prompt"}
                  </label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    value={assetRole === "avatar" ? avatarPrompt : bgPrompt}
                    onChange={(e) =>
                      assetRole === "avatar" ? setAvatarPrompt(e.target.value) : setBgPrompt(e.target.value)
                    }
                  />
                </div>

                <div className="step-actions-row">
                  <button type="button" className="btn-secondary" onClick={() => setActiveStep("extract")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void handleSkipStep("asset_prep")}>
                    <SkipForward size={14} /> Skip Asset Prep →
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!canEdit || submittingStep}
                    onClick={() => void handleRunStep("asset_prep")}
                  >
                    <Wand2 size={14} /> Generate {assetRole === "avatar" ? "Avatar" : "Background"} (FLUX.2)
                  </button>
                </div>
              </div>
            )}

            {activeStep === "narration" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Mic size={18} />
                  <div>
                    <h3>Step 3 · Narration Script</h3>
                    <p>Draft spoken dialogue with Tenet Qwen4 and edit it before saving. The saved script feeds Lip Sync and a MiniMax H3 render.</p>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="narration-brief">Narration brief</label>
                  <textarea id="narration-brief" className="form-textarea" rows={3} maxLength={2000}
                    placeholder="Describe the speaker, message, and tone. Leave blank to use the video prompt."
                    value={narrationBrief} onChange={(event) => setNarrationBrief(event.target.value)} />
                </div>
                <div className="form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="narration-language">Speech language</label>
                    <select id="narration-language" className="form-select" value={ttsLanguage}
                      onChange={(event) => setTtsLanguage(event.target.value === "ro" ? "ro" : "en")}>
                      <option value="en">English</option>
                      <option value="ro">Romanian</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Target duration</label>
                    <span>{durationSeconds} seconds from Video Generator</span>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="narration-script">Dialogue script</label>
                  <textarea id="narration-script" className="form-textarea" rows={5} maxLength={2000}
                    disabled={submittingStep} value={ttsText} onChange={(event) => setTtsText(event.target.value)} />
                </div>
                <div className="step-actions-row">
                  <button type="button" className="btn-secondary" disabled={submittingStep}
                    onClick={() => void handleSkipStep("narration")}>Skip to Video Generator</button>
                  <button type="button" className="btn-secondary"
                    disabled={!canEdit || submittingStep || !quotaAllowed || !(narrationBrief.trim() || videoPrompt.trim())}
                    onClick={() => void handleNarration(true)}>Draft with Qwen4</button>
                  <button type="button" className="btn-primary" disabled={!canEdit || submittingStep || !ttsText.trim()}
                    onClick={() => void handleNarration(false)}>Save script and continue</button>
                </div>
              </div>
            )}

            {activeStep === "video_gen" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Play size={18} />
                  <div>
                    <h3>Step 4 · Video Replacement</h3>
                    <p>Toggle between local InfoelAI (Wan 2.2) or your Google Flow / Veo API credits for higher-fidelity replacement shots.</p>
                  </div>
                </div>

                {narrationForRender && (
                  <div className="selection-summary-bar">
                    <span>{supportsDialogue ? "Saved narration will be sent with this render." : "Choose MiniMax H3 or Veo 3.1 to render the saved dialogue."}</span>
                    <button type="button" className="action-btn-sm" onClick={() => setActiveStep("narration")}>Edit narration</button>
                  </div>
                )}
                <div className="video-provider-toggle" role="group" aria-label="Video replacement provider">
                  <button
                    type="button"
                    className={`provider-toggle-btn ${videoProvider === "infoelai" ? "active" : ""}`}
                    onClick={() => {
                      setVideoProvider("infoelai");
                      if (wanModel === "wan2.2-animate-14b" && durationSeconds > 5) setDurationSeconds(5);
                    }}
                  >
                    <Cpu size={14} />
                    <div>
                      <strong>Local InfoelAI (Wan 2.2)</strong>
                      <small>On-premise GPU cluster</small>
                    </div>
                  </button>
                  <button
                    type="button"
                    className={`provider-toggle-btn google-flow ${videoProvider === "google_flow" ? "active" : ""}`}
                    onClick={() => {
                      setVideoProvider("google_flow");
                      if (![4, 6, 8].includes(durationSeconds)) setDurationSeconds(8);
                    }}
                  >
                    <Sparkles size={14} />
                    <div>
                      <strong>Google Flow / Veo API</strong>
                      <small>Use free Gemini / Veo credits</small>
                    </div>
                  </button>
                </div>

                {videoProvider === "google_flow" && (
                  <div className="google-flow-key-card">
                    <div className="google-flow-key-header">
                      <div>
                        <strong>Google AI Studio / Gemini API Key</strong>
                        <small>
                          {googleFlowConfig.configured
                            ? `Active key (${googleFlowConfig.maskedKey} · ${googleFlowConfig.source === "env" ? "server env" : "saved"})`
                            : "Paste your free-credit Gemini / Google AI Studio API key to call Veo 3.1 / Veo 2."}
                        </small>
                      </div>
                      {googleFlowConfig.configured && !editingGoogleKey && canEdit && (
                        <button type="button" className="btn-secondary" onClick={() => setEditingGoogleKey(true)}>
                          Update Key
                        </button>
                      )}
                    </div>
                    {(!googleFlowConfig.configured || editingGoogleKey) && canEdit && (
                      <div className="google-flow-key-form">
                        <input
                          type="password"
                          className="form-input"
                          placeholder="AIzaSy..."
                          aria-label="Google Flow Gemini API Key"
                          value={googleApiKeyInput}
                          onChange={(e) => setGoogleApiKeyInput(e.target.value)}
                        />
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={savingGoogleKey || !googleApiKeyInput.trim()}
                          onClick={() => void handleSaveGoogleKey()}
                        >
                          {savingGoogleKey ? "Saving..." : "Save Key"}
                        </button>
                        {editingGoogleKey && (
                          <button type="button" className="btn-secondary" onClick={() => { setEditingGoogleKey(false); setGoogleApiKeyInput(""); }}>
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="carried-inputs-chips">
                  <span className={activeRun?.artifacts.poseFileId ? "ready" : ""}>
                    Pose: {activeRun?.artifacts.poseFileId ? "Attached" : "None"}
                  </span>
                  <span className={activeRun?.artifacts.depthFileId ? "ready" : ""}>
                    Depth: {activeRun?.artifacts.depthFileId ? "Attached" : "None"}
                  </span>
                  <span className={activeRun?.artifacts.maskFileId ? "ready" : ""}>
                    Mask: {activeRun?.artifacts.maskFileId ? "Attached" : "None"}
                  </span>
                  <span className={activeRun?.artifacts.avatarFileId ? "ready" : ""}>
                    Avatar: {activeRun?.artifacts.avatarFileId ? "Attached" : "None"}
                  </span>
                  <span className={activeRun?.artifacts.backgroundFileId ? "ready" : ""}>
                    BG: {activeRun?.artifacts.backgroundFileId ? "Attached" : "None"}
                  </span>
                </div>

                <div className="form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="replacement-model">
                      {videoProvider === "google_flow" ? "Google Flow (Veo) model" : "InfoelAI Video model"}
                    </label>
                    {videoProvider === "google_flow" ? (
                      <select
                        id="replacement-model"
                        className="form-select"
                        value={veoModel}
                        onChange={(e) => setVeoModel(e.target.value)}
                      >
                        {stepModels("video_gen", "google_flow").map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <select
                        id="replacement-model"
                        className="form-select"
                        value={wanModel}
                        onChange={(e) => {
                          setWanModel(e.target.value);
                          if (e.target.value === "wan2.2-animate-14b" && durationSeconds > 5) setDurationSeconds(5);
                        }}
                      >
                        {stepModels("video_gen", "infoelai").map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}{scheduler?.connected && !scheduler.models.includes(m.id) ? " · Unavailable on worker" : ""}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="form-label">Duration</label>
                    {videoProvider === "google_flow" ? (
                      <select
                        className="form-select"
                        value={[4, 6, 8].includes(durationSeconds) ? durationSeconds : 8}
                        onChange={(e) => setDurationSeconds(Number(e.target.value))}
                      >
                        <option value={4}>4 seconds (fast clip)</option>
                        <option value={6}>6 seconds</option>
                        <option value={8}>8 seconds (required with reference images)</option>
                      </select>
                    ) : (
                      <select
                        className="form-select"
                        value={durationSeconds}
                        onChange={(e) => setDurationSeconds(Number(e.target.value))}
                      >
                        <option value={2}>2 seconds (fast)</option>
                        <option value={5}>5 seconds (standard)</option>
                        {wanModel !== "wan2.2-animate-14b" && <option value={10}>10 seconds</option>}
                        {wanModel !== "wan2.2-animate-14b" && <option value={30}>30 seconds (extended I2V)</option>}
                      </select>
                    )}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Scene & Motion Prompt</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    value={videoPrompt}
                    onChange={(e) => {
                      videoPromptDraftRun.current = activeRunId.current;
                      setVideoPrompt(e.target.value);
                    }}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Negative Prompt</label>
                  <input
                    className="form-input"
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                  />
                </div>

                <div className="step-actions-row">
                  <button type="button" className="btn-secondary" onClick={() => setActiveStep("narration")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void handleSkipStep("video_gen")}>
                    <SkipForward size={14} /> Skip to Lip Sync →
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!canEdit || !quotaAllowed || submittingStep || Boolean(narrationForRender && !supportsDialogue)}
                    onClick={() => void handleRunStep("video_gen")}
                  >
                    {videoProvider === "google_flow" ? (
                      <>
                        <Sparkles size={14} /> Generate with Google Flow (Veo)
                      </>
                    ) : (
                      <>
                        <Play size={14} />{" "}
                        {gpuQueue?.gpu.busy
                          ? `Add render to GPU Queue (#${(gpuQueue.gpu.totalPending || 1) + 1})`
                          : "Queue render on InfoelAI"}
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            {activeStep === "lipsync" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Mic size={18} />
                  <div>
                    <h3>Step 5 · Audio & Lip Sync (Optional)</h3>
                    <p>Synchronize dialogue using SOTA InfiniteTalk, Wan 2.2 S2V, MultiTalk, or LatentSync 1.6.</p>
                  </div>
                </div>

                <div className="form-row-2">
                  <div className="form-group">
                    <label className="form-label">Audio Lip Sync Engine</label>
                    <select
                      className="form-select"
                      value={lipSyncModel}
                      onChange={(e) => setLipSyncModel(e.target.value as any)}
                    >
                      {stepModels("lipsync").map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} {m.recommended ? "· SOTA" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Speech Language</label>
                    <select
                      className="form-select"
                      value={ttsLanguage}
                      onChange={(e) => setTtsLanguage(e.target.value as any)}
                    >
                      <option value="en">English</option>
                      <option value="ro">Romanian</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Dialogue Script (or select an audio file in the Drive library)</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    placeholder="Optional spoken narration to synthesize and lip-sync..."
                    value={ttsText}
                    onChange={(e) => setTtsText(e.target.value)}
                  />
                </div>

                <div className="step-actions-row">
                  <button type="button" className="btn-secondary" onClick={() => setActiveStep("video_gen")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void handleSkipStep("lipsync")}>
                    <SkipForward size={14} /> Skip Lip Sync →
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!canEdit || submittingStep}
                    onClick={() => void handleRunStep("lipsync")}
                  >
                    <Mic size={14} /> Run Lip Sync on InfoelAI
                  </button>
                </div>
              </div>
            )}

            {activeStep === "postprocess" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Wand2 size={18} />
                  <div>
                    <h3>Step 6 · Post Processing: Motion, Upscale & FFmpeg Mux</h3>
                    <p>Interpolate motion (GIMM-VFI / RIFE), restore & upscale resolution (SeedVR2 / Real-ESRGAN), and mux audio via FFmpeg.</p>
                  </div>
                </div>

                <div className="form-row-2">
                  <div className="form-group">
                    <label className="form-label">Motion Smoothing (VFI)</label>
                    <select className="form-select" value={vfiModel} onChange={(e) => setVfiModel(e.target.value as any)}>
                      <option value="gimm-vfi">GIMM-VFI — SOTA Implicit Motion Flow</option>
                      <option value="rife">RIFE v4.26 — Fast Optical Flow</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Target Frame Rate</label>
                    <select
                      className="form-select"
                      value={targetFps}
                      onChange={(e) => setTargetFps(Number(e.target.value))}
                    >
                      <option value={30}>30 fps</option>
                      <option value={48}>48 fps</option>
                      <option value={60}>60 fps (smooth)</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Super-Resolution Upscaler</label>
                    <select
                      className="form-select"
                      value={upscaleModel}
                      onChange={(e) => setUpscaleModel(e.target.value as any)}
                    >
                      <option value="seedvr2">SeedVR2 — SOTA 1-Step Diffusion Upscaler</option>
                      <option value="realesrgan">Real-ESRGAN x4 — Deterministic CNN</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Upscale Factor</label>
                    <select
                      className="form-select"
                      value={upscaleFactor}
                      onChange={(e) => setUpscaleFactor(Number(e.target.value) as 1 | 2 | 4)}
                    >
                      <option value={1}>1x (Master Encode Only)</option>
                      <option value={2}>2x (1080p HD)</option>
                      <option value={4}>4x (4K UHD)</option>
                    </select>
                  </div>
                </div>

                <label className="sota-checkbox-card">
                  <input type="checkbox" checked={runFFmpegMux} onChange={(e) => setRunFFmpegMux(e.target.checked)} />
                  <div>
                    <strong>FFmpeg Mastering & Audio Mux</strong>
                    <small>Encode H.264 + AAC 48kHz with +faststart and exact 16:9 / 9:16 delivery framing</small>
                  </div>
                </label>

                <div className="step-actions-row">
                  <button type="button" className="btn-secondary" onClick={() => setActiveStep("lipsync")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!canEdit || submittingStep}
                    onClick={() => void handleRunStep("postprocess")}
                  >
                    <ArrowRight size={14} /> Master Final Video on InfoelAI
                  </button>
                </div>
              </div>
            )}
            {activeStep === "sentiment" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <MessagesSquare size={18} />
                  <div>
                    <h3>Step 7 · Public Sentiment</h3>
                    <p>Tenet Qwen4 simulates 40 independent reactions to the video prompt, saved dialogue, and other prompts used in this run. It reviews the text inputs.</p>
                  </div>
                </div>
                <div className="form-group">
                  <label htmlFor="sentiment-video-prompt" className="form-label">Video prompt to include</label>
                  <textarea id="sentiment-video-prompt" className="form-textarea" rows={3} maxLength={4000}
                    placeholder="Optional. Add a video prompt that is missing from this run."
                    value={sentimentVideoPrompt} onChange={(event) => setSentimentVideoPrompt(event.target.value)} />
                </div>
                <div className="step-actions-row">
                  <button type="button" className="btn-primary" onClick={() => void handlePublicSentiment()}
                    disabled={!canEdit || !quotaAllowed || submittingStep || sentiment?.status === "running"}>
                    <MessagesSquare size={14} /> {sentiment?.status === "running" ? "Generating reviews" : sentiment?.reviews.length ? "Regenerate 40 reviews" : "Generate 40 reviews"}
                  </button>
                </div>
                {sentiment?.status === "failed" && <p role="alert">{sentiment.error}</p>}
                {sentiment && <p role="status">{sentiment.reviews.length} of 40 simulated reviews</p>}
                {sentiment?.prompts.length ? (
                  <details className="sentiment-inputs">
                    <summary>Text reviewed</summary>
                    {sentiment.prompts.map((prompt, index) => (
                      <div key={index}><strong>{prompt.label}</strong><p>{prompt.text}</p></div>
                    ))}
                  </details>
                ) : null}
                <ol className="sentiment-personas">
                  {(currentSentiment?.personas ?? []).map((persona) => {
                    const review = sentiment?.reviews.find((item) => item.id === persona.id);
                    return (
                      <li key={persona.id}>
                        <h4>{persona.name}</h4>
                        <p>{persona.description}</p>
                        {review ? <blockquote>{review.opinion}</blockquote>
                          : sentiment?.status === "running" && <small>Waiting for review</small>}
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>

          {activeRun && <PipelineOutputs run={activeRun} files={files} />}

          {/* Unified InfoelAI GPU Queue (Codex + Vision AI + Google Flow, live over SSE) */}
          <div className="pipeline-queue-log unified-gpu-queue" role="region" aria-label="Unified GPU Queue">
            <div className="unified-queue-header">
              <div>
                <h4>
                  Unified InfoelAI GPU Queue
                  {gpuQueue && gpuQueue.gpu.totalPending > 0 ? ` (${gpuQueue.gpu.totalPending} active/waiting)` : ""}
                </h4>
                <small>
                  {gpuQueue?.gpu.online
                    ? gpuQueue.gpu.busy
                      ? `RTX 5080 busy · ${gpuQueue.gpu.activeLabel || gpuQueue.gpu.activeModel || "Inference in progress"}`
                      : "RTX 5080 idle"
                    : "GPU status unavailable"}
                </small>
              </div>
              <span className={`sse-status-chip ${sseConnected ? "live" : "polling"}`}>
                {sseConnected ? "SSE Live" : "Syncing"}
              </span>
            </div>

            {queueRows.length > 0 ? (
              <div className="queue-job-list">
                {queueRows.map((item) => {
                  const visible = visibleJobs.get(item.id);
                  const files = visible?.job.outputs?.length ? visible.job.outputs
                    : visible?.job.fileId ? [{ fileId: visible.job.fileId, label: "Generated file" }] : [];
                  return (
                  <div key={`${item.source}:${item.id}`} className={`queue-job-row status-${item.status} source-${item.source}`}>
                    <div className="queue-job-main">
                      <div className="queue-job-badges">
                        <span className="queue-pos-badge">
                          {item.position === 0 ? "GPU" : item.position > 0 ? `#${item.position}` : "Done"}
                        </span>
                        <span className={`queue-source-badge source-${item.source}`}>
                          {item.source === "codex"
                            ? "Codex"
                            : item.source === "google_flow"
                              ? "Google Flow"
                              : item.source === "vision-ai"
                                ? "Vision AI"
                                : "Media"}
                        </span>
                        <strong>{item.model}</strong>
                      </div>
                      <small>{item.step ? `${STEP_ORDER.find((stage) => stage.id === item.step)?.title ?? item.step} · ` : ""}{item.label}</small>
                      {files.length > 0 && (
                        <ul className="queue-output-files" aria-label="Task output files">
                          {files.map(({ fileId, label }) => {
                            const url = visible?.run.importedMedia?.[fileId]
                              ? `/api/v1/pipeline/runs/${encodeURIComponent(visible.run.id)}/media/${encodeURIComponent(fileId)}`
                              : `/api/v1/drive/files/${encodeURIComponent(fileId)}/stream?variant=original`;
                            return <li key={fileId}><a href={url} target="_blank" rel="noopener noreferrer">{label}</a></li>;
                          })}
                        </ul>
                      )}
                      {item.waitingReason && item.status === "waiting_gpu" && (
                        <small className="queue-waiting-reason">{item.waitingReason}</small>
                      )}
                      {item.error && item.status === "failed" && (
                        <small className="queue-error-reason">{item.error}</small>
                      )}
                    </div>
                    <div className="queue-job-actions">
                      <span className={`job-pill ${item.status}`}>
                        {item.status === "waiting_gpu" ? "Waiting GPU" : item.status}
                      </span>
                      {item.cancellable && canEdit && (
                        <button
                          type="button"
                          className="action-btn-sm danger"
                          onClick={() => void handleCancelQueuedJob(item.id)}
                          title="Remove from GPU queue"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            ) : (
              <p className="queue-empty-note">No jobs currently running or waiting on InfoelAI GPU.</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
