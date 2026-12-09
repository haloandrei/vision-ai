import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { DriveMediaFile, MediaProject, PipelineRun, PipelineStepId } from "../types.ts";

type PreviewKind = "video" | "image" | "audio";
type Output = { label: string; key: keyof PipelineRun["artifacts"]; kind: PreviewKind };

const stages: { id: PipelineStepId; label: string; outputs: Output[] }[] = [
  { id: "extract", label: "Extraction", outputs: [
    { label: "Silhouette", key: "maskFileId", kind: "video" },
    { label: "Pose", key: "poseFileId", kind: "video" },
    { label: "Facial motion", key: "faceFileId", kind: "video" },
    { label: "Depth", key: "depthFileId", kind: "video" },
  ] },
  { id: "asset_prep", label: "References", outputs: [
    { label: "Avatar", key: "avatarFileId", kind: "image" },
    { label: "Background", key: "backgroundFileId", kind: "image" },
    { label: "Source scene", key: "backgroundVideoFileId", kind: "video" },
  ] },
  { id: "video_gen", label: "Video replacement", outputs: [
    { label: "Replacement video", key: "generatedVideoFileId", kind: "video" },
  ] },
  { id: "lipsync", label: "Audio and lip sync", outputs: [
    { label: "Narration", key: "audioFileId", kind: "audio" },
    { label: "Lip-synced video", key: "lipSyncedVideoFileId", kind: "video" },
  ] },
  { id: "postprocess", label: "Post processing", outputs: [
    { label: "Final video", key: "finalVideoFileId", kind: "video" },
  ] },
];

const statuses = {
  pending: "Pending",
  skipped: "Skipped",
  waiting_gpu: "Waiting for GPU",
  queued: "Queued",
  running: "Running",
  ready: "Ready",
  failed: "Failed",
};

function MediaPreview({ run, fileId, label, kind: fallback, files }: {
  run: PipelineRun;
  fileId: string;
  label: string;
  kind: PreviewKind;
  files: DriveMediaFile[];
}) {
  const [unavailable, setUnavailable] = useState(false);
  const imported = run.importedMedia?.[fileId];
  const file = files.find((item) => item.id === fileId);
  const mimeKind = (imported?.mimeType ?? file?.mimeType)?.split("/")[0];
  const kind = mimeKind === "image" || mimeKind === "audio" || mimeKind === "video" ? mimeKind : fallback;
  const importedUrl = (id: string) => `/api/v1/pipeline/runs/${encodeURIComponent(run.id)}/media/${encodeURIComponent(id)}`;
  const url = imported
    ? importedUrl(fileId)
    : file?.streamUrl ?? `/api/v1/drive/files/${encodeURIComponent(fileId)}/stream?variant=original`;
  const poster = imported ? (imported.posterFileId && importedUrl(imported.posterFileId)) : file?.posterUrl;
  const onError = () => setUnavailable(true);

  return (
    <figure className="pipeline-result-media">
      <figcaption>{label}</figcaption>
      {unavailable && <p role="status">Preview unavailable.</p>}
      {kind === "image" && <img src={url} alt={label} hidden={unavailable} loading="lazy" onError={onError} />}
      {kind === "video" && <video src={url} poster={poster} aria-label={label} controls playsInline preload="metadata" onError={onError} />}
      {kind === "audio" && <audio src={url} aria-label={label} controls preload="none" onError={onError} />}
    </figure>
  );
}

export function PipelineOutputs({
  run,
  files = [],
  onSelectStage,
}: {
  run: PipelineRun;
  files?: DriveMediaFile[];
  onSelectStage?: (step: PipelineStepId) => void;
}) {
  return (
    <section className="pipeline-results" aria-label="Pipeline outputs">
      <h2>Pipeline outputs</h2>
      <div className="pipeline-results-grid">
        {!!run.sourceFileIds.length && (
          <section className="pipeline-result">
            <h3>Source media</h3>
            <div className="pipeline-result-items">
              {run.sourceFileIds.map((id, index) => (
                <MediaPreview key={id} run={run} fileId={id} label={run.sourceFileIds.length === 1 ? "Source video" : `Source ${index + 1}`} kind="video" files={files} />
              ))}
            </div>
          </section>
        )}
        {run.narration && (
          <section className="pipeline-result">
            <h3>Narration script</h3>
            <p>{run.narration.text}</p>
          </section>
        )}
        {stages.map(({ id, label, outputs }) => {
          const job = run.jobs.find((entry) => entry.step === id);
          const state = run.steps[id] ?? "pending";
          const results = outputs.flatMap((output) => {
            const fileId = run.artifacts[output.key];
            return fileId ? [{ ...output, fileId }] : [];
          });
          return (
            <section key={id} className="pipeline-result">
              <header>
                <h3>{label}</h3>
                {onSelectStage ? (
                  <button
                    type="button"
                    className={`job-pill clickable-pill ${state}`}
                    onClick={() => onSelectStage(id)}
                    title={`Go to ${label} step`}
                  >
                    {statuses[state]} →
                  </button>
                ) : (
                  <span className={`job-pill ${state}`}>{statuses[state]}</span>
                )}
              </header>
              {job && <p className="pipeline-result-model">{job.model}</p>}
              {job?.error && state === "failed" && <p role="status">{job.error}</p>}
              {results.length ? (
                <div className="pipeline-result-items">
                  {results.map(({ key, label: outputLabel, kind, fileId }) => (
                    <MediaPreview key={`${key}:${fileId}`} run={run} fileId={fileId} label={outputLabel} kind={kind} files={files} />
                  ))}
                </div>
              ) : <p>{state === "ready" ? "No preview file was returned." : "No output yet."}</p>}
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function ProjectPipelineOutputs({
  project,
  onBackToProjects,
  onOpenPipeline,
}: {
  project: MediaProject;
  onBackToProjects?: () => void;
  onOpenPipeline?: (step?: PipelineStepId) => void;
}) {
  const [runs, setRuns] = useState<PipelineRun[] | null>(null);
  const [runId, setRunId] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const { runs: latest } = await api.getPipelineRuns(undefined, project.id);
        if (!active) return;
        setRuns(latest);
        setFailed(false);
        const pending = latest.flatMap((run) => run.jobs
          .filter((job) => job.provider !== "external" && (job.status === "queued" || job.status === "running"))
          .map((job) => api.pollPipelineJob(run.id, job.id)));
        await Promise.allSettled(pending);
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) timer = window.setTimeout(load, 5000);
      }
    }
    void load();
    return () => { active = false; window.clearTimeout(timer); };
  }, [project.id]);

  const run = runs?.find((item) => item.id === runId) ?? runs?.[0];
  return (
    <section className="project-pipeline">
      <div className="project-pipeline-title">
        <div>
          <a
            href="/?tab=projects"
            onClick={(e) => {
              if (onBackToProjects) {
                e.preventDefault();
                onBackToProjects();
              }
            }}
          >
            All media projects
          </a>
          <h1>{project.title}</h1>
        </div>
        <a
          className="btn-secondary"
          href={`/?tab=pipeline&projectId=${encodeURIComponent(project.id)}`}
          onClick={(e) => {
            if (onOpenPipeline) {
              e.preventDefault();
              onOpenPipeline("extract");
            }
          }}
        >
          Open pipeline
        </a>
      </div>
      {!!runs && runs.length > 1 && (
        <select className="filter-select" aria-label="Pipeline run" value={run?.id} onChange={(event) => setRunId(event.target.value)}>
          {runs.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      )}
      {failed && <p role="status">Could not load pipeline outputs.</p>}
      {!failed && (run ? <PipelineOutputs run={run} onSelectStage={onOpenPipeline} /> : <p role="status">{runs ? "This project has no pipeline runs yet." : "Loading pipeline outputs…"}</p>)}
    </section>
  );
}
