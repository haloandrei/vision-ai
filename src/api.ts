import type {
  ApiErrorBody,
  ContentRequest,
  ContentRequestsResponse,
  DriveFolder,
  DriveMediaFile,
  GoogleFlowConfigStatus,
  InfoelSchedulerStatus,
  MediaProject,
  MediaProjectsResponse,
  NotificationItem,
  Organization,
  OrgInvite,
  OrgMember,
  OrgRole,
  PipelineJobRecord,
  PipelineModelSpec,
  PipelineRun,
  PipelineStepId,
  PipelineStepStatus,
  PublicSentiment,
  SentimentPersona,
  ProjectPhaseProgress,
  SessionUser,
  UnifiedGpuQueueSnapshot,
  VideoGenProvider
} from "./types.ts";

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

let currentActiveOrgId: string = "";

export function setActiveOrgHeader(orgId: string) {
  currentActiveOrgId = orgId;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/json");
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (currentActiveOrgId) {
    headers.set("x-organization-id", currentActiveOrgId);
  }

  const response = await fetch(path, {
    ...options,
    headers,
    credentials: "include"
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const errorBody = payload as ApiErrorBody | null;
    throw new ApiError(
      response.status,
      errorBody?.error?.code ?? "REQUEST_FAILED",
      errorBody?.error?.message ?? "An error occurred while processing your request."
    );
  }

  return payload as T;
}

export const api = {
  // Session
  async getSession(): Promise<{ user: SessionUser }> {
    return request<{ user: SessionUser }>("/api/v1/session");
  },

  async logout(): Promise<void> {
    await request<{ ok: boolean }>("/api/auth/logout", {
      method: "POST"
    });
  },

  // Organizations
  async getOrganizations(): Promise<(Organization & { role: OrgRole; isMember: boolean })[]> {
    return request<(Organization & { role: OrgRole; isMember: boolean })[]>("/api/v1/organizations");
  },

  async createOrganization(data: { name: string; defaultRole?: OrgRole }): Promise<Organization> {
    return request<Organization>("/api/v1/organizations", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async getOrganization(id: string): Promise<{ organization: Organization; members: OrgMember[]; invites: OrgInvite[] }> {
    return request<{ organization: Organization; members: OrgMember[]; invites: OrgInvite[] }>(`/api/v1/organizations/${id}`);
  },

  async createInvite(orgId: string, data: { role: OrgRole; targetEmail?: string }): Promise<OrgInvite> {
    return request<OrgInvite>(`/api/v1/organizations/${orgId}/invites`, {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async joinOrganization(code: string): Promise<{ organization: Organization; role: OrgRole }> {
    return request<{ organization: Organization; role: OrgRole }>("/api/v1/organizations/join", {
      method: "POST",
      body: JSON.stringify({ code })
    });
  },

  async updateMemberRole(orgId: string, userId: string, role: OrgRole): Promise<OrgMember> {
    return request<OrgMember>(`/api/v1/organizations/${orgId}/members/${userId}/role`, {
      method: "PUT",
      body: JSON.stringify({ role })
    });
  },

  async removeMember(orgId: string, userId: string): Promise<void> {
    return request<void>(`/api/v1/organizations/${orgId}/members/${userId}`, {
      method: "DELETE"
    });
  },

  // Content Requests
  async getContentRequests(params: {
    status?: string;
    assignedTeam?: string;
    page?: number;
    limit?: number;
    organizationId?: string;
  } = {}): Promise<ContentRequestsResponse> {
    const searchParams = new URLSearchParams();
    if (params.status) searchParams.set("status", params.status);
    if (params.assignedTeam) searchParams.set("assignedTeam", params.assignedTeam);
    if (params.page) searchParams.set("page", String(params.page));
    if (params.limit) searchParams.set("limit", String(params.limit));
    if (params.organizationId) searchParams.set("organizationId", params.organizationId);

    const query = searchParams.toString();
    return request<ContentRequestsResponse>(`/api/v1/content-requests${query ? `?${query}` : ""}`);
  },

  async createContentRequest(data: {
    title: string;
    requesterName: string;
    requesterId: string;
    currentStage: string;
    assignedTeam: string;
    status: string;
    organizationId?: string;
  }): Promise<ContentRequest> {
    return request<ContentRequest>("/api/v1/content-requests", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async updateContentRequest(id: string, data: Partial<ContentRequest>): Promise<ContentRequest> {
    return request<ContentRequest>(`/api/v1/content-requests/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data)
    });
  },

  async deleteContentRequest(id: string): Promise<void> {
    return request<void>(`/api/v1/content-requests/${id}`, {
      method: "DELETE"
    });
  },

  // Media Projects
  async getMediaProjects(params: {
    assignedTeam?: string;
    sortBy?: string;
    order?: string;
    search?: string;
    page?: number;
    limit?: number;
    organizationId?: string;
  } = {}): Promise<MediaProjectsResponse> {
    const searchParams = new URLSearchParams();
    if (params.assignedTeam) searchParams.set("assignedTeam", params.assignedTeam);
    if (params.sortBy) searchParams.set("sortBy", params.sortBy);
    if (params.order) searchParams.set("order", params.order);
    if (params.search) searchParams.set("search", params.search);
    if (params.page) searchParams.set("page", String(params.page));
    if (params.limit) searchParams.set("limit", String(params.limit));
    if (params.organizationId) searchParams.set("organizationId", params.organizationId);

    const query = searchParams.toString();
    return request<MediaProjectsResponse>(`/api/v1/media-projects${query ? `?${query}` : ""}`);
  },

  async getMediaProject(id: string): Promise<MediaProject> {
    return request<MediaProject>(`/api/v1/media-projects/${id}`);
  },

  async createMediaProject(data: {
    title: string;
    thumbnailUrl?: string;
    videoUrl?: string;
    phases?: ProjectPhaseProgress[];
    assignedTeam?: string;
    dueDate?: string;
    isPublic?: boolean;
    allowedViewers?: string[];
    organizationId?: string;
  }): Promise<MediaProject> {
    return request<MediaProject>("/api/v1/media-projects", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async updateMediaProject(id: string, data: {
    title: string;
    thumbnailUrl: string;
    videoUrl?: string;
    phases: ProjectPhaseProgress[];
    assignedTeam: string;
    dueDate: string;
    isPublic?: boolean;
    allowedViewers?: string[];
  }): Promise<MediaProject> {
    return request<MediaProject>(`/api/v1/media-projects/${id}`, {
      method: "PUT",
      body: JSON.stringify(data)
    });
  },

  async updateProjectProgress(id: string, phases: ProjectPhaseProgress[]): Promise<MediaProject> {
    return request<MediaProject>(`/api/v1/media-projects/${id}/progress`, {
      method: "PATCH",
      body: JSON.stringify({ phases })
    });
  },

  async deleteMediaProject(id: string): Promise<void> {
    return request<void>(`/api/v1/media-projects/${id}`, {
      method: "DELETE"
    });
  },

  // Notifications
  async getNotifications(): Promise<NotificationItem[]> {
    return request<NotificationItem[]>("/api/v1/notifications");
  },

  async markNotificationRead(id: string): Promise<void> {
    return request<void>(`/api/v1/notifications/${id}/read`, {
      method: "PATCH"
    });
  },

  async clearNotifications(): Promise<void> {
    return request<void>("/api/v1/notifications/clear", {
      method: "POST"
    });
  },

  // OAIFLow Drive Media Library & InfoelAI Pipeline
  async getDriveFolders(defaultName = "Vision AI Studio"): Promise<{ folders: DriveFolder[]; designatedFolder: DriveFolder }> {
    return request(`/api/v1/drive/folders?defaultName=${encodeURIComponent(defaultName)}`);
  },

  async createDriveFolder(name: string): Promise<{ folder: DriveFolder }> {
    return request("/api/v1/drive/folders", {
      method: "POST",
      body: JSON.stringify({ name })
    });
  },

  async getDriveFiles(folderId?: string): Promise<{ files: DriveMediaFile[] }> {
    const query = folderId ? `?folderId=${encodeURIComponent(folderId)}` : "";
    return request(`/api/v1/drive/files${query}`);
  },

  async uploadDriveFile(file: File, folderId?: string): Promise<{ file: DriveMediaFile }> {
    const params = new URLSearchParams({
      filename: file.name,
      contentType: file.type || "application/octet-stream"
    });
    if (folderId) params.set("folderId", folderId);
    const headers = new Headers({ "Content-Type": "application/octet-stream", Accept: "application/json" });
    if (currentActiveOrgId) headers.set("x-organization-id", currentActiveOrgId);
    const response = await fetch(`/api/v1/drive/upload?${params.toString()}`, {
      method: "POST",
      headers,
      body: file,
      credentials: "include"
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ApiError(
        response.status,
        payload?.error?.code ?? "UPLOAD_FAILED",
        payload?.error?.message ?? "Failed to upload file to OAIFLow Drive."
      );
    }
    return payload;
  },

  async getDriveFile(id: string): Promise<{ file: DriveMediaFile }> {
    return request(`/api/v1/drive/files/${encodeURIComponent(id)}`);
  },

  async getPipelineModels(): Promise<{ models: PipelineModelSpec[]; scheduler: InfoelSchedulerStatus }> {
    return request("/api/v1/pipeline/models");
  },

  async getPipelineRuns(campaignId?: string, projectId?: string): Promise<{ runs: PipelineRun[] }> {
    const query = new URLSearchParams();
    if (campaignId) query.set("campaignId", campaignId);
    if (projectId) query.set("projectId", projectId);
    return request(`/api/v1/pipeline/runs?${query}`);
  },

  async createPipelineRun(data: {
    title?: string;
    campaignId?: string;
    projectId?: string;
    folderId?: string;
    folderName?: string;
    orientation?: "landscape" | "portrait";
    sourceFileIds?: string[];
  }): Promise<{ run: PipelineRun }> {
    return request("/api/v1/pipeline/runs", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async updatePipelineRun(
    id: string,
    data: {
      orientation?: "landscape" | "portrait";
      folderId?: string;
      sourceFileIds?: string[];
      artifacts?: Partial<PipelineRun["artifacts"]>;
      stepStates?: Partial<Record<PipelineStepId, PipelineStepStatus>>;
      narration?: PipelineRun["narration"];
    }
  ): Promise<{ run: PipelineRun }> {
    return request(`/api/v1/pipeline/runs/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data)
    });
  },

  async generateNarration(runId: string, data: { brief: string; language: "en" | "ro"; seconds: number }): Promise<{ script: NonNullable<PipelineRun["narration"]> }> {
    return request(`/api/v1/pipeline/runs/${runId}/narration`, { method: "POST", body: JSON.stringify(data) });
  },

  async getPublicSentiment(runId: string): Promise<{ personas: SentimentPersona[]; sentiment?: PublicSentiment }> {
    return request(`/api/v1/pipeline/runs/${runId}/sentiment`);
  },

  async startPublicSentiment(runId: string, videoPrompt?: string): Promise<{ personas: SentimentPersona[]; sentiment: PublicSentiment }> {
    return request(`/api/v1/pipeline/runs/${runId}/sentiment`, { method: "POST", body: JSON.stringify({ videoPrompt }) });
  },

  async getGoogleFlowConfig(): Promise<GoogleFlowConfigStatus> {
    return request("/api/v1/pipeline/google-flow-config");
  },

  async saveGoogleFlowConfig(apiKey: string): Promise<GoogleFlowConfigStatus> {
    return request("/api/v1/pipeline/google-flow-config", {
      method: "PUT",
      body: JSON.stringify({ apiKey })
    });
  },

  async executePipelineStep(
    runId: string,
    data: {
      step: PipelineStepId;
      model: string;
      provider?: VideoGenProvider;
      googleApiKey?: string;
      saveGoogleApiKey?: boolean;
      folderId?: string;
      prompt?: string;
      negativePrompt?: string;
      aspectRatio?: "16:9" | "9:16" | "1:1";
      durationSeconds?: number;
      assetRole?: "avatar" | "background";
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
      upscaleFactor?: 1 | 2 | 4;
      ttsText?: string;
      ttsLanguage?: "en" | "ro";
    }
  ): Promise<{ run: PipelineRun; job: PipelineJobRecord; file?: DriveMediaFile }> {
    return request(`/api/v1/pipeline/runs/${runId}/execute`, {
      method: "POST",
      body: JSON.stringify(data)
    });
  },

  async pollPipelineJob(runId: string, jobId: string, assetRole?: "avatar" | "background"): Promise<{ run: PipelineRun; job: PipelineJobRecord }> {
    const query = assetRole ? `?assetRole=${assetRole}` : "";
    return request(`/api/v1/pipeline/runs/${runId}/jobs/${jobId}${query}`);
  },

  async getGpuQueue(): Promise<UnifiedGpuQueueSnapshot> {
    return request("/api/v1/pipeline/queue");
  },

  async cancelGpuQueueJob(jobId: string): Promise<{ ok: boolean; run?: PipelineRun; queue: UnifiedGpuQueueSnapshot }> {
    return request(`/api/v1/pipeline/queue/${encodeURIComponent(jobId)}`, {
      method: "DELETE"
    });
  }
};
