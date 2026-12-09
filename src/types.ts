// Enum Types
export enum RequestStatus {
  AWAITING_APPROVAL = "AWAITING_APPROVAL",
  IN_REVISION = "IN_REVISION",
  PLANNING = "PLANNING",
  PRIORITIZED = "PRIORITIZED",
  COMPLETED = "COMPLETED"
}

export enum RequestStage {
  BRIEF = "BRIEF",
  REVIEW = "REVIEW",
  ASSIGN = "ASSIGN"
}

export enum ProjectPhaseType {
  SCRIPTING = "Scripting",
  FILMING = "Filming",
  EDITING = "Editing",
  ANIMATION = "Animation",
  REVIEW = "Review",
  PLANNING = "Planning"
}

export type OrgRole = "admin" | "associate" | "viewer";

// 1. Content Request Entity
export interface ContentRequest {
  id: string;
  organizationId: string;
  title: string;
  requesterName: string;
  requesterId: string;
  currentStage: RequestStage; // Brief -> Review -> Assign
  assignedTeam: string;
  status: RequestStatus;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
}

// 2. Project Progress Phase Sub-Entity
export interface ProjectPhaseProgress {
  phase: ProjectPhaseType;
  percentage: number; // 0 to 100
}

// 3. Media Project Entity
export interface MediaProject {
  id: string;
  organizationId: string;
  title: string;
  thumbnailUrl: string;
  videoUrl?: string;
  phases: ProjectPhaseProgress[]; // Supports single or multiple radial meters
  assignedTeam: string;
  dueDate: string; // ISO 8601
  lastUpdated: string; // ISO 8601
  createdAt: string;
  isPublic: boolean;
  allowedViewers?: string[];
  createdById?: string;
}

// Organization & Membership & Roles
export interface Organization {
  id: string;
  name: string;
  slug: string;
  inviteCode: string;
  defaultRole: OrgRole;
  createdAt: string;
  createdById: string;
}

export interface OrgMember {
  organizationId: string;
  userId: string;
  userEmail: string;
  userName: string;
  role: OrgRole;
  joinedAt: string;
}

export interface OrgInvite {
  id: string;
  organizationId: string;
  code: string;
  targetEmail?: string;
  role: OrgRole;
  expiresAt?: string;
  createdAt: string;
  createdBy: string;
}

export interface NotificationItem {
  id: string;
  organizationId: string;
  title: string;
  message: string;
  type: "request" | "project" | "invite" | "system";
  read: boolean;
  createdAt: string;
}

export interface SessionOrg {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
}

export interface SessionUser {
  id: string;
  email: string;
  handle: string | null;
  displayName: string;
  currentOrgId: string;
  role: OrgRole;
  organizations: SessionOrg[];
  quotaAllowed?: boolean;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ContentRequestsResponse {
  data: ContentRequest[];
  total: number;
}

export interface MediaProjectsResponse {
  data: MediaProject[];
  total: number;
}

export type DriveOrientation = "landscape" | "portrait" | "square";
export type DriveMediaKind = "image" | "video" | "audio" | "other";

export interface DriveFolder {
  id: string;
  name: string;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DriveMediaFile {
  id: string;
  folderId: string | null;
  filename: string;
  description: string | null;
  mimeType: string;
  sizeBytes: number | null;
  createdAt: string;
  kind: DriveMediaKind;
  orientation: DriveOrientation;
  streamUrl: string;
  posterUrl: string;
  thumbnailUrl: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
}

export type PipelineStepId =
  | "extract"
  | "asset_prep"
  | "video_gen"
  | "narration"
  | "lipsync"
  | "postprocess"
  | "sentiment";

export type PipelineStepStatus =
  | "pending"
  | "skipped"
  | "waiting_gpu"
  | "queued"
  | "running"
  | "ready"
  | "failed";

export type VideoGenProvider = "infoelai" | "google_flow";

export interface GoogleFlowConfigStatus {
  configured: boolean;
  source: "env" | "saved" | "none";
  maskedKey?: string;
}

export interface PipelineModelSpec {
  id: string;
  step: PipelineStepId;
  label: string;
  category: string;
  sota: boolean;
  recommended?: boolean;
  summary: string;
  provider?: VideoGenProvider;
}

export interface PipelineJobOutput {
  fileId: string;
  label: string;
}

export interface SentimentPersona {
  id: number;
  name: string;
  description: string;
}

export interface SentimentReview extends SentimentPersona {
  opinion: string;
}

export interface SentimentPrompt {
  label: string;
  text: string;
  language?: "en" | "ro";
}

export interface PublicSentiment {
  status: "running" | "ready" | "failed";
  prompts: SentimentPrompt[];
  reviews: SentimentReview[];
  startedAt: string;
  finishedAt?: string;
  error?: string;
}

export interface PipelineJobRecord {
  id: string;
  step: PipelineStepId;
  model: string;
  status: "waiting_gpu" | "queued" | "running" | "ready" | "failed";
  fileId?: string;
  outputs?: PipelineJobOutput[];
  prompts?: SentimentPrompt[];
  assetRole?: "avatar" | "background";
  provider?: "external" | "google_flow";
  externalOperationName?: string;
  remoteJobId?: string;
  queuePosition?: number;
  waitingReason?: string;
  error?: string;
  createdAt: string;
  finishedAt?: string | null;
}

export interface GpuQueueJobItem {
  id: string;
  source: "codex" | "vision-ai" | "media" | "google_flow";
  status: "running" | "queued" | "waiting_gpu" | "ready" | "failed";
  position: number;
  model: string;
  label: string;
  step?: PipelineStepId;
  runId?: string;
  projectId?: string;
  projectTitle?: string;
  ownerEmail?: string;
  waitingReason?: string;
  enqueuedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  error?: string;
  cancellable?: boolean;
}

export interface UnifiedGpuQueueSnapshot {
  gpu: {
    online: boolean;
    busy: boolean;
    activeSource: "codex" | "vision-ai" | "media" | "system" | null;
    activeModel: string | null;
    activeLabel: string | null;
    activeStartedAt: string | null;
    codexWaitingCount: number;
    visionAiWaitingCount: number;
    totalPending: number;
  };
  items: GpuQueueJobItem[];
  updatedAt: string;
}

export interface PipelineRun {
  id: string;
  organizationId: string;
  ownerUserId?: string;
  title: string;
  campaignId?: string;
  projectId?: string;
  folderId: string;
  folderName: string;
  orientation: "landscape" | "portrait";
  sourceFileIds: string[];
  importedMedia?: Record<string, { filename: string; mimeType: string; posterFileId?: string }>;
  artifacts: {
    poseFileId?: string;
    faceFileId?: string;
    depthFileId?: string;
    maskFileId?: string;
    avatarFileId?: string;
    backgroundFileId?: string;
    backgroundVideoFileId?: string;
    generatedVideoFileId?: string;
    lipSyncedVideoFileId?: string;
    finalVideoFileId?: string;
    audioFileId?: string;
  };
  narration?: { text: string; language: "en" | "ro" };
  narrationBrief?: string;
  sentiment?: PublicSentiment;
  steps: Record<Exclude<PipelineStepId, "narration" | "sentiment">, PipelineStepStatus> &
    Partial<Record<"narration" | "sentiment", PipelineStepStatus>>;
  jobs: PipelineJobRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface InfoelSchedulerStatus {
  connected: boolean;
  mode: "oaiflow" | "dev";
  models: string[];
  limits?: {
    allowed: boolean;
    runsPerDay: number;
    runsPerMinute: number;
  };
  usage?: {
    runsLastMinute: number;
    runsLastDay: number;
  };
}
