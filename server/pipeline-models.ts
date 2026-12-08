import type { PipelineModelSpec } from "../src/types.ts";

export const SOTA_PIPELINE_MODELS: PipelineModelSpec[] = [
  // Step 1: Extraction
  {
    id: "dwpose",
    step: "extract",
    label: "DWPose WholeBody",
    category: "Pose Skeleton",
    sota: true,
    recommended: true,
    summary: "High-precision body, hand, and facial keypoint skeleton extraction."
  },
  {
    id: "depth-anything-3",
    step: "extract",
    label: "Depth Anything 3 (DA3)",
    category: "Depth Map",
    sota: true,
    recommended: true,
    summary: "2026 SOTA unified temporal & multi-view depth geometry estimator."
  },
  {
    id: "depth-anything-v2",
    step: "extract",
    label: "Video Depth Anything (V2)",
    category: "Depth Map",
    sota: false,
    summary: "Temporally consistent monocular depth map sequence for video."
  },
  {
    id: "sam3",
    step: "extract",
    label: "SAM 3 (Text + Track)",
    category: "Segmentation",
    sota: true,
    recommended: true,
    summary: "SOTA open-vocabulary text-prompted video segmentation and tracking."
  },
  {
    id: "sam2.1",
    step: "extract",
    label: "SAM 2.1 Hiera",
    category: "Segmentation",
    sota: false,
    summary: "Fast box/point-prompted video object masking and binary silhouettes."
  },

  // Step 2: Asset Prep (Target Avatar & Background)
  {
    id: "flux2-klein-4b",
    step: "asset_prep",
    label: "FLUX.2 [klein] 4B",
    category: "Image Synthesis",
    sota: true,
    recommended: true,
    summary: "Production-licensed rectified-flow image generator running on infoelai."
  },
  {
    id: "flux2-dev",
    step: "asset_prep",
    label: "FLUX.2 [dev] (32B)",
    category: "Multi-Ref Editing",
    sota: true,
    summary: "Frontier multi-reference avatar & background synthesis (private eval on infoelai)."
  },

  // Step 3: Video generation and character replacement
  {
    id: "veo-3.1-generate-preview",
    step: "video_gen",
    provider: "google_flow",
    label: "Google Veo 3.1 (Flow Quality)",
    category: "Google Flow Credits",
    sota: true,
    recommended: true,
    summary: "Google Flow's flagship Veo 3.1 engine using up to 3 character & scene reference images via Gemini API credits."
  },
  {
    id: "veo-3.1-fast-generate-preview",
    step: "video_gen",
    provider: "google_flow",
    label: "Google Veo 3.1 Fast (Low-Credit)",
    category: "Google Flow Credits",
    sota: true,
    summary: "Fast, lower-credit Veo 3.1 video replacement and image-to-video generation via Gemini API."
  },
  {
    id: "veo-2.0-generate-001",
    step: "video_gen",
    provider: "google_flow",
    label: "Google Veo 2.0",
    category: "Google Flow Credits",
    sota: false,
    summary: "Image-anchored and prompt-driven Veo 2.0 video generation via Gemini API."
  },
  {
    id: "minimax-h3",
    step: "video_gen",
    provider: "infoelai",
    label: "MiniMax H3 (24fps + Stereo Audio)",
    category: "Omni Video + Audio",
    sota: true,
    recommended: true,
    summary: "MiniMax H3 (Hailuo 3.0) 4-step turbo video + native 32kHz stereo audio from prompt or reference frame on infoelai."
  },
  {
    id: "wan2.2-animate-14b",
    step: "video_gen",
    provider: "infoelai",
    label: "Wan 2.2 Animate 14B",
    category: "Character Replacement",
    sota: true,
    recommended: true,
    summary: "Retargets face and body motion to an avatar while preserving the source scene."
  },
  {
    id: "wan2.2-vace-14b",
    step: "video_gen",
    provider: "infoelai",
    label: "Wan 2.2 VACE 14B",
    category: "Conditioned Video",
    sota: true,
    summary: "SOTA MoE 14B video synthesis with pose, depth, mask, and avatar/bg references."
  },
  {
    id: "wan2.2-i2v-a14b",
    step: "video_gen",
    provider: "infoelai",
    label: "Wan 2.2 I2V A14B",
    category: "Image-to-Video",
    sota: true,
    summary: "MoE 14B image-to-video animation anchored on prepared avatar/scene keyframes."
  },
  {
    id: "wan2.2-t2v-a14b",
    step: "video_gen",
    provider: "infoelai",
    label: "Wan 2.2 T2V A14B",
    category: "Text-to-Video",
    sota: true,
    summary: "MoE 14B text-to-video generation running on infoelai."
  },
  {
    id: "wan2.1-vace-1.3b",
    step: "video_gen",
    provider: "infoelai",
    label: "Wan 2.1 VACE 1.3B",
    category: "Fast Conditioned Video",
    sota: false,
    summary: "Lightweight 1.3B structural control fallback for fast 480p previews."
  },

  // Step 4: Audio & Lip Sync
  {
    id: "infinitetalk",
    step: "lipsync",
    label: "InfiniteTalk",
    category: "Sparse-Frame Dubbing",
    sota: true,
    recommended: true,
    summary: "SOTA long-form audio-driven lip, head, and expression synchronization."
  },
  {
    id: "wan2.2-s2v",
    step: "lipsync",
    label: "Wan 2.2 S2V",
    category: "Sound-to-Video",
    sota: true,
    summary: "Audio-conditioned Wan 2.2 speech and singing synthesis."
  },
  {
    id: "multitalk",
    step: "lipsync",
    label: "MultiTalk",
    category: "Multi-Speaker Sync",
    sota: true,
    summary: "Multi-character audio-driven Wan dialogue synchronization."
  },
  {
    id: "latentsync-1.6",
    step: "lipsync",
    label: "LatentSync 1.6",
    category: "Video-to-Video Lip Sync",
    sota: false,
    summary: "512x512 diffusion mouth-inpainting lip sync preserving source background."
  },

  // Step 5: Post Processing (Motion, Upscale, Mux)
  {
    id: "gimm-vfi",
    step: "postprocess",
    label: "GIMM-VFI",
    category: "Motion Interpolation",
    sota: true,
    recommended: true,
    summary: "SOTA generalizable implicit motion modeling frame interpolation (24->60fps)."
  },
  {
    id: "rife",
    step: "postprocess",
    label: "RIFE v4.26",
    category: "Motion Interpolation",
    sota: false,
    summary: "Fast optical-flow frame interpolation for smooth 60fps playback."
  },
  {
    id: "seedvr2",
    step: "postprocess",
    label: "SeedVR2",
    category: "Super-Resolution",
    sota: true,
    recommended: true,
    summary: "SOTA 1-step diffusion video restoration and temporal super-resolution."
  },
  {
    id: "realesrgan",
    step: "postprocess",
    label: "Real-ESRGAN x4",
    category: "Super-Resolution",
    sota: false,
    summary: "Low-VRAM deterministic CNN upscaling without generative drift."
  },
  {
    id: "ffmpeg-mux",
    step: "postprocess",
    label: "FFmpeg Mastering & Audio Mux",
    category: "Encode & Mux",
    sota: true,
    recommended: true,
    summary: "H.264/AAC faststart muxing, aspect crop/scale, and delivery packaging."
  }
];
