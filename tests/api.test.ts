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
});
