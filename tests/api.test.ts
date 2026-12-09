import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../server/app.ts";
import { JsonStore } from "../server/store.ts";
import { ProjectPhaseType, RequestStage, RequestStatus } from "../src/types.ts";

let testDirectory: string;
let app: Awaited<ReturnType<typeof createApp>>;
const originalBypass = process.env.DEV_BYPASS_AUTH;

beforeAll(async () => {
  process.env.DEV_BYPASS_AUTH = "true";
  testDirectory = await mkdtemp(join(tmpdir(), "vision-ai-test-"));
  app = await createApp(new JsonStore(join(testDirectory, "store.json")));
});

afterAll(async () => {
  await rm(testDirectory, { recursive: true, force: true });
  if (originalBypass === undefined) delete process.env.DEV_BYPASS_AUTH;
  else process.env.DEV_BYPASS_AUTH = originalBypass;
});

describe("Vision AI API - Content Requests", () => {
  it("returns queued content requests with total count", async () => {
    const response = await request(app).get("/api/v1/content-requests").expect(200);
    expect(response.body.data).toBeDefined();
    expect(response.body.total).toBeGreaterThan(0);
    expect(response.body.data.length).toBe(response.body.total);
  });

  it("filters content requests by status", async () => {
    const response = await request(app)
      .get(`/api/v1/content-requests?status=${RequestStatus.AWAITING_APPROVAL}`)
      .expect(200);
    expect(response.body.data.every((r: any) => r.status === RequestStatus.AWAITING_APPROVAL)).toBe(true);
  });

  it("creates a new content request according to API contract", async () => {
    const newReq = {
      title: "Q1 Marketing Video Script",
      requesterName: "Sarah J.",
      requesterId: "usr_10293",
      currentStage: RequestStage.BRIEF,
      assignedTeam: "Team Alpha",
      status: RequestStatus.AWAITING_APPROVAL
    };
    const response = await request(app)
      .post("/api/v1/content-requests")
      .send(newReq)
      .expect(201);

    expect(response.body.id).toBeDefined();
    expect(response.body.title).toBe("Q1 Marketing Video Script");
    expect(response.body.currentStage).toBe(RequestStage.BRIEF);
    expect(response.body.assignedTeam).toBe("Team Alpha");
  });

  it("patches a content request stage and status", async () => {
    const response = await request(app)
      .patch("/api/v1/content-requests/req-001")
      .send({
        currentStage: RequestStage.REVIEW,
        status: RequestStatus.IN_REVISION
      })
      .expect(200);

    expect(response.body.currentStage).toBe(RequestStage.REVIEW);
    expect(response.body.status).toBe(RequestStatus.IN_REVISION);
  });

  it("deletes a content request", async () => {
    // Create temporary request
    const created = await request(app)
      .post("/api/v1/content-requests")
      .send({
        title: "Temporary Script to Delete",
        requesterName: "Temp User",
        requesterId: "usr_999",
        currentStage: RequestStage.BRIEF,
        assignedTeam: "Team Alpha",
        status: RequestStatus.AWAITING_APPROVAL
      })
      .expect(201);

    await request(app).delete(`/api/v1/content-requests/${created.body.id}`).expect(204);
  });
});

describe("Vision AI API - Media Projects", () => {
  it("returns media projects list with pagination and radial phases", async () => {
    const response = await request(app).get("/api/v1/media-projects").expect(200);
    expect(response.body.data).toBeDefined();
    expect(response.body.total).toBeGreaterThan(0);
    expect(response.body.data[0].phases).toBeInstanceOf(Array);
    expect(response.body.data[0].phases[0]).toHaveProperty("phase");
    expect(response.body.data[0].phases[0]).toHaveProperty("percentage");
  });

  it("creates a new media project with just a title and optional cover", async () => {
    const response = await request(app)
      .post("/api/v1/media-projects")
      .send({ title: "Minimal Title Only Project" })
      .expect(201);

    expect(response.body.id).toBeDefined();
    expect(response.body.title).toBe("Minimal Title Only Project");
    expect(response.body.thumbnailUrl).toBe("");
    expect(response.body.phases).toHaveLength(1);
  });

  it("creates a new media project according to API contract", async () => {
    const newProject = {
      title: "Product Launch Video",
      thumbnailUrl: "https://cdn.vision-ai.app/thumbs/prod-launch.jpg",
      phases: [{ phase: ProjectPhaseType.SCRIPTING, percentage: 75 }],
      assignedTeam: "Team Bravo",
      dueDate: "2026-11-15T00:00:00.000Z",
      isPublic: true
    };
    const response = await request(app)
      .post("/api/v1/media-projects")
      .send(newProject)
      .expect(201);

    expect(response.body.id).toBeDefined();
    expect(response.body.title).toBe("Product Launch Video");
    expect(response.body.phases).toEqual([{ phase: "Scripting", percentage: 75 }]);
  });

  it("updates a media project via PUT", async () => {
    const replacement = {
      title: "Product Launch Video 2.0",
      thumbnailUrl: "https://cdn.vision-ai.app/thumbs/prod-launch-v2.jpg",
      phases: [
        { phase: ProjectPhaseType.SCRIPTING, percentage: 100 },
        { phase: ProjectPhaseType.FILMING, percentage: 50 }
      ],
      assignedTeam: "Team Bravo",
      dueDate: "2026-12-01T00:00:00.000Z",
      isPublic: true
    };

    const response = await request(app)
      .put("/api/v1/media-projects/proj-001")
      .send(replacement)
      .expect(200);

    expect(response.body.title).toBe("Product Launch Video 2.0");
    expect(response.body.phases).toHaveLength(2);
  });

  it("updates media project progress via PATCH /progress", async () => {
    const response = await request(app)
      .patch("/api/v1/media-projects/proj-001/progress")
      .send({
        phases: [{ phase: ProjectPhaseType.EDITING, percentage: 30 }]
      })
      .expect(200);

    expect(response.body.phases).toEqual([{ phase: "Editing", percentage: 30 }]);
  });

  it("deletes a media project via DELETE", async () => {
    const created = await request(app)
      .post("/api/v1/media-projects")
      .send({
        title: "Delete Me Video",
        thumbnailUrl: "https://example.com/thumb.jpg",
        phases: [{ phase: ProjectPhaseType.SCRIPTING, percentage: 10 }],
        assignedTeam: "Team Charlie",
        dueDate: "2026-12-25T00:00:00.000Z"
      })
      .expect(201);

    await request(app).delete(`/api/v1/media-projects/${created.body.id}`).expect(204);
  });
});

describe("Organizations, Roles & Private Project Permissions", () => {
  it("allows creating an organization and assigns creator as admin", async () => {
    const response = await request(app)
      .post("/api/v1/organizations")
      .send({
        name: "Studio Velocity",
        defaultRole: "associate"
      })
      .expect(201);

    expect(response.body.name).toBe("Studio Velocity");
    expect(response.body.inviteCode).toBeDefined();
    expect(response.body.id).toMatch(/^org-/);
  });

  it("enforces role permissions and private project access for viewers", async () => {
    const previousBypass = process.env.DEV_BYPASS_AUTH;
    const previousVerifyUrl = process.env.AUTH_VERIFY_URL;
    const previousAdminEmails = process.env.ADMIN_EMAILS;
    const originalFetch = globalThis.fetch;

    process.env.DEV_BYPASS_AUTH = "false";
    process.env.AUTH_VERIFY_URL = "https://identity.test/v1/me";
    process.env.ADMIN_EMAILS = "admin@example.com";

    // Mock a viewer user
    globalThis.fetch = async (_url, init) =>
      new Response(
        JSON.stringify(new Headers(init?.headers).get("cookie")?.endsWith("=owner_token") ? {
          id: "usr_haloandrei",
          email: "admin@example.com",
          displayName: "Project Owner",
        } : {
          id: "viewer-usr-77",
          email: "guest.viewer@external.com",
          handle: "guestviewer",
          displayName: "Guest Viewer"
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );

    const directory = await mkdtemp(join(tmpdir(), "vision-ai-role-test-"));
    try {
      const roleStore = new JsonStore(join(directory, "store.json"));
      await roleStore.init();
      await roleStore.update((draft) => {
        draft.members.push({
          organizationId: "org-acme-media",
          userId: "viewer-usr-77",
          userEmail: "guest.viewer@external.com",
          userName: "Guest Viewer",
          role: "viewer",
          joinedAt: new Date().toISOString()
        });
        const privateProject = draft.mediaProjects.find((project) => !project.isPublic)!;
        draft.pipelineRuns.push({
          id: "pipe-private-output", organizationId: privateProject.organizationId, projectId: privateProject.id,
          title: "Private replacement", folderId: "", folderName: "Vision AI Studio", orientation: "portrait",
          sourceFileIds: ["private-source"], importedMedia: { "private-source": { filename: "source.mp4", mimeType: "video/mp4" } },
          artifacts: {}, steps: { extract: "pending", asset_prep: "pending", video_gen: "pending", lipsync: "pending", postprocess: "pending" },
          jobs: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
        });
      });
      const localMedia = join(directory, "pipeline-media", "pipe-private-output");
      await mkdir(localMedia, { recursive: true });
      await writeFile(join(localMedia, "private-source"), Buffer.from("0123456789"));
      const roleApp = await createApp(roleStore);

      // Viewer can get public projects
      const projectsRes = await request(roleApp)
        .get("/api/v1/media-projects")
        .set("Cookie", "oaiflow_access_token=valid_token")
        .expect(200);

      // Private projects that do NOT include guest.viewer@external.com should be hidden
      const privateProjects = projectsRes.body.data.filter((p: any) => !p.isPublic);
      expect(privateProjects.length).toBe(0);
      const mediaPath = "/api/v1/pipeline/runs/pipe-private-output/media/private-source";
      await request(roleApp).get(mediaPath).expect(401);
      await request(roleApp).get(mediaPath).set("Cookie", "oaiflow_access_token=valid_token").expect(404);
      const guestRuns = await request(roleApp).get("/api/v1/pipeline/runs").set("Cookie", "oaiflow_access_token=valid_token").expect(200);
      expect(guestRuns.body.runs.map((run: { id: string }) => run.id)).not.toContain("pipe-private-output");
      const part = await request(roleApp).get(mediaPath).set("Cookie", "oaiflow_access_token=owner_token")
        .set("Range", "bytes=2-5").expect(206).expect("Content-Type", "video/mp4").expect("Content-Range", "bytes 2-5/10");
      expect(part.body).toEqual(Buffer.from("2345"));

      // Viewer cannot create a project (403 Forbidden)
      const createRes = await request(roleApp)
        .post("/api/v1/media-projects")
        .set("Cookie", "oaiflow_access_token=valid_token")
        .send({
          title: "Unauthorized Project",
          thumbnailUrl: "https://example.com/thumb.jpg",
          phases: [{ phase: ProjectPhaseType.SCRIPTING, percentage: 50 }],
          assignedTeam: "Team Alpha",
          dueDate: "2026-12-01T00:00:00.000Z"
        })
        .expect(403);

      expect(createRes.body.error.code).toBe("FORBIDDEN");
    } finally {
      globalThis.fetch = originalFetch;
      if (previousBypass === undefined) delete process.env.DEV_BYPASS_AUTH;
      else process.env.DEV_BYPASS_AUTH = previousBypass;
      if (previousVerifyUrl === undefined) delete process.env.AUTH_VERIFY_URL;
      else process.env.AUTH_VERIFY_URL = previousVerifyUrl;
      if (previousAdminEmails === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = previousAdminEmails;
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("OAIFLow Drive Media Library & 5-Step InfoelAI Pipeline", () => {
  it("lists designated Drive folder, uploads media, and executes optional pipeline steps", async () => {
    const foldersRes = await request(app).get("/api/v1/drive/folders").expect(200);
    expect(foldersRes.body.designatedFolder.name).toBe("Vision AI Studio");

    const filesRes = await request(app)
      .get(`/api/v1/drive/files?folderId=${foldersRes.body.designatedFolder.id}`)
      .expect(200);
    expect(filesRes.body.files.length).toBeGreaterThanOrEqual(2);
    expect(filesRes.body.files.some((f: any) => f.orientation === "portrait")).toBe(true);
    expect(filesRes.body.files.some((f: any) => f.orientation === "landscape")).toBe(true);

    const uploadRes = await request(app)
      .post(`/api/v1/drive/upload?filename=clip-9x16-portrait.mp4&contentType=video/mp4&folderId=${foldersRes.body.designatedFolder.id}`)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from("fake-mp4-bytes"))
      .expect(201);
    expect(uploadRes.body.file.orientation).toBe("portrait");

    const modelsRes = await request(app).get("/api/v1/pipeline/models").expect(200);
    const modelIds = modelsRes.body.models.map((m: any) => m.id);
    expect(modelIds).toContain("depth-anything-3");
    expect(modelIds).toContain("sam3");
    expect(modelIds).toContain("flux2-klein-4b");
    expect(modelIds).toContain("wan2.2-vace-14b");
    expect(modelIds).toContain("wan2.2-animate-14b");
    expect(modelIds).toContain("infinitetalk");
    expect(modelIds).toContain("gimm-vfi");
    expect(modelIds).toContain("seedvr2");

    const runRes = await request(app)
      .post("/api/v1/pipeline/runs")
      .send({
        title: "Campaign Launch Pipeline",
        orientation: "portrait",
        sourceFileIds: [uploadRes.body.file.id],
      })
      .expect(201);
    const runId = runRes.body.run.id;

    // Skip step 1 optionally, run step 2 FLUX asset prep, then step 3 WAN VACE
    const skipRes = await request(app)
      .patch(`/api/v1/pipeline/runs/${runId}`)
      .send({ stepStates: { extract: "skipped" } })
      .expect(200);
    expect(skipRes.body.run.steps.extract).toBe("skipped");

    const fluxRes = await request(app)
      .post(`/api/v1/pipeline/runs/${runId}/execute`)
      .send({
        step: "asset_prep",
        model: "flux2-klein-4b",
        assetRole: "avatar",
        prompt: "Studio presenter avatar",
      })
      .expect(202);
    expect(fluxRes.body.run.steps.asset_prep).toBe("ready");
    expect(fluxRes.body.run.artifacts.avatarFileId).toBeTruthy();

    const wanRes = await request(app)
      .post(`/api/v1/pipeline/runs/${runId}/execute`)
      .send({
        step: "video_gen",
        model: "wan2.2-vace-14b",
        prompt: "Presenter talking smoothly",
        durationSeconds: 5,
      })
      .expect(202);
    expect(wanRes.body.run.steps.video_gen).toBe("ready");
    expect(wanRes.body.run.artifacts.generatedVideoFileId).toBeTruthy();
  });

  it("enforces allowed quota for haloandrei@gmail.com and ioana.moldovan320@gmail.com, auto-recovers cross-user folder_not_found, and supports logout", async () => {
    const prevBypass = process.env.DEV_BYPASS_AUTH;
    const prevVerify = process.env.AUTH_VERIFY_URL;
    const prevAdmin = process.env.ADMIN_EMAILS;
    const prevQuota = process.env.ALLOWED_QUOTA_EMAILS;
    const origFetch = globalThis.fetch;

    process.env.DEV_BYPASS_AUTH = "false";
    process.env.AUTH_VERIFY_URL = "https://identity.test/v1/me";
    process.env.ADMIN_EMAILS = "haloandrei@gmail.com";
    process.env.ALLOWED_QUOTA_EMAILS = "haloandrei@gmail.com,ioana.moldovan320@gmail.com";

    let pipelineCalls = 0;
    globalThis.fetch = async (url, init) => {
      const target = String(url);
      const cookieHeader = new Headers(init?.headers).get("cookie") ?? "";
      const authHeader = new Headers(init?.headers).get("authorization") ?? "";

      if (target.endsWith("/v1/me")) {
        if (cookieHeader.includes("ioana_token")) {
          return new Response(JSON.stringify({ id: "usr_ioana", email: "ioana.moldovan320@gmail.com", displayName: "Ioana" }), { status: 200 });
        }
        if (cookieHeader.includes("halo_token")) {
          return new Response(JSON.stringify({ id: "usr_halo", email: "haloandrei@gmail.com", displayName: "Andrei" }), { status: 200 });
        }
        return new Response(JSON.stringify({ id: "usr_other", email: "other.user@example.com", displayName: "Other" }), { status: 200 });
      }
      if (target.endsWith("/v1/auth/logout")) {
        return new Response(null, { status: 204 });
      }
      if (target.endsWith("/v1/file-folders") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ folders: [{ id: "ioana-drive-folder", name: "Vision AI Studio", parentId: null, createdAt: "", updatedAt: "" }] }), { status: 200 });
      }
      if (target.endsWith("/v1/infoel-ai/pipeline")) {
        pipelineCalls++;
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (authHeader.includes("ioana_token") && body.folderId === "halo-foreign-folder") {
          return new Response(JSON.stringify({ error: "folder_not_found" }), { status: 404 });
        }
        return new Response(JSON.stringify({ id: "job-ioana-1", status: "queued", model: body.model, kind: "video" }), { status: 202 });
      }
      if (target.includes("/v1/infoel-ai/jobs/job-ioana-1")) {
        return new Response(JSON.stringify({
          id: "job-ioana-1",
          status: "ready",
          result: { fileId: "mask-1", faceFileId: "face-1", backgroundVideoFileId: "scene-1" },
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: "unexpected_url" }), { status: 500 });
    };

    const dir = await mkdtemp(join(tmpdir(), "vision-ai-quota-test-"));
    try {
      const store = new JsonStore(join(dir, "store.json"));
      await store.init();
      await store.update((draft) => {
        draft.pipelineRuns.push({
          id: "pipe-shared",
          organizationId: "org-acme-media",
          ownerUserId: "usr_halo",
          title: "Shared Studio Pipeline",
          folderId: "halo-foreign-folder",
          folderName: "Vision AI Studio",
          orientation: "portrait",
          sourceFileIds: ["uploaded-clip-1"],
          artifacts: {},
          steps: { extract: "pending", asset_prep: "pending", video_gen: "pending", lipsync: "pending", postprocess: "pending" },
          jobs: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      });
      const quotaApp = await createApp(store);

      // Non-quota user gets explicit 403 QUOTA_REQUIRED motive
      const otherSession = await request(quotaApp).get("/api/v1/session").set("Cookie", "oaiflow_access_token=other_token").expect(200);
      expect(otherSession.body.user.quotaAllowed).toBe(false);

      const deniedRes = await request(quotaApp)
        .post("/api/v1/pipeline/runs/pipe-shared/execute")
        .set("Cookie", "oaiflow_access_token=other_token")
        .send({ step: "extract", model: "sam3", sourceFileId: "uploaded-clip-1" })
        .expect(403);
      expect(deniedRes.body.error.code).toBe("QUOTA_REQUIRED");
      expect(deniedRes.body.error.message).toContain("other.user@example.com");

      // Ioana has quotaAllowed: true and auto-recovers when foreign folderId triggers folder_not_found
      const ioanaSession = await request(quotaApp).get("/api/v1/session").set("Cookie", "oaiflow_access_token=ioana_token").expect(200);
      expect(ioanaSession.body.user.quotaAllowed).toBe(true);
      expect(ioanaSession.body.user.role).toBe("associate");

      const execRes = await request(quotaApp)
        .post("/api/v1/pipeline/runs/pipe-shared/execute")
        .set("Cookie", "oaiflow_access_token=ioana_token")
        .send({ step: "extract", model: "sam3", folderId: "halo-foreign-folder", sourceFileId: "uploaded-clip-1" })
        .expect(202);
      expect(pipelineCalls).toBe(2);
      expect(execRes.body.run.folderId).toBe("ioana-drive-folder");

      // Polling extraction stores faceFileId & backgroundVideoFileId
      const pollRes = await request(quotaApp)
        .get(`/api/v1/pipeline/runs/pipe-shared/jobs/${execRes.body.job.id}`)
        .set("Cookie", "oaiflow_access_token=ioana_token")
        .expect(200);
      expect(pollRes.body.run.artifacts.faceFileId).toBe("face-1");
      expect(pollRes.body.run.artifacts.backgroundVideoFileId).toBe("scene-1");

      // Logout clears cookie
      const logoutRes = await request(quotaApp).post("/api/auth/logout").set("Cookie", "oaiflow_access_token=ioana_token").expect(200);
      expect(logoutRes.body.ok).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
      if (prevBypass === undefined) delete process.env.DEV_BYPASS_AUTH;
      else process.env.DEV_BYPASS_AUTH = prevBypass;
      if (prevVerify === undefined) delete process.env.AUTH_VERIFY_URL;
      else process.env.AUTH_VERIFY_URL = prevVerify;
      if (prevAdmin === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevAdmin;
      if (prevQuota === undefined) delete process.env.ALLOWED_QUOTA_EMAILS;
      else process.env.ALLOWED_QUOTA_EMAILS = prevQuota;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("executes and polls Google Flow (Veo 3.1) video replacement jobs via Gemini API", async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.includes(":predictLongRunning")) {
        return new Response(JSON.stringify({ name: "models/veo-3.1-generate-preview/operations/op-veo-99" }), { status: 200 });
      }
      if (target.includes("/operations/op-veo-99")) {
        return new Response(JSON.stringify({
          name: "models/veo-3.1-generate-preview/operations/op-veo-99",
          done: true,
          response: {
            generateVideoResponse: {
              generatedSamples: [{ video: { uri: "https://generativelanguage.googleapis.com/v1beta/files/vid99:download?alt=media" } }],
            },
          },
        }), { status: 200 });
      }
      if (target.includes("/files/vid99:download")) {
        return new Response(Buffer.from("veo-mp4-video-bytes"), { status: 200, headers: { "Content-Type": "video/mp4" } });
      }
      return new Response("not found", { status: 404 });
    };

    try {
      const cfgSave = await request(app)
        .put("/api/v1/pipeline/google-flow-config")
        .send({ apiKey: "AIzaSyTestGoogleFlowKey12345" })
        .expect(200);
      expect(cfgSave.body.configured).toBe(true);
      expect(cfgSave.body.maskedKey).toBe("AIza••••2345");

      const runCreated = await request(app)
        .post("/api/v1/pipeline/runs")
        .send({ title: "Veo Replacement Run", orientation: "portrait" })
        .expect(201);
      const runId = runCreated.body.run.id;

      const execVeo = await request(app)
        .post(`/api/v1/pipeline/runs/${runId}/execute`)
        .send({
          step: "video_gen",
          provider: "google_flow",
          model: "veo-3.1-generate-preview",
          prompt: "Cinematic presenter replacement in studio",
          durationSeconds: 8,
        })
        .expect(202);
      expect(execVeo.body.job.provider).toBe("google_flow");
      expect(execVeo.body.job.status).toBe("running");

      const pollVeo = await request(app)
        .get(`/api/v1/pipeline/runs/${runId}/jobs/${execVeo.body.job.id}`)
        .expect(200);
      expect(pollVeo.body.job.status).toBe("ready");
      expect(pollVeo.body.run.artifacts.generatedVideoFileId).toBeTruthy();

      // Stream the stored Veo replacement video directly
      const mediaId = pollVeo.body.run.artifacts.generatedVideoFileId;
      const streamed = await request(app).get(`/api/v1/pipeline/runs/${runId}/media/${mediaId}`).expect(200);
      expect(Buffer.from(streamed.body).toString()).toBe("veo-mp4-video-bytes");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("queues Vision AI jobs while InfoelAI GPU is busy with Codex, reports unified FIFO order, supports cancel, and auto-dispatches when GPU frees", async () => {
    const prevBypass = process.env.DEV_BYPASS_AUTH;
    const prevVerify = process.env.AUTH_VERIFY_URL;
    const prevAdmin = process.env.ADMIN_EMAILS;
    const prevQuota = process.env.ALLOWED_QUOTA_EMAILS;
    const prevQueueUrl = process.env.INFOEL_GPU_QUEUE_URL;
    const origFetch = globalThis.fetch;

    process.env.DEV_BYPASS_AUTH = "false";
    process.env.AUTH_VERIFY_URL = "https://identity.test/v1/me";
    process.env.ADMIN_EMAILS = "haloandrei@gmail.com";
    process.env.ALLOWED_QUOTA_EMAILS = "haloandrei@gmail.com,ioana.moldovan320@gmail.com";
    process.env.INFOEL_GPU_QUEUE_URL = "http://infoel-gpu.test/v1/gpu-queue";

    let codexBusy = true;
    let submittedToScheduler = 0;

    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target === "http://infoel-gpu.test/v1/gpu-queue") {
        return new Response(
          JSON.stringify(
            codexBusy
              ? {
                  gpuBusy: true,
                  active: {
                    id: "codex-1",
                    source: "codex",
                    model: "tenet-qwen4-35b-a3b-v3",
                    label: "Codex · Tenet Qwen4 35B-A3B",
                    startedAt: new Date().toISOString(),
                  },
                  waiting: [],
                  queueLength: 1,
                  updatedAt: new Date().toISOString(),
                }
              : {
                  gpuBusy: false,
                  active: null,
                  waiting: [],
                  queueLength: 0,
                  updatedAt: new Date().toISOString(),
                }
          ),
          { status: 200 }
        );
      }
      if (target.endsWith("/v1/me")) {
        return new Response(JSON.stringify({ id: "usr_halo", email: "haloandrei@gmail.com", displayName: "Andrei" }), { status: 200 });
      }
      if (target.endsWith("/v1/file-folders")) {
        return new Response(JSON.stringify({ folders: [{ id: "halo-folder", name: "Vision AI Studio", parentId: null, createdAt: "", updatedAt: "" }] }), { status: 200 });
      }
      if (target.endsWith("/v1/infoel-ai/responses")) {
        expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (body.instructions.includes("Simulate independent reactions")) {
          const { content, personas } = JSON.parse(body.input);
          expect(content).toEqual(expect.arrayContaining([
            { label: "Saved dialogue", text: "Bună ziua.", language: "ro" },
            { label: "Narration brief", text: "Introduce the clip" },
            { label: "Video prompt", text: "Show the coast." }
          ]));
          return Response.json({ output_text: JSON.stringify(personas.map(({ id }: { id: number }) => ({ id, opinion: `Reacție ${id}.` }))) });
        }
        expect(body).toMatchObject({ model: "tenet-qwen4-35b-a3b-v3", input: "Introduce the clip" });
        expect(body.instructions).toContain("Romanian");
        return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: "Bună ziua." }] }] });
      }
      if (target.endsWith("/v1/infoel-ai/pipeline")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (body.model === "dwpose") {
          return new Response(JSON.stringify({ error: "model_unavailable" }), { status: 503 });
        }
        if (body.model === "minimax-h3") {
          expect(body.prompt).toContain("Speak this dialogue in Romanian: Bună ziua.");
        }
        submittedToScheduler++;
        return new Response(JSON.stringify({ id: `remote-job-${submittedToScheduler}`, status: "queued", model: body.model, kind: "video" }), { status: 202 });
      }
      if (target.endsWith("/v1/infoel-ai/jobs/remote-job-3")) {
        return Response.json({ status: "ready", result: {
          fileId: "generated-clip", fileIds: ["generated-clip", "second-clip"], audioFileId: "narration-clip"
        } });
      }
      return new Response(JSON.stringify({ error: "unexpected" }), { status: 500 });
    };

    const dir = await mkdtemp(join(tmpdir(), "vision-ai-gpuq-test-"));
    try {
      const store = new JsonStore(join(dir, "store.json"));
      await store.init();
      await store.update((draft) => {
        draft.pipelineRuns.push({
          id: "pipe-gpuq",
          organizationId: "org-acme-media",
          ownerUserId: "usr_halo",
          title: "Unified Queue Run",
          folderId: "halo-folder",
          folderName: "Vision AI Studio",
          orientation: "portrait",
          sourceFileIds: ["clip-1"],
          artifacts: {},
          steps: { extract: "pending", asset_prep: "pending", video_gen: "pending", lipsync: "pending", postprocess: "pending" },
          jobs: [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      });
      const qApp = await createApp(store);

      const draftScript = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/narration")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ brief: "Introduce the clip", language: "ro", seconds: 5 })
        .expect(200);
      expect(draftScript.body.script).toEqual({ text: "Bună ziua.", language: "ro" });
      const savedScript = await request(qApp)
        .patch("/api/v1/pipeline/runs/pipe-gpuq")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ narration: draftScript.body.script })
        .expect(200);
      expect(savedScript.body.run.steps.narration).toBe("ready");
      expect(savedScript.body.run.narration).toEqual(draftScript.body.script);

      // Enqueue two Vision AI jobs while Codex occupies the RTX 5080
      const j1 = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/execute")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ step: "extract", model: "sam3", sourceFileId: "clip-1" })
        .expect(202);
      expect(j1.body.job.status).toBe("waiting_gpu");
      expect(submittedToScheduler).toBe(0);

      const j2 = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/execute")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ step: "video_gen", model: "minimax-h3", prompt: "Test" })
        .expect(202);
      expect(j2.body.job.status).toBe("waiting_gpu");

      // Unified queue snapshot shows Codex at position 0, then Vision AI jobs at #1 and #2
      const snap = await request(qApp)
        .get("/api/v1/pipeline/queue")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .expect(200);
      expect(snap.body.gpu.busy).toBe(true);
      expect(snap.body.gpu.activeSource).toBe("codex");
      expect(snap.body.items[0].source).toBe("codex");
      expect(snap.body.items[0].position).toBe(0);
      expect(snap.body.items[1].id).toBe(j1.body.job.id);
      expect(snap.body.items[1].position).toBe(1);
      expect(snap.body.items[2].id).toBe(j2.body.job.id);
      expect(snap.body.items[2].position).toBe(2);

      // Cancel job #2 cleanly while waiting
      await request(qApp)
        .delete(`/api/v1/pipeline/queue/${j2.body.job.id}`)
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .expect(200);

      // Codex finishes -> tick() automatically dispatches job #1 to InfoelAI scheduler!
      codexBusy = false;
      await qApp.locals.gpuQueue.tick();
      expect(submittedToScheduler).toBe(1);

      const afterSnap = await request(qApp)
        .get("/api/v1/pipeline/queue")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .expect(200);
      expect(afterSnap.body.items.some((i: any) => i.id === j1.body.job.id && i.status === "queued")).toBe(true);
      expect(afterSnap.body.items.some((i: any) => i.id === j2.body.job.id)).toBe(false);
      expect(afterSnap.body.gpu).toMatchObject({ online: true, busy: false, activeModel: null });

      const waiting = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/execute")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ step: "extract", model: "sam3", sourceFileId: "clip-1" })
        .expect(202);
      expect(waiting.body.job.status).toBe("waiting_gpu");
      await store.update((draft) => {
        const job = draft.pipelineRuns.find((run) => run.id === "pipe-gpuq")!.jobs.find((job) => job.id === j1.body.job.id)!;
        job.status = "ready";
        job.finishedAt = "2026-12-09T06:00:00.000Z";
      });

      const restartedStore = new JsonStore(store.filePath);
      await restartedStore.init();
      const restartedApp = await createApp(restartedStore);
      await restartedApp.locals.gpuQueue.tick();
      expect(restartedStore.snapshot().gpuQueue.find((entry) => entry.id === j1.body.job.id)).toMatchObject({
        status: "ready",
        finishedAt: "2026-12-09T06:00:00.000Z",
      });
      expect(submittedToScheduler).toBe(1);

      await request(restartedApp)
        .get("/api/v1/pipeline/queue")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .expect(200);
      await restartedApp.locals.gpuQueue.tick();
      expect(submittedToScheduler).toBe(2);
      expect(restartedStore.snapshot().gpuQueue.find((entry) => entry.id === waiting.body.job.id)?.status).toBe("queued");

      // An uninstalled model (model_unavailable) must fail immediately with a clear reason, not stall in waiting_gpu
      // First clear j1 from dispatched state so the queue tries dispatching dwpose right away
      await store.update((draft) => {
        draft.gpuQueue = [];
      });
      const unavail = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/execute")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ step: "extract", model: "dwpose", sourceFileId: "clip-1" })
        .expect(202);
      expect(unavail.body.job.status).toBe("failed");
      expect(unavail.body.job.error).toContain("not installed or enabled");
      const video = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/execute")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({ step: "video_gen", model: "minimax-h3", prompt: "Show the coast." })
        .expect(202);
      expect(video.body.job.status).toBe("queued");
      const completed = await request(qApp)
        .get(`/api/v1/pipeline/runs/pipe-gpuq/jobs/${video.body.job.id}`)
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .expect(200);
      expect(completed.body.job.outputs).toEqual([
        { fileId: "narration-clip", label: "Audio" },
        { fileId: "generated-clip", label: "Generated file" },
        { fileId: "second-clip", label: "Variant 2" }
      ]);
      const started = await request(qApp)
        .post("/api/v1/pipeline/runs/pipe-gpuq/sentiment")
        .set("Cookie", "oaiflow_access_token=halo_tok")
        .send({})
        .expect(202);
      expect(started.body.personas).toHaveLength(40);
      let report = started.body.sentiment;
      for (let attempt = 0; attempt < 20 && report.status === "running"; attempt++) {
        const response = await request(qApp)
          .get("/api/v1/pipeline/runs/pipe-gpuq/sentiment")
          .set("Cookie", "oaiflow_access_token=halo_tok")
          .expect(200);
        report = response.body.sentiment;
      }
      expect(report.status).toBe("ready");
      expect(report.reviews).toHaveLength(40);
      expect(report.reviews[0]).toMatchObject({
        name: "Retired veteran and local history volunteer", opinion: "Reacție 1."
      });
      expect(new Set(report.reviews.map((review: { id: number }) => review.id)).size).toBe(40);

    } finally {
      globalThis.fetch = origFetch;
      if (prevBypass === undefined) delete process.env.DEV_BYPASS_AUTH;
      else process.env.DEV_BYPASS_AUTH = prevBypass;
      if (prevVerify === undefined) delete process.env.AUTH_VERIFY_URL;
      else process.env.AUTH_VERIFY_URL = prevVerify;
      if (prevAdmin === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevAdmin;
      if (prevQuota === undefined) delete process.env.ALLOWED_QUOTA_EMAILS;
      else process.env.ALLOWED_QUOTA_EMAILS = prevQuota;
      if (prevQueueUrl === undefined) delete process.env.INFOEL_GPU_QUEUE_URL;
      else process.env.INFOEL_GPU_QUEUE_URL = prevQueueUrl;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
