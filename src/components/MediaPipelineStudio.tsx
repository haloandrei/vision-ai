import { useEffect, useMemo, useRef, useState } from "react";
import { PipelineOutputs } from "./PipelineOutputs.tsx";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cpu,
  FolderOpen,
  FolderPlus,
  Layers,
  Mic,
  Play,
  RefreshCw,
  Scissors,
  SkipForward,
  Sparkles,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { api } from "../api.ts";
import type {
  DriveFolder,
  DriveMediaFile,
  InfoelSchedulerStatus,
  PipelineModelSpec,
  PipelineRun,
  PipelineStepId,
} from "../types.ts";
import { VideoPreviewCard } from "./VideoPreviewCard.tsx";

const STEP_ORDER: { id: PipelineStepId; number: string; title: string; subtitle: string; optional: boolean }[] = [
  { id: "extract", number: "01", title: "Extraction", subtitle: "Pose, Depth & Segmentation", optional: true },
  { id: "asset_prep", number: "02", title: "Asset Prep", subtitle: "Target Avatar & Background (FLUX)", optional: true },
  { id: "video_gen", number: "03", title: "Video Generator", subtitle: "Character replacement and generation", optional: true },
  { id: "lipsync", number: "04", title: "Audio & Lip Sync", subtitle: "InfiniteTalk, Wan S2V & MultiTalk", optional: true },
  { id: "postprocess", number: "05", title: "Post Processing", subtitle: "Motion Smooth, Upscale & FFmpeg Mux", optional: true },
];

interface MediaPipelineStudioProps {
  canEdit: boolean;
  initialCampaignId?: string;
  initialProjectId?: string;
  initialProjectTitle?: string;
  initialFolderName?: string;
  returnUrl?: string;
  onToast: (message: string) => void;
  onInspectVideo?: (video: { title: string; url: string }) => void;
}

export function MediaPipelineStudio({
  canEdit,
  initialCampaignId,
  initialProjectId,
  initialProjectTitle,
  initialFolderName = "Vision AI Studio",
  returnUrl,
  onToast,
  onInspectVideo,
}: MediaPipelineStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState<string>("");
  const [newFolderName, setNewFolderName] = useState("");
  const [showNewFolderInput, setShowNewFolderInput] = useState(false);

  const [files, setFiles] = useState<DriveMediaFile[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [kindFilter, setKindFilter] = useState<"all" | "video" | "image" | "audio">("all");
  const [orientationFilter, setOrientationFilter] = useState<"all" | "landscape" | "portrait">("all");

  const [models, setModels] = useState<PipelineModelSpec[]>([]);
  const [scheduler, setScheduler] = useState<InfoelSchedulerStatus | null>(null);
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [activeRun, setActiveRun] = useState<PipelineRun | null>(null);
  const [activeStep, setActiveStep] = useState<PipelineStepId>("extract");

  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [submittingStep, setSubmittingStep] = useState(false);

  // Step 1 Extraction inputs
  const [extractPose, setExtractPose] = useState(true);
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

  const [wanModel, setWanModel] = useState("wan2.2-animate-14b");
  const [videoPrompt, setVideoPrompt] = useState(
    "Confident studio presenter demonstrating the product with smooth natural camera movement"
  );
  const [negativePrompt, setNegativePrompt] = useState("blurry, flicker, distorted hands, watermark");
  const [durationSeconds, setDurationSeconds] = useState<number>(5);

  // Step 4 Audio Lip Sync inputs
  const [lipSyncModel, setLipSyncModel] = useState<"infinitetalk" | "wan2.2-s2v" | "multitalk" | "latentsync-1.6">(
    "infinitetalk"
  );
  const [ttsText, setTtsText] = useState("");
  const [ttsLanguage, setTtsLanguage] = useState<"en" | "ro">("en");

  // Step 5 Post Processing inputs
  const [vfiModel, setVfiModel] = useState<"gimm-vfi" | "rife">("gimm-vfi");
  const [upscaleModel, setUpscaleModel] = useState<"seedvr2" | "realesrgan">("seedvr2");
  const [targetFps, setTargetFps] = useState<number>(60);
  const [upscaleFactor, setUpscaleFactor] = useState<1 | 2 | 4>(2);
  const [runFFmpegMux, setRunFFmpegMux] = useState(true);

  const loadStudio = async () => {
    setLoadingLibrary(true);
    try {
      const runsRes = await api.getPipelineRuns(initialCampaignId, initialProjectId);
      setRuns(runsRes.runs);
      if (!activeRun && runsRes.runs.length > 0) setActiveRun(runsRes.runs[0]);
      const [folderRes, modelsRes] = await Promise.all([api.getDriveFolders(initialFolderName), api.getPipelineModels()]);
      setFolders(folderRes.folders);
      const targetFolderId = activeFolderId || folderRes.designatedFolder?.id || folderRes.folders[0]?.id || "";
      setActiveFolderId(targetFolderId);
      setModels(modelsRes.models);
      setScheduler(modelsRes.scheduler);

      if (targetFolderId) {
        const filesRes = await api.getDriveFiles(targetFolderId);
        setFiles(filesRes.files);
      }

      if (!activeRun && runsRes.runs.length === 0 && canEdit) {
        const created = await api.createPipelineRun({
          title: initialProjectTitle ?? (initialCampaignId ? `Campaign ${initialCampaignId} Media` : "Studio Pipeline"),
          campaignId: initialCampaignId,
          projectId: initialProjectId,
          folderId: targetFolderId,
          folderName: initialFolderName,
          orientation: "portrait",
        });
        setRuns([created.run]);
        setActiveRun(created.run);
      }
    } catch (error: any) {
      onToast(error.message || "Could not load OAIFLow Drive & Pipeline Studio.");
    } finally {
      setLoadingLibrary(false);
    }
  };

  useEffect(() => {
    void loadStudio();
  }, [initialCampaignId, initialProjectId]);

  const refreshFiles = async (folderId: string) => {
    if (!folderId) return;
    setLoadingLibrary(true);
    try {
      const res = await api.getDriveFiles(folderId);
      setFiles(res.files);
    } catch (error: any) {
      onToast(error.message || "Could not list folder files.");
    } finally {
      setLoadingLibrary(false);
    }
  };

  // Poll active InfoelAI scheduler jobs automatically
  useEffect(() => {
    if (!activeRun) return;
    const pendingJobs = activeRun.jobs.filter((j) => j.provider !== "external" && (j.status === "queued" || j.status === "running"));
    if (pendingJobs.length === 0) return;

    const timer = window.setInterval(async () => {
      try {
        for (const job of pendingJobs) {
          const res = await api.pollPipelineJob(activeRun.id, job.id);
          setActiveRun(res.run);
          setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
          if (res.job.status === "ready") {
            onToast(`InfoelAI completed ${res.job.model}`);
            if (activeFolderId) void refreshFiles(activeFolderId);
          } else if (res.job.status === "failed") {
            onToast(`InfoelAI job failed: ${res.job.error || "worker error"}`);
          }
        }
      } catch {
        // retry on next tick
      }
    }, 4000);

    return () => window.clearInterval(timer);
  }, [activeRun?.id, activeRun?.jobs.map((j) => `${j.id}:${j.status}`).join(","), activeFolderId]);

  const filteredFiles = useMemo(() => {
    return files.filter((f) => {
      if (kindFilter !== "all" && f.kind !== kindFilter) return false;
      if (orientationFilter !== "all" && f.orientation !== orientationFilter) return false;
      return true;
    });
  }, [files, kindFilter, orientationFilter]);

  const toggleFileSelection = async (file: DriveMediaFile) => {
    const next = selectedFileIds.includes(file.id)
      ? selectedFileIds.filter((id) => id !== file.id)
      : [...selectedFileIds, file.id];
    setSelectedFileIds(next);
    if (activeRun && canEdit) {
      try {
        const res = await api.updatePipelineRun(activeRun.id, { sourceFileIds: next });
        setActiveRun(res.run);
      } catch {
        // keep local selection even if offline
      }
    }
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || !fileList.length || !canEdit) return;
    setUploading(true);
    try {
      const uploaded: DriveMediaFile[] = [];
      for (const item of Array.from(fileList)) {
        const res = await api.uploadDriveFile(item, activeFolderId || undefined);
        uploaded.push(res.file);
      }
      setFiles((prev) => [...uploaded, ...prev]);
      setSelectedFileIds((prev) => [...uploaded.map((u) => u.id), ...prev]);
      onToast(`Uploaded ${uploaded.length} asset(s) to OAIFLow Drive`);
    } catch (error: any) {
      onToast(error.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !canEdit) return;
    try {
      const res = await api.createDriveFolder(newFolderName.trim());
      setFolders((prev) => (prev.some((f) => f.id === res.folder.id) ? prev : [...prev, res.folder]));
      setActiveFolderId(res.folder.id);
      setNewFolderName("");
      setShowNewFolderInput(false);
      await refreshFiles(res.folder.id);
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
    setActiveRun(created.run);
    setRuns((prev) => [created.run, ...prev]);
    return created.run;
  };

  const handleSkipStep = async (step: PipelineStepId) => {
    const run = await ensureRun();
    const res = await api.updatePipelineRun(run.id, { stepStates: { [step]: "skipped" } });
    setActiveRun(res.run);
    const idx = STEP_ORDER.findIndex((s) => s.id === step);
    if (idx >= 0 && idx < STEP_ORDER.length - 1) {
      setActiveStep(STEP_ORDER[idx + 1].id);
    }
  };

  const handleRunStep = async (step: PipelineStepId, overrideModel?: string) => {
    if (!canEdit) return;
    setSubmittingStep(true);
    try {
      const run = await ensureRun();
      const aspectRatio = run.orientation === "portrait" ? "9:16" : "16:9";
      let model = overrideModel || "";
      let payload: Parameters<typeof api.executePipelineStep>[1] = {
        step,
        model: "",
        aspectRatio,
      };

      if (step === "extract") {
        const extractors = [
          ...(extractPose ? ["dwpose"] : []),
          extractDepthModel,
          extractSegModel,
        ];
        model = overrideModel || extractors[0] || "sam3";
        payload = {
          step,
          model,
          aspectRatio,
          sourceFileId: selectedFileIds[0],
          extractors,
          targetLabel: extractTargetLabel,
        };
      } else if (step === "asset_prep") {
        model = overrideModel || fluxModel;
        payload = {
          step,
          model,
          aspectRatio,
          assetRole,
          prompt: assetRole === "avatar" ? avatarPrompt : bgPrompt,
          referenceFileIds: selectedFileIds.slice(0, 4),
        };
      } else if (step === "video_gen") {
        model = overrideModel || wanModel;
        payload = {
          step,
          model,
          aspectRatio,
          sourceFileId: selectedFileIds.find((id) => files.find((file) => file.id === id)?.kind === "video") ?? run.sourceFileIds[0],
          prompt: videoPrompt,
          negativePrompt,
          durationSeconds,
          startImageFileId: run.artifacts.avatarFileId || selectedFileIds.find((id) => files.find((f) => f.id === id)?.kind === "image"),
          poseFileId: run.artifacts.poseFileId,
          depthFileId: run.artifacts.depthFileId,
          maskFileId: run.artifacts.maskFileId,
          referenceFileIds: [run.artifacts.avatarFileId, run.artifacts.backgroundFileId].filter((v): v is string => Boolean(v)),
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
          sourceFileId: sourceVideo,
          audioFileId: run.artifacts.audioFileId,
          fps: targetFps,
          upscaleFactor,
          extractors: [vfiModel, upscaleModel],
        };
      }

      const res = await api.executePipelineStep(run.id, payload);
      setActiveRun(res.run);
      setRuns((prev) => prev.map((r) => (r.id === res.run.id ? res.run : r)));
      if (res.file) {
        setFiles((prev) => [res.file!, ...prev.filter((f) => f.id !== res.file!.id)]);
      }
      onToast(`Queued ${model} on infoelai scheduler (${res.job.status})`);
    } catch (error: any) {
      onToast(error.message || "Failed to queue pipeline job on infoelai");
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

  const stepModels = (step: PipelineStepId) => models.filter((m) => m.step === step);

  return (
    <div className="pipeline-studio">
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
                void refreshFiles(e.target.value);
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
          <div className={`scheduler-pill ${scheduler?.connected ? "online" : "offline"}`}>
            <Cpu size={14} />
            <span>
              infoelai scheduler:{" "}
              <strong>{scheduler?.connected ? `${scheduler.models.length} models ready` : "OAIFLow auth needed"}</strong>
            </span>
          </div>

          {returnUrl && (
            <a href={returnUrl} className="btn-secondary">
              <ArrowLeft size={14} />
              <span>Back to MonetiseFlow</span>
            </a>
          )}

          {canEdit && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,video/*,audio/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  void handleUploadFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={15} />
                <span>{uploading ? "Uploading..." : "Upload to OAIFLow Drive"}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Split: Preview-Rich Drive Library (Left) + 5-Step Optional Pipeline (Right) */}
      <div className="pipeline-workspace-grid">
        <section className="drive-library-pane">
          <div className="library-toolbar">
            <div>
              <h2>OAIFLow Drive Media Library</h2>
              <p>Hover videos to preview on desktop, hold on mobile. Click to select one or multiple inputs.</p>
            </div>
            <div className="library-filters">
              <select
                aria-label="Filter media kind"
                className="filter-select"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as any)}
              >
                <option value="all">All Media ({files.length})</option>
                <option value="video">Videos</option>
                <option value="image">Images</option>
                <option value="audio">Audio</option>
              </select>
              <select
                aria-label="Filter orientation"
                className="filter-select"
                value={orientationFilter}
                onChange={(e) => setOrientationFilter(e.target.value as any)}
              >
                <option value="all">All Orientations</option>
                <option value="landscape">Landscape (16:9)</option>
                <option value="portrait">Portrait (9:16)</option>
              </select>
              <button
                type="button"
                className="icon-btn"
                onClick={() => activeFolderId && void refreshFiles(activeFolderId)}
                title="Refresh OAIFLow Drive folder"
              >
                <RefreshCw size={15} className={loadingLibrary ? "spin" : ""} />
              </button>
            </div>
          </div>

          {selectedFileIds.length > 0 && (
            <div className="selection-summary-bar">
              <span>
                <strong>{selectedFileIds.length}</strong> asset{selectedFileIds.length > 1 ? "s" : ""} selected for pipeline
              </span>
              <button
                type="button"
                className="action-btn-sm"
                onClick={() => setSelectedFileIds([])}
              >
                <X size={12} /> Clear selection
              </button>
            </div>
          )}

          {filteredFiles.length === 0 ? (
            <div className="library-empty-state">
              <Layers size={32} />
              <h3>No media in this OAIFLow Drive folder yet</h3>
              <p>Upload reference videos, portraits, or audio, or generate assets directly in Step 2 and Step 3.</p>
            </div>
          ) : (
            <div className="drive-media-masonry">
              {filteredFiles.map((file) => (
                <VideoPreviewCard
                  key={file.id}
                  file={file}
                  selectedIndex={selectedFileIds.indexOf(file.id)}
                  onToggleSelect={(f) => void toggleFileSelection(f)}
                  roleBadge={roleForFile(file.id)}
                  onInspect={(f) => {
                    if (f.kind === "video" && onInspectVideo) {
                      onInspectVideo({ title: f.filename, url: f.streamUrl });
                    } else {
                      window.open(f.streamUrl, "_blank", "noopener,noreferrer");
                    }
                  }}
                />
              ))}
            </div>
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
                  if (found) setActiveRun(found);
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

          {/* 5-Step Optional Navigation */}
          <div className="pipeline-stepper-nav">
            {STEP_ORDER.map((step) => {
              const status = activeRun?.steps[step.id] ?? "pending";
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
                    <small>{status === "ready" ? "Ready" : status === "skipped" ? "Skipped" : status === "queued" || status === "running" ? "Queued on infoelai" : "Optional"}</small>
                  </span>
                  {status === "ready" && <CheckCircle2 size={14} className="step-done-icon" />}
                </button>
              );
            })}
          </div>

          {/* Active Step Screen */}
          <div className="pipeline-step-body">
            {activeStep === "extract" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Scissors size={18} />
                  <div>
                    <h3>Step 1 · Extraction (Optional)</h3>
                    <p>Extract pose skeletons, temporal depth maps, and object masks from selected Drive media to guide WAN + VACE.</p>
                  </div>
                </div>

                <div className="sota-choice-grid">
                  <label className="sota-checkbox-card">
                    <input type="checkbox" checked={extractPose} onChange={(e) => setExtractPose(e.target.checked)} />
                    <div>
                      <strong>DWPose WholeBody <span className="sota-tag">SOTA</span></strong>
                      <small>Body, hands & facial keypoints skeleton extraction</small>
                    </div>
                  </label>

                  <div className="form-group">
                    <label className="form-label">Depth Estimator</label>
                    <select
                      className="form-select"
                      value={extractDepthModel}
                      onChange={(e) => setExtractDepthModel(e.target.value as any)}
                    >
                      <option value="depth-anything-3">Depth Anything 3 (DA3) — 2026 SOTA</option>
                      <option value="depth-anything-v2">Video Depth Anything (V2)</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Segmentation & Masking</label>
                    <select
                      className="form-select"
                      value={extractSegModel}
                      onChange={(e) => setExtractSegModel(e.target.value as any)}
                    >
                      <option value="sam3">SAM 3 (Text-Prompted Tracking) — SOTA</option>
                      <option value="sam2.1">SAM 2.1 Hiera</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">Target Subject Label (for SAM 3 / Pose)</label>
                    <input
                      className="form-input"
                      value={extractTargetLabel}
                      onChange={(e) => setExtractTargetLabel(e.target.value)}
                      placeholder="e.g., person, speaker, product bottle"
                    />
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
                    disabled={!canEdit || submittingStep || selectedFileIds.length === 0}
                    onClick={() => void handleRunStep("extract")}
                  >
                    <Scissors size={14} /> Run Extraction on InfoelAI
                  </button>
                </div>
              </div>
            )}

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

            {activeStep === "video_gen" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Play size={18} />
                  <div>
                    <h3>Step 3 · Video Replacement</h3>
                    <p>Use the source video, extracted controls, and avatar reference to generate the replacement shot.</p>
                  </div>
                </div>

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
                    <label className="form-label" htmlFor="replacement-model">Video model</label>
                    <select id="replacement-model" className="form-select" value={wanModel} onChange={(e) => setWanModel(e.target.value)}>
                      {stepModels("video_gen").map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}{scheduler?.connected && !scheduler.models.includes(m.id) ? " · Unavailable on worker" : ""}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Duration</label>
                    <select
                      className="form-select"
                      value={durationSeconds}
                      onChange={(e) => setDurationSeconds(Number(e.target.value))}
                    >
                      <option value={2}>2 seconds (fast)</option>
                      <option value={5}>5 seconds (standard)</option>
                      <option value={10}>10 seconds</option>
                      <option value={30}>30 seconds (extended I2V)</option>
                    </select>
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Scene & Motion Prompt</label>
                  <textarea
                    className="form-textarea"
                    rows={3}
                    value={videoPrompt}
                    onChange={(e) => setVideoPrompt(e.target.value)}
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
                  <button type="button" className="btn-secondary" onClick={() => setActiveStep("asset_prep")}>
                    <ArrowLeft size={14} /> Back
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void handleSkipStep("video_gen")}>
                    <SkipForward size={14} /> Skip to Lip Sync →
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={!canEdit || submittingStep}
                    onClick={() => void handleRunStep("video_gen")}
                  >
                    <Play size={14} /> Queue WAN Render on InfoelAI
                  </button>
                </div>
              </div>
            )}

            {activeStep === "lipsync" && (
              <div className="step-panel">
                <div className="step-title-block">
                  <Mic size={18} />
                  <div>
                    <h3>Step 4 · Audio & Lip Sync (Optional)</h3>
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
                    <h3>Step 5 · Post Processing: Motion, Upscale & FFmpeg Mux</h3>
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
          </div>

          {activeRun && <PipelineOutputs run={activeRun} files={files} />}
          {/* InfoelAI Scheduler Queue Log */}
          {activeRun && activeRun.jobs.length > 0 && (
            <div className="pipeline-queue-log">
              <h4>InfoelAI Scheduler Queue ({activeRun.jobs.length})</h4>
              <div className="queue-job-list">
                {activeRun.jobs.slice(0, 6).map((job) => (
                  <div key={job.id} className={`queue-job-row status-${job.status}`}>
                    <div>
                      <strong>{job.model}</strong>
                      <small>{job.step.replace("_", " ")}</small>
                    </div>
                    <span className={`job-pill ${job.status}`}>{job.status}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
