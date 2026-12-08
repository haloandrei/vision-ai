import { useEffect, useRef, useState } from "react";
import { FolderOpen, Image as ImageIcon, RefreshCw, Upload, X } from "lucide-react";
import { api } from "../api.ts";
import type { DriveFolder, DriveMediaFile } from "../types.ts";
import { VideoPreviewCard } from "./VideoPreviewCard.tsx";

export interface OaiflowCoverValue {
  thumbnailUrl: string;
  videoUrl: string;
  filename?: string;
  fileId?: string;
  folderId?: string | null;
  orientation?: "landscape" | "portrait" | "square";
}

export function OaiflowFileControl({
  value,
  onChange,
  defaultFolderName = "Vision AI Studio",
}: {
  value: OaiflowCoverValue;
  onChange: (next: OaiflowCoverValue) => void;
  defaultFolderName?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [activeFolderId, setActiveFolderId] = useState("");
  const [files, setFiles] = useState<DriveMediaFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const loadDriveFiles = async (folderId?: string) => {
    setLoading(true);
    setError("");
    try {
      let targetId = folderId || activeFolderId;
      if (!targetId) {
        const folderRes = await api.getDriveFolders(defaultFolderName);
        setFolders(folderRes.folders);
        targetId = folderRes.designatedFolder?.id || folderRes.folders[0]?.id || "";
        setActiveFolderId(targetId);
      }
      if (targetId) {
        const listRes = await api.getDriveFiles(targetId);
        setFiles(listRes.files.filter((f) => f.kind === "image" || f.kind === "video"));
      }
    } catch (err: any) {
      setError(err.message || "Could not load OAIFLow Drive files.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (pickerOpen) {
      void loadDriveFiles();
    }
  }, [pickerOpen]);

  const applyDriveFile = (file: DriveMediaFile) => {
    onChange({
      thumbnailUrl: file.kind === "video" ? file.posterUrl : file.streamUrl,
      videoUrl: file.kind === "video" ? file.streamUrl : "",
      filename: file.filename,
      fileId: file.id,
      folderId: file.folderId,
      orientation: file.orientation,
    });
    setPickerOpen(false);
  };

  const handleUpload = async (selected: File | undefined) => {
    if (!selected) return;
    setUploading(true);
    setError("");
    try {
      let folderId = activeFolderId;
      if (!folderId) {
        const folderRes = await api.getDriveFolders(defaultFolderName);
        setFolders(folderRes.folders);
        folderId = folderRes.designatedFolder?.id || folderRes.folders[0]?.id || "";
        setActiveFolderId(folderId);
      }
      const res = await api.uploadDriveFile(selected, folderId || undefined);
      applyDriveFile(res.file);
    } catch (err: any) {
      setError(err.message || "Upload to OAIFLow Drive failed.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="oaiflow-file-control">
      {value.thumbnailUrl ? (
        <div className="oaiflow-cover-preview">
          <img src={value.thumbnailUrl} alt={value.filename || "Project cover"} />
          <div className="oaiflow-cover-meta">
            <span>{value.filename || "Selected OAIFLow Drive cover"}</span>
            <button
              type="button"
              className="action-btn-sm"
              onClick={() => onChange({ thumbnailUrl: "", videoUrl: "", filename: undefined })}
            >
              <X size={12} /> Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="oaiflow-cover-empty">
          <ImageIcon size={20} />
          <span>No cover selected (optional)</span>
        </div>
      )}

      <div className="oaiflow-file-actions">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*"
          style={{ display: "none" }}
          onChange={(e) => {
            void handleUpload(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          <span>{uploading ? "Uploading to OAIFLow..." : "Upload file"}</span>
        </button>

        <button
          type="button"
          className="btn-secondary"
          onClick={() => setPickerOpen(true)}
        >
          <FolderOpen size={14} />
          <span>Choose from OAIFLow</span>
        </button>
      </div>

      {error && <span className="form-help" style={{ color: "#E11D48" }}>{error}</span>}

      {pickerOpen && (
        <div className="modal-overlay" onClick={() => setPickerOpen(false)}>
          <div className="modal-dialog oaiflow-picker-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <span className="modal-title">Choose cover from OAIFLow Drive</span>
              <button type="button" onClick={() => setPickerOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <div className="oaiflow-picker-toolbar">
                <select
                  aria-label="OAIFLow Drive folder"
                  className="filter-select"
                  value={activeFolderId}
                  onChange={(e) => {
                    setActiveFolderId(e.target.value);
                    void loadDriveFiles(e.target.value);
                  }}
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      Drive / {f.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => void loadDriveFiles(activeFolderId)}
                  title="Refresh folder"
                >
                  <RefreshCw size={15} className={loading ? "spin" : ""} />
                </button>
              </div>

              {files.length === 0 ? (
                <div className="library-empty-state">
                  <p>No images or videos in this OAIFLow Drive folder yet. Upload one directly above.</p>
                </div>
              ) : (
                <div className="drive-media-masonry">
                  {files.map((file) => (
                    <VideoPreviewCard
                      key={file.id}
                      file={file}
                      selectedIndex={value.thumbnailUrl === file.posterUrl || value.thumbnailUrl === file.streamUrl ? 0 : -1}
                      onToggleSelect={applyDriveFile}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setPickerOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
