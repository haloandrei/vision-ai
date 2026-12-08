import {
  type ContentRequest,
  type DriveFolder,
  type DriveMediaFile,
  type MediaProject,
  type NotificationItem,
  type Organization,
  type OrgInvite,
  type OrgMember,
  type PipelineRun,
  ProjectPhaseType,
  RequestStage,
  RequestStatus
} from "../src/types.ts";

export interface DevDriveFileRecord extends DriveMediaFile {
  ownerUserId?: string;
}

export interface StoredGpuQueueEntry {
  id: string;
  organizationId: string;
  runId: string;
  projectId?: string;
  projectTitle: string;
  ownerUserId: string;
  ownerEmail: string;
  step: "extract" | "asset_prep" | "video_gen" | "lipsync" | "postprocess";
  model: string;
  assetRole?: "avatar" | "background";
  folderId?: string;
  folderName: string;
  status: "waiting_gpu" | "queued" | "running" | "ready" | "failed";
  remoteJobId?: string;
  waitingReason?: string;
  error?: string;
  payload: Record<string, unknown>;
  enqueuedAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface StoreData {
  organizations: Organization[];
  members: OrgMember[];
  invites: OrgInvite[];
  contentRequests: ContentRequest[];
  mediaProjects: MediaProject[];
  notifications: NotificationItem[];
  pipelineRuns: PipelineRun[];
  gpuQueue: StoredGpuQueueEntry[];
  devDriveFolders: DriveFolder[];
  devDriveFiles: DevDriveFileRecord[];
}

export const seedData: StoreData = {
  organizations: [
    {
      id: "org-acme-media",
      name: "Acme Studios",
      slug: "acme-studios",
      inviteCode: "ACME-MEDIA-2026",
      defaultRole: "associate",
      createdAt: "2026-01-15T08:00:00.000Z",
      createdById: "usr_admin_01"
    }
  ],
  members: [
    {
      organizationId: "org-acme-media",
      userId: "development-user",
      userEmail: "dev@localhost.local",
      userName: "Development User",
      role: "admin",
      joinedAt: "2026-01-15T08:00:00.000Z"
    },
    {
      organizationId: "org-acme-media",
      userId: "usr_haloandrei",
      userEmail: "haloandrei@gmail.com",
      userName: "Andrei",
      role: "admin",
      joinedAt: "2026-01-15T08:00:00.000Z"
    },
    {
      organizationId: "org-acme-media",
      userId: "usr_10293",
      userEmail: "sarah.j@acme.local",
      userName: "Sarah J.",
      role: "associate",
      joinedAt: "2026-01-18T10:30:00.000Z"
    },
    {
      organizationId: "org-acme-media",
      userId: "usr_20194",
      userEmail: "david.m@acme.local",
      userName: "David M.",
      role: "associate",
      joinedAt: "2026-01-20T11:00:00.000Z"
    },
    {
      organizationId: "org-acme-media",
      userId: "usr_48291",
      userEmail: "marcus.k@acme.local",
      userName: "Marcus K.",
      role: "viewer",
      joinedAt: "2026-02-01T09:15:00.000Z"
    }
  ],
  invites: [
    {
      id: "inv-001",
      organizationId: "org-acme-media",
      code: "MEDIA-TEAM-ALPHA",
      role: "associate",
      createdAt: "2026-02-01T10:00:00.000Z",
      createdBy: "dev@localhost.local"
    },
    {
      id: "inv-002",
      organizationId: "org-acme-media",
      code: "MEDIA-VIEWER-PASS",
      role: "viewer",
      createdAt: "2026-02-01T10:00:00.000Z",
      createdBy: "dev@localhost.local"
    }
  ],
  contentRequests: [
    {
      id: "req-001",
      organizationId: "org-acme-media",
      title: "Q1 Marketing Video Script",
      requesterName: "Sarah J.",
      requesterId: "usr_10293",
      currentStage: RequestStage.BRIEF,
      assignedTeam: "Team Alpha",
      status: RequestStatus.AWAITING_APPROVAL,
      createdAt: "2026-08-18T09:30:00.000Z",
      updatedAt: "2026-08-19T14:20:00.000Z"
    },
    {
      id: "req-002",
      organizationId: "org-acme-media",
      title: "Brand Anthem 2026 Cut",
      requesterName: "David M.",
      requesterId: "usr_20194",
      currentStage: RequestStage.REVIEW,
      assignedTeam: "Team Bravo",
      status: RequestStatus.IN_REVISION,
      createdAt: "2026-08-16T11:00:00.000Z",
      updatedAt: "2026-08-19T16:45:00.000Z"
    },
    {
      id: "req-003",
      organizationId: "org-acme-media",
      title: "Product Feature Teaser",
      requesterName: "Elena R.",
      requesterId: "usr_39102",
      currentStage: RequestStage.BRIEF,
      assignedTeam: "Team Charlie",
      status: RequestStatus.PLANNING,
      createdAt: "2026-08-17T15:10:00.000Z",
      updatedAt: "2026-08-18T10:00:00.000Z"
    },
    {
      id: "req-004",
      organizationId: "org-acme-media",
      title: "Customer Story: Apex Health",
      requesterName: "Marcus K.",
      requesterId: "usr_48291",
      currentStage: RequestStage.ASSIGN,
      assignedTeam: "Team Alpha",
      status: RequestStatus.PRIORITIZED,
      createdAt: "2026-08-15T08:00:00.000Z",
      updatedAt: "2026-08-19T11:30:00.000Z"
    },
    {
      id: "req-005",
      organizationId: "org-acme-media",
      title: "Tutorial Series: Motion Basics",
      requesterName: "Rachel T.",
      requesterId: "usr_58201",
      currentStage: RequestStage.ASSIGN,
      assignedTeam: "Team Bravo",
      status: RequestStatus.COMPLETED,
      createdAt: "2026-08-10T14:00:00.000Z",
      updatedAt: "2026-08-18T17:00:00.000Z"
    }
  ],
  mediaProjects: [
    {
      id: "proj-001",
      organizationId: "org-acme-media",
      title: "Product Launch Video",
      thumbnailUrl: "https://images.unsplash.com/photo-1536240478700-b869070f9279?auto=format&fit=crop&w=800&q=80",
      videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
      phases: [
        { phase: ProjectPhaseType.SCRIPTING, percentage: 75 },
        { phase: ProjectPhaseType.EDITING, percentage: 30 }
      ],
      assignedTeam: "Team Bravo",
      dueDate: "2026-11-15T00:00:00.000Z",
      lastUpdated: "2026-08-20T12:00:00.000Z",
      createdAt: "2026-08-01T10:00:00.000Z",
      isPublic: true,
      allowedViewers: [],
      createdById: "usr_admin_01"
    },
    {
      id: "proj-002",
      organizationId: "org-acme-media",
      title: "Executive Keynote Highlights",
      thumbnailUrl: "https://images.unsplash.com/photo-1511578314322-379afb476865?auto=format&fit=crop&w=800&q=80",
      videoUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
      phases: [
        { phase: ProjectPhaseType.FILMING, percentage: 100 },
        { phase: ProjectPhaseType.EDITING, percentage: 65 }
      ],
      assignedTeam: "Team Alpha",
      dueDate: "2026-09-30T00:00:00.000Z",
      lastUpdated: "2026-08-20T09:15:00.000Z",
      createdAt: "2026-08-05T14:30:00.000Z",
      isPublic: false,
      allowedViewers: ["marcus.k@acme.local", "dev@localhost.local", "haloandrei@gmail.com"],
      createdById: "usr_admin_01"
    },
    {
      id: "proj-003",
      organizationId: "org-acme-media",
      title: "Social Campaign: Summer Drift",
      thumbnailUrl: "https://images.unsplash.com/photo-1492691527719-9d1e07e534b4?auto=format&fit=crop&w=800&q=80",
      phases: [
        { phase: ProjectPhaseType.ANIMATION, percentage: 90 },
        { phase: ProjectPhaseType.REVIEW, percentage: 45 }
      ],
      assignedTeam: "Team Charlie",
      dueDate: "2026-10-10T00:00:00.000Z",
      lastUpdated: "2026-08-19T18:00:00.000Z",
      createdAt: "2026-08-08T11:20:00.000Z",
      isPublic: true,
      allowedViewers: [],
      createdById: "usr_admin_01"
    },
    {
      id: "proj-004",
      organizationId: "org-acme-media",
      title: "Hardware Teardown 4K",
      thumbnailUrl: "https://images.unsplash.com/photo-1550745165-9bc0b252726f?auto=format&fit=crop&w=800&q=80",
      phases: [
        { phase: ProjectPhaseType.PLANNING, percentage: 100 },
        { phase: ProjectPhaseType.FILMING, percentage: 80 }
      ],
      assignedTeam: "Team Alpha",
      dueDate: "2026-12-01T00:00:00.000Z",
      lastUpdated: "2026-08-18T16:30:00.000Z",
      createdAt: "2026-08-12T09:00:00.000Z",
      isPublic: true,
      allowedViewers: [],
      createdById: "usr_admin_01"
    },
    {
      id: "proj-005",
      organizationId: "org-acme-media",
      title: "Brand Reimagining Reel",
      thumbnailUrl: "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80",
      phases: [
        { phase: ProjectPhaseType.SCRIPTING, percentage: 100 },
        { phase: ProjectPhaseType.ANIMATION, percentage: 30 }
      ],
      assignedTeam: "Team Bravo",
      dueDate: "2026-11-01T00:00:00.000Z",
      lastUpdated: "2026-08-17T13:45:00.000Z",
      createdAt: "2026-08-14T10:00:00.000Z",
      isPublic: false,
      allowedViewers: ["dev@localhost.local", "haloandrei@gmail.com"],
      createdById: "usr_admin_01"
    },
    {
      id: "proj-006",
      organizationId: "org-acme-media",
      title: "Customer Interview: Bolt AI",
      thumbnailUrl: "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=800&q=80",
      phases: [
        { phase: ProjectPhaseType.REVIEW, percentage: 85 }
      ],
      assignedTeam: "Team Charlie",
      dueDate: "2026-10-25T00:00:00.000Z",
      lastUpdated: "2026-08-20T11:10:00.000Z",
      createdAt: "2026-08-15T15:00:00.000Z",
      isPublic: true,
      allowedViewers: [],
      createdById: "usr_admin_01"
    }
  ],
  notifications: [
    {
      id: "notif-001",
      organizationId: "org-acme-media",
      title: "Request Stage Updated",
      message: "Q1 Marketing Video Script reached Brief stage.",
      type: "request",
      read: false,
      createdAt: "2026-08-20T10:00:00.000Z"
    },
    {
      id: "notif-002",
      organizationId: "org-acme-media",
      title: "Project Progress",
      message: "Product Launch Video reached 75% in Scripting.",
      type: "project",
      read: true,
      createdAt: "2026-08-19T14:00:00.000Z"
    }
  ],
  pipelineRuns: [],
  gpuQueue: [],
  devDriveFolders: [
    {
      id: "folder-vision-ai-studio",
      name: "Vision AI Studio",
      parentId: null,
      createdAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-11-20T09:00:00.000Z"
    },
    {
      id: "folder-campaign-assets",
      name: "Campaign Assets",
      parentId: "folder-vision-ai-studio",
      createdAt: "2026-11-21T10:00:00.000Z",
      updatedAt: "2026-11-21T10:00:00.000Z"
    }
  ],
  devDriveFiles: [
    {
      id: "11111111-1111-4111-8111-111111111001",
      folderId: "folder-vision-ai-studio",
      filename: "creator-walkthrough-portrait-9x16.mp4",
      description: "Vertical creator presenter walkthrough (9:16)",
      mimeType: "video/mp4",
      sizeBytes: 4_820_112,
      createdAt: "2026-11-24T11:00:00.000Z",
      kind: "video",
      orientation: "portrait",
      width: 480,
      height: 832,
      durationSeconds: 8,
      streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
      posterUrl: "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=540&h=960&q=80",
      thumbnailUrl: "https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=540&h=960&q=80"
    },
    {
      id: "11111111-1111-4111-8111-111111111002",
      folderId: "folder-vision-ai-studio",
      filename: "product-showcase-landscape-16x9.mp4",
      description: "Studio desk wide showcase (16:9)",
      mimeType: "video/mp4",
      sizeBytes: 7_940_224,
      createdAt: "2026-11-24T12:30:00.000Z",
      kind: "video",
      orientation: "landscape",
      width: 832,
      height: 480,
      durationSeconds: 12,
      streamUrl: "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
      posterUrl: "https://images.unsplash.com/photo-1536240478700-b869070f9279?auto=format&fit=crop&w=960&h=540&q=80",
      thumbnailUrl: "https://images.unsplash.com/photo-1536240478700-b869070f9279?auto=format&fit=crop&w=960&h=540&q=80"
    },
    {
      id: "11111111-1111-4111-8111-111111111003",
      folderId: "folder-vision-ai-studio",
      filename: "target-avatar-studio-portrait.png",
      description: "Target presenter avatar reference",
      mimeType: "image/png",
      sizeBytes: 1_240_512,
      createdAt: "2026-11-25T09:15:00.000Z",
      kind: "image",
      orientation: "portrait",
      width: 576,
      height: 1024,
      streamUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=576&h=1024&q=80",
      posterUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=576&h=1024&q=80",
      thumbnailUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=576&h=1024&q=80"
    },
    {
      id: "11111111-1111-4111-8111-111111111004",
      folderId: "folder-vision-ai-studio",
      filename: "minimal-studio-bg-landscape.png",
      description: "Warm minimal studio background plate",
      mimeType: "image/png",
      sizeBytes: 1_520_880,
      createdAt: "2026-11-25T09:20:00.000Z",
      kind: "image",
      orientation: "landscape",
      width: 1024,
      height: 576,
      streamUrl: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1024&h=576&q=80",
      posterUrl: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1024&h=576&q=80",
      thumbnailUrl: "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1024&h=576&q=80"
    }
  ]
};
