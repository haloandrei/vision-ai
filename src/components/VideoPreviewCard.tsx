import { useEffect, useRef, useState } from "react";
import { Check, Eye, Film, Image as ImageIcon, Music, Play, Smartphone, Monitor } from "lucide-react";
import type { DriveMediaFile, DriveOrientation } from "../types.ts";

interface VideoPreviewCardProps {
  file: DriveMediaFile;
  selectedIndex: number; // -1 if not selected, 0..N if selected
  onToggleSelect: (file: DriveMediaFile) => void;
  onInspect?: (file: DriveMediaFile) => void;
  roleBadge?: string;
}

export function VideoPreviewCard({
  file,
  selectedIndex,
  onToggleSelect,
  onInspect,
  roleBadge,
}: VideoPreviewCardProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdTriggeredRef = useRef(false);

  const [detectedOrientation, setDetectedOrientation] = useState<DriveOrientation>(file.orientation);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    setDetectedOrientation(file.orientation);
  }, [file.id, file.orientation]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  const startPreview = () => {
    if (file.kind !== "video") return;
    setPreviewing(true);
    const el = videoRef.current;
    if (el) {
      el.currentTime = 0;
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => undefined);
      }
    }
  };

  const stopPreview = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setPreviewing(false);
    const el = videoRef.current;
    if (el) {
      el.pause();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (file.kind !== "video" || e.pointerType === "mouse") return;
    holdTriggeredRef.current = false;
    pointerStartRef.current = { x: e.clientX, y: e.clientY };
    holdTimerRef.current = window.setTimeout(() => {
      holdTriggeredRef.current = true;
      startPreview();
    }, 200);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStartRef.current || !holdTimerRef.current) return;
    const dx = Math.abs(e.clientX - pointerStartRef.current.x);
    const dy = Math.abs(e.clientY - pointerStartRef.current.y);
    if (dx > 10 || dy > 10) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handlePointerUpOrCancel = () => {
    pointerStartRef.current = null;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (previewing) stopPreview();
  };

  const isSelected = selectedIndex >= 0;

  return (
    <article
      className={`drive-media-card ${isSelected ? "selected" : ""} orientation-${detectedOrientation}`}
      data-orientation={detectedOrientation}
      data-kind={file.kind}
      data-previewing={previewing ? "true" : "false"}
      onMouseEnter={() => startPreview()}
      onMouseLeave={() => stopPreview()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      onContextMenu={(e) => {
        if (previewing) e.preventDefault();
      }}
    >
      <div
        className={`drive-media-stage aspect-${detectedOrientation}`}
        onClick={() => {
          if (holdTriggeredRef.current) {
            holdTriggeredRef.current = false;
            return;
          }
          onToggleSelect(file);
        }}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        aria-label={`Select ${file.filename} (${detectedOrientation})`}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggleSelect(file);
          }
        }}
      >
        {file.kind === "video" ? (
          <>
            <img
              src={file.posterUrl}
              alt={file.filename}
              className={`drive-media-poster ${previewing ? "hidden" : ""}`}
              loading="lazy"
            />
            <video
              ref={videoRef}
              src={file.streamUrl}
              poster={file.posterUrl}
              muted
              loop
              playsInline
              preload="metadata"
              className={`drive-media-video ${previewing ? "visible" : ""}`}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) {
                  setDetectedOrientation(
                    v.videoWidth === v.videoHeight
                      ? "square"
                      : v.videoWidth > v.videoHeight
                        ? "landscape"
                        : "portrait"
                  );
                }
              }}
            />
          </>
        ) : file.kind === "image" ? (
          <img
            src={file.streamUrl}
            alt={file.filename}
            className="drive-media-poster"
            loading="lazy"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setDetectedOrientation(
                  img.naturalWidth === img.naturalHeight
                    ? "square"
                    : img.naturalWidth > img.naturalHeight
                      ? "landscape"
                      : "portrait"
                );
              }
            }}
          />
        ) : (
          <div className="drive-media-audio-placeholder">
            <Music size={28} />
            <span>Audio Track</span>
          </div>
        )}

        <div className="drive-media-badges-top">
          <span className="orientation-pill">
            {detectedOrientation === "portrait" ? <Smartphone size={11} /> : <Monitor size={11} />}
            {detectedOrientation === "portrait" ? "9:16" : detectedOrientation === "square" ? "1:1" : "16:9"}
          </span>
          <button
            type="button"
            className={`select-check-btn ${isSelected ? "checked" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(file);
            }}
            aria-label={isSelected ? `Deselect ${file.filename}` : `Select ${file.filename}`}
          >
            {isSelected ? (
              <>
                <Check size={12} />
                <span>#{selectedIndex + 1}</span>
              </>
            ) : null}
          </button>
        </div>

        <div className="drive-media-badges-bottom">
          {roleBadge && <span className="role-chip">{roleBadge}</span>}
          {file.kind === "video" && (
            <span className="preview-hint-pill">
              <Play size={10} fill="currentColor" />
              {previewing ? "Previewing" : "Hover / Hold"}
            </span>
          )}
          {file.durationSeconds ? <span className="duration-pill">{file.durationSeconds}s</span> : null}
        </div>
      </div>

      <div className="drive-media-meta">
        <div className="drive-media-title-row">
          <span className="kind-icon">
            {file.kind === "video" ? <Film size={13} /> : file.kind === "image" ? <ImageIcon size={13} /> : <Music size={13} />}
          </span>
          <span className="drive-media-name" title={file.filename}>
            {file.filename}
          </span>
        </div>
        <div className="drive-media-subrow">
          <span>{detectedOrientation}</span>
          {onInspect && (
            <button
              type="button"
              className="inspect-link-btn"
              onClick={() => onInspect(file)}
            >
              <Eye size={12} />
              Preview
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
