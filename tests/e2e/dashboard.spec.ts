import { expect, test } from "@playwright/test";

test("renders Vision AI 3-pane dashboard, manages content requests, and checks radial progress", async ({ page }) => {
  await page.goto("/");

  // Verify Header and Branding
  await expect(page.getByText("Vision AI").first()).toBeVisible();
  await expect(page.locator(".header-tabs").getByRole("button", { name: "Dashboard" })).toBeVisible();
  await expect(page.locator(".header-tabs").getByRole("button", { name: "Projects" })).toBeVisible();
  await expect(page.locator(".header-tabs").getByRole("button", { name: "Requests" })).toBeVisible();

  // Verify Queued Content Requests Sidebar (Left Column)
  await expect(page.getByText("Queued Content Requests")).toBeVisible();
  await expect(page.getByText("Q1 Marketing Video Script")).toBeVisible();
  await expect(page.getByText("Production Team: Team Alpha").first()).toBeVisible();

  // Verify Media Projects Grid (Main Content Area)
  await expect(page.getByRole("heading", { name: "Media Projects" })).toBeVisible();
  await expect(page.getByText("Product Launch Video").first()).toBeVisible();

  // Open New Project Modal — only title and optional OAIFLow cover control
  await page.getByRole("button", { name: "New Project" }).first().click();
  await expect(page.locator(".modal-dialog")).toContainText("New Media Project");
  await expect(page.getByRole("button", { name: "Upload file" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose from OAIFLow" })).toBeVisible();
  await expect(page.locator(".modal-dialog")).not.toContainText("Phase Progress Metrics");
  await page.locator("input.form-input").first().fill("E2E Test Commercial Reel");
  await page.getByRole("button", { name: "Choose from OAIFLow" }).click();
  await expect(page.locator(".oaiflow-picker-dialog")).toBeVisible();
  await page.locator(".oaiflow-picker-dialog .drive-media-stage").first().click();
  await expect(page.locator(".oaiflow-cover-preview")).toBeVisible();
  await page.getByRole("button", { name: "Create Project" }).click();

  // Verify created project card is visible
  const createdCard = page.locator(".project-card").filter({ hasText: "E2E Test Commercial Reel" });
  await expect(createdCard).toBeVisible();
});

test("pipeline opens the OAIFLow picker on demand and links generated files on the task", async ({ page }) => {
  let folderReads = 0;
  page.on("request", (req) => { if (new URL(req.url()).pathname === "/api/v1/drive/files") folderReads++; });
  await page.goto("/?tab=pipeline");
  await expect(page.getByRole("heading", { name: "Pipeline inputs" })).toBeVisible();
  await expect(page.locator(".drive-library-pane .drive-media-card")).toHaveCount(0);
  expect(folderReads).toBe(0);
  const picker = page.getByRole("button", { name: "Choose from OAIFLow" });
  await picker.click();
  const portrait = page.locator('.oaiflow-picker-dialog .drive-media-card[data-kind="video"][data-orientation="portrait"]').first();
  await portrait.hover();
  await expect(portrait).toHaveAttribute("data-previewing", "true");
  await portrait.locator(".select-check-btn").click();
  await picker.click();
  await page.locator('.oaiflow-picker-dialog .drive-media-card[data-kind="video"][data-orientation="landscape"]').first().locator(".select-check-btn").click();
  await expect(page.locator(".selection-summary-bar")).toContainText("2 selected");
  await page.getByRole("button", { name: /Skip Extraction/ }).click();
  await expect(page.getByRole("heading", { name: /Step 2 · Asset Prep/ })).toBeVisible();
  await page.getByRole("button", { name: /Generate Avatar \(FLUX\.2\)/ }).click();
  const row = page.locator(".queue-job-row").filter({ hasText: "flux2-klein-4b" }).first();
  await expect(row.getByRole("link", { name: "Generated file" })).toHaveAttribute("href", /\/api\/v1\/drive\/files\//);
});

test("project dashboard exposes each stage preview", async ({ page, request }) => {
  const project = await request.post("/api/v1/media-projects", { data: { title: "Dashboard preview check" } });
  const { id } = await project.json();
  const created = await request.post("/api/v1/pipeline/runs", { data: { projectId: id, title: "Preview run", sourceFileIds: ["source"] } });
  const { run } = await created.json();
  await request.patch(`/api/v1/pipeline/runs/${run.id}`, { data: { artifacts: {
    maskFileId: "mask", poseFileId: "pose", faceFileId: "face", avatarFileId: "avatar", backgroundFileId: "background",
    backgroundVideoFileId: "scene", generatedVideoFileId: "replacement",
    audioFileId: "narration", lipSyncedVideoFileId: "synced", finalVideoFileId: "final",
  } } });
  await page.goto(`/?tab=projects&projectId=${id}`);
  await expect(page.getByRole("heading", { name: "Dashboard preview check" })).toBeVisible();
  for (const label of ["Source video", "Silhouette", "Pose", "Facial motion", "Source scene", "Replacement video", "Lip-synced video", "Final video"]) {
    await expect(page.locator(`video[aria-label="${label}"]`)).toHaveAttribute("controls", "");
  }
  await expect(page.locator('audio[aria-label="Narration"]')).toHaveAttribute("controls", "");
  await expect(page.getByRole("img", { name: "Avatar" })).toBeAttached();
  await expect(page.getByRole("img", { name: "Background" })).toBeAttached();
});

test("Step 3 toggles Google Flow / Veo API and mobile layout fits without overflow with working Sign Out", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?tab=pipeline");

  // Header must not overflow horizontally on 375px mobile viewport
  const overflow = await page.locator(".top-header").evaluate((header) => {
    return header.scrollWidth - header.clientWidth;
  });
  expect(overflow).toBeLessThanOrEqual(1);

  // Mobile bottom nav is visible
  const mobileNav = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(mobileNav).toBeVisible();

  // Navigate to Step 3 and toggle Google Flow / Veo API
  await page.getByRole("button", { name: /04.*Video Generator/ }).click();
  const googleToggle = page.getByRole("button", { name: /Google Flow \/ Veo API/ });
  await expect(googleToggle).toBeVisible();
  await googleToggle.click();
  await expect(page.getByText("Google AI Studio / Gemini API Key")).toBeVisible();
  await expect(page.getByRole("button", { name: /Generate with Google Flow \(Veo\)/ })).toBeVisible();

  // Account menu button is visible inside mobile viewport and exposes Switch Account & Sign Out
  const accountBtn = page.getByRole("button", { name: "Account menu" });
  await expect(accountBtn).toBeVisible();
  const box = await accountBtn.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);

  await accountBtn.click();
  await expect(page.getByRole("button", { name: "Switch Account" })).toBeVisible();
  const signOutBtn = page.getByRole("button", { name: "Sign Out" });
  await expect(signOutBtn).toBeVisible();
  await signOutBtn.click();

  await expect(page.getByRole("link", { name: "Sign in / Choose Google Account" })).toBeVisible();
});

test("clicking project step pills jumps straight to that project's pipeline step and mobile exposes full actions", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");

  // Mobile header Quick actions menu offers more than just project creation
  const quickActionsBtn = page.getByRole("button", { name: "Quick actions" });
  await expect(quickActionsBtn).toBeVisible();
  await quickActionsBtn.click();
  await expect(page.getByRole("button", { name: "New Content Request" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open AI Pipeline & Upload Media" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create New Organization" })).toBeVisible();

  // Create a new project from the mobile menu
  await page.getByRole("button", { name: "New Media Project" }).click();
  await page.locator("input.form-input").first().fill("Mobile Pill Pipeline Test");
  await page.getByRole("button", { name: "Create Project" }).click();

  // Created project card appears at top of mobile Home with clickable pipeline step pills
  const card = page.locator(".project-card").filter({ hasText: "Mobile Pill Pipeline Test" });
  await expect(card).toBeVisible();
  const step3Pill = card.getByRole("button", { name: "04 Replace" });
  await expect(step3Pill).toBeVisible();

  // Clicking '04 Replace' pill jumps straight into Step 3 of that exact project's pipeline
  await step3Pill.click();
  await expect(page.getByRole("heading", { name: /Step 4 · Video Replacement/ })).toBeVisible();
  const activeProjectPill = page.locator(".project-pipeline-pill.active");
  await expect(activeProjectPill).toContainText("Mobile Pill Pipeline Test");
});

test("pipeline stages fit a narrow phone and keep the saved narration", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/?tab=pipeline");
  for (const stage of ["Extraction", "Asset Prep", "Video Generator", "Narration Script", "Audio & Lip Sync", "Post Processing", "Public Sentiment"]) {
    await page.locator(".pipeline-stepper-nav").getByRole("button", { name: new RegExp(stage) }).click();
    if (stage === "Video Generator") {
      await page.getByRole("button", { name: /Google Flow \/ Veo API/ }).click();
    }
    for (const selector of [".pipeline-container", ".pipeline-workspace-grid", ".pipeline-wizard-pane"]) {
      const overflow = await page.locator(selector).evaluate(element => element.scrollWidth - element.clientWidth);
      expect(overflow, `${stage} ${selector}`).toBeLessThanOrEqual(1);
    }
  }
  await expect(page.locator(".sentiment-personas > li")).toHaveCount(40);
  await expect(page.getByRole("heading", { name: "Retired veteran and local history volunteer" })).toBeVisible();
  await page.locator(".pipeline-stepper-nav").getByRole("button", { name: /Narration Script/ }).click();
  await page.getByLabel("Dialogue script").fill("Here is a short test script.");
  await page.getByRole("button", { name: "Save script and continue" }).click();
  await expect(page.getByRole("heading", { name: /Video Replacement/ })).toBeVisible();
  await page.reload();
  await page.locator(".pipeline-stepper-nav").getByRole("button", { name: /Narration Script/ }).click();
  await expect(page.getByLabel("Dialogue script")).toHaveValue("Here is a short test script.");
});
