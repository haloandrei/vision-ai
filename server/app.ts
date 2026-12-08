import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseCookie } from "cookie";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { z, ZodError } from "zod";
import {
  type ApiErrorBody,
  type ContentRequest,
  type MediaProject,
  type OrgRole,
  ProjectPhaseType,
  RequestStage,
  RequestStatus
} from "../src/types.ts";
import { AuthError, type RequestPrincipal, SharedSessionVerifier } from "./auth.ts";
import { UnifiedGpuQueueManager } from "./gpu-queue.ts";
import { PipelineServiceError, resolveOaiflowBaseUrl } from "./oaiflow-media.ts";
import { registerPipelineRoutes } from "./pipeline-routes.ts";
import { JsonStore } from "./store.ts";

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const projectPhaseSchema = z.object({
  phase: z.nativeEnum(ProjectPhaseType),
  percentage: z.number().min(0).max(100)
});

const contentRequestCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  requesterName: z.string().trim().min(1).max(100),
  requesterId: z.string().trim().min(1).max(100),
  currentStage: z.nativeEnum(RequestStage).default(RequestStage.BRIEF),
  assignedTeam: z.string().trim().min(1).max(100),
  status: z.nativeEnum(RequestStatus).default(RequestStatus.AWAITING_APPROVAL),
  organizationId: z.string().optional()
});

const contentRequestUpdateSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  requesterName: z.string().trim().min(1).max(100).optional(),
  requesterId: z.string().trim().min(1).max(100).optional(),
  currentStage: z.nativeEnum(RequestStage).optional(),
  assignedTeam: z.string().trim().min(1).max(100).optional(),
  status: z.nativeEnum(RequestStatus).optional()
});

const mediaProjectCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  thumbnailUrl: z.string().trim().max(1000).optional().default(""),
  videoUrl: z.string().trim().max(1000).optional().default(""),
  phases: z
    .array(projectPhaseSchema)
    .min(1)
    .optional()
    .default([{ phase: ProjectPhaseType.PLANNING, percentage: 0 }]),
  assignedTeam: z.string().trim().min(1).max(100).optional().default("Team Alpha"),
  dueDate: z
    .string()
    .datetime()
    .optional()
    .default(() => new Date(Date.now() + 14 * 86_400_000).toISOString()),
  isPublic: z.boolean().default(true),
  allowedViewers: z.array(z.string().trim().toLowerCase()).optional().default([]),
  organizationId: z.string().optional()
});

const mediaProjectPutSchema = z.object({
  title: z.string().trim().min(1).max(200),
  thumbnailUrl: z.string().trim().max(1000).optional().default(""),
  videoUrl: z.string().trim().max(1000).optional().default(""),
  phases: z.array(projectPhaseSchema).min(1),
  assignedTeam: z.string().trim().min(1).max(100),
  dueDate: z.string().datetime(),
  isPublic: z.boolean().default(true),
  allowedViewers: z.array(z.string().trim().toLowerCase()).optional().default([])
});

const mediaProjectProgressSchema = z.object({
  phases: z.array(projectPhaseSchema).min(1)
});

const orgCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  defaultRole: z.enum(["associate", "viewer"]).default("associate")
});

const orgInviteSchema = z.object({
  role: z.enum(["admin", "associate", "viewer"]).default("associate"),
  targetEmail: z.string().trim().email().optional()
});

const joinOrgSchema = z.object({
  code: z.string().trim().min(1)
});

const memberRoleUpdateSchema = z.object({
  role: z.enum(["admin", "associate", "viewer"])
});

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next);
  };
}

function paramString(param: string | string[] | undefined): string {
  if (Array.isArray(param)) return param[0] ?? "";
  return param ?? "";
}

function principal(res: Response): RequestPrincipal {
  return res.locals.principal as RequestPrincipal;
}

function requireRoles(...roles: OrgRole[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const userRole = principal(res).role;
    if (!roles.includes(userRole)) {
      next(new HttpError(403, "FORBIDDEN", "Your Vision AI role does not permit this operation."));
      return;
    }
    next();
  };
}

function canViewProject(project: MediaProject, user: RequestPrincipal): boolean {
  if (project.isPublic) return true;
  if (user.role === "admin" || user.role === "associate") return true;
  if (project.createdById === user.id) return true;
  const userEmail = user.email.toLowerCase();
  const userId = user.id.toLowerCase();
  const allowed = (project.allowedViewers ?? []).map((v) => v.toLowerCase());
  return allowed.includes(userEmail) || allowed.includes(userId);
}

export async function createApp(store = new JsonStore()) {
  await store.init();
  const sessionVerifier = new SharedSessionVerifier(store);
  sessionVerifier.assertProductionConfig();

  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "https:", "data:", "blob:"],
        mediaSrc: ["'self'", "https:", "data:", "blob:"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
      },
    },
  }));
  app.use(cors({ origin: process.env.CORS_ORIGIN?.split(",") ?? true, credentials: true }));
  app.use(express.json({ limit: "2mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "vision-ai", timestamp: new Date().toISOString() });
  });

  const RETURN_COOKIE = "vision_ai_return";
  const publicUrl = new URL(process.env.PUBLIC_URL ?? "https://vision-ai.haloandrei.com");
  const authLoginUrl = process.env.AUTH_LOGIN_URL ?? "https://haloandrei.com/login";
  const isHaloSubdomain =
    publicUrl.hostname === "haloandrei.com" || publicUrl.hostname.endsWith(".haloandrei.com");

  const sanitizeReturnPath = (raw: unknown): string => {
    if (typeof raw !== "string") return "/";
    const trimmed = raw.trim();
    if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
    return trimmed;
  };

  const handleLogout = asyncRoute(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const cookieName = sessionVerifier.getCookieName();
    const token = parseCookie(req.headers.cookie ?? "")[cookieName];
    sessionVerifier.evict(token);

    if (token) {
      const logoutUrl = new URL("/v1/auth/logout", resolveOaiflowBaseUrl()).toString();
      await fetch(logoutUrl, {
        method: "POST",
        headers: { Cookie: req.headers.cookie ?? "", Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
      }).catch(() => null);
    }

    const secure = process.env.NODE_ENV === "production" || publicUrl.protocol === "https:";
    if (isHaloSubdomain) {
      res.clearCookie(cookieName, {
        path: "/",
        domain: "haloandrei.com",
        httpOnly: true,
        sameSite: "lax",
        secure,
      });
      res.append(
        "Set-Cookie",
        `${cookieName}=; Path=/; Domain=.haloandrei.com; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`
      );
    }
    res.clearCookie(cookieName, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure,
    });
    res.status(200).json({ ok: true });
  });

  app.post("/api/auth/logout", handleLogout);

  app.get("/api/auth/login", asyncRoute(async (req, res) => {
    const safePath = sanitizeReturnPath(req.query.returnTo);
    const oaiflowOrigin = resolveOaiflowBaseUrl();
    try {
      const upstream = await fetch(`${oaiflowOrigin}/v1/auth/oauth/google/start`, {
        redirect: "manual",
        headers: {
          "x-forwarded-host": publicUrl.host,
          "x-forwarded-proto": publicUrl.protocol.replace(":", ""),
          referer: `${publicUrl.origin}/`,
          cookie: req.headers.cookie || "",
        },
        signal: AbortSignal.timeout(8_000),
      });
      const location = upstream.headers.get("location");
      if (location && location.startsWith("https://accounts.google.com/")) {
        const setCookies = upstream.headers.getSetCookie();
        for (const c of setCookies) {
          res.append("Set-Cookie", c);
        }
        res.cookie(RETURN_COOKIE, safePath, {
          path: "/oauth/callback",
          httpOnly: true,
          secure: publicUrl.protocol === "https:",
          sameSite: "lax",
          maxAge: 900_000,
        });
        res.redirect(303, location);
        return;
      }
    } catch {
      // Fall back to configured AUTH_LOGIN_URL
    }
    res.redirect(303, authLoginUrl);
  }));

  app.get("/oauth/callback", asyncRoute(async (req, res) => {
    const cookies = parseCookie(req.headers.cookie ?? "");
    const savedReturn = cookies[RETURN_COOKIE];
    res.clearCookie(RETURN_COOKIE, { path: "/oauth/callback" });
    const safePath = sanitizeReturnPath(savedReturn || req.query.returnTo);
    const exchangeCode = typeof req.query.exchangeCode === "string" ? req.query.exchangeCode.trim() : "";

    if (req.query.error || !exchangeCode) {
      res.redirect(303, `${safePath}${safePath.includes("?") ? "&" : "?"}authError=1`);
      return;
    }

    try {
      const oaiflowOrigin = resolveOaiflowBaseUrl();
      const exchangeRes = await fetch(`${oaiflowOrigin}/v1/auth/session/exchange`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-host": publicUrl.host,
          "x-forwarded-proto": publicUrl.protocol.replace(":", ""),
        },
        body: JSON.stringify({ exchangeCode }),
        signal: AbortSignal.timeout(8_000),
      });
      if (!exchangeRes.ok) {
        res.redirect(303, `${safePath}${safePath.includes("?") ? "&" : "?"}authError=1`);
        return;
      }
      const setCookies = exchangeRes.headers.getSetCookie();
      if (setCookies.length) {
        for (const c of setCookies) {
          res.append("Set-Cookie", isHaloSubdomain ? c : c.replace(/;\s*domain=[^;]+/gi, ""));
        }
      } else {
        const payload = (await exchangeRes.json().catch(() => null)) as { token?: string } | null;
        if (payload?.token) {
          res.cookie(sessionVerifier.getCookieName(), payload.token, {
            path: "/",
            domain: isHaloSubdomain ? "haloandrei.com" : undefined,
            httpOnly: true,
            sameSite: "lax",
            secure: publicUrl.protocol === "https:",
            maxAge: 7 * 86_400_000,
          });
        }
      }
      res.redirect(303, safePath);
    } catch {
      res.redirect(303, `${safePath}${safePath.includes("?") ? "&" : "?"}authError=1`);
    }
  }));

  const api = express.Router();

  // Authentication middleware
  api.use((req, res, next) => {
    sessionVerifier
      .verify(req)
      .then((verified) => {
        res.locals.principal = verified;
        next();
      })
      .catch(next);
  });

  // Current session info
  api.get("/session", (_req, res) => {
    const user = principal(res);
    res.json({ user });
  });

  api.post("/logout", handleLogout);

  // -------------------------------------------------------------
  // Organizations, Memberships, and Invites
  // -------------------------------------------------------------
  api.get("/organizations", (_req, res) => {
    const user = principal(res);
    const snapshot = store.snapshot();
    const isGlobalAdmin = sessionVerifier.getConfiguredAdminEmails().includes(user.email.toLowerCase());

    const orgs = snapshot.organizations.map((org) => {
      const membership = snapshot.members.find(
        (m) => m.organizationId === org.id && (m.userId === user.id || m.userEmail.toLowerCase() === user.email.toLowerCase())
      );
      const role: OrgRole = isGlobalAdmin ? "admin" : (membership?.role ?? "viewer");
      const isMember = isGlobalAdmin || !!membership;
      return { ...org, role, isMember };
    });

    res.json(orgs);
  });

  api.post("/organizations", asyncRoute(async (req, res) => {
    const input = orgCreateSchema.parse(req.body);
    const user = principal(res);
    const id = `org-${randomUUID().slice(0, 8)}`;
    const slug = input.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    const inviteCode = `${slug.toUpperCase()}-${randomBytes(3).toString("hex").toUpperCase()}`;

    const newOrg = {
      id,
      name: input.name,
      slug,
      inviteCode,
      defaultRole: input.defaultRole,
      createdAt: new Date().toISOString(),
      createdById: user.id
    };

    const newMember = {
      organizationId: id,
      userId: user.id,
      userEmail: user.email.toLowerCase(),
      userName: user.displayName,
      role: "admin" as const,
      joinedAt: new Date().toISOString()
    };

    await store.update((draft) => {
      draft.organizations.push(newOrg);
      draft.members.push(newMember);
      draft.notifications.push({
        id: randomUUID(),
        organizationId: id,
        title: "Organization Created",
        message: `Welcome to ${input.name}! You are the administrator.`,
        type: "system",
        read: false,
        createdAt: new Date().toISOString()
      });
    });

    res.status(201).json(newOrg);
  }));

  api.get("/organizations/:id", asyncRoute(async (req, res) => {
    const orgId = paramString(req.params.id);
    const user = principal(res);
    const snapshot = store.snapshot();
    const org = snapshot.organizations.find((o) => o.id === orgId);
    if (!org) throw new HttpError(404, "ORG_NOT_FOUND", "Organization not found.");

    const members = snapshot.members.filter((m) => m.organizationId === orgId);
    const invites = user.role === "admin" ? snapshot.invites.filter((inv) => inv.organizationId === orgId) : [];

    res.json({ organization: org, members, invites });
  }));

  api.post("/organizations/:id/invites", requireRoles("admin"), asyncRoute(async (req, res) => {
    const orgId = paramString(req.params.id);
    const input = orgInviteSchema.parse(req.body);
    const user = principal(res);
    const snapshot = store.snapshot();
    const org = snapshot.organizations.find((o) => o.id === orgId);
    if (!org) throw new HttpError(404, "ORG_NOT_FOUND", "Organization not found.");

    const code = `INV-${randomBytes(4).toString("hex").toUpperCase()}`;
    const newInvite = {
      id: `inv-${randomUUID().slice(0, 8)}`,
      organizationId: orgId,
      code,
      role: input.role,
      targetEmail: input.targetEmail?.toLowerCase(),
      createdAt: new Date().toISOString(),
      createdBy: user.email
    };

    await store.update((draft) => {
      draft.invites.push(newInvite);
    });

    res.status(201).json(newInvite);
  }));

  api.post("/organizations/join", asyncRoute(async (req, res) => {
    const { code } = joinOrgSchema.parse(req.body);
    const user = principal(res);
    const snapshot = store.snapshot();

    // Check direct org invite code
    let org = snapshot.organizations.find((o) => o.inviteCode.toUpperCase() === code.toUpperCase());
    let assignedRole: OrgRole = org?.defaultRole || "associate";

    // Check specific invite record
    if (!org) {
      const invite = snapshot.invites.find((inv) => inv.code.toUpperCase() === code.toUpperCase());
      if (invite) {
        org = snapshot.organizations.find((o) => o.id === invite.organizationId);
        assignedRole = invite.role;
      }
    }

    if (!org) {
      throw new HttpError(404, "INVALID_INVITE_CODE", "Invalid or expired invite code.");
    }

    const orgId = org.id;
    await store.update((draft) => {
      const existing = draft.members.findIndex(
        (m) => m.organizationId === orgId && (m.userId === user.id || m.userEmail.toLowerCase() === user.email.toLowerCase())
      );
      if (existing !== -1) {
        // Already a member, upgrade role if new invite role is higher
        if (assignedRole === "admin" || (assignedRole === "associate" && draft.members[existing].role === "viewer")) {
          draft.members[existing].role = assignedRole;
        }
      } else {
        draft.members.push({
          organizationId: orgId,
          userId: user.id,
          userEmail: user.email.toLowerCase(),
          userName: user.displayName,
          role: assignedRole,
          joinedAt: new Date().toISOString()
        });
      }
    });

    res.json({ organization: org, role: assignedRole });
  }));

  api.put("/organizations/:id/members/:userId/role", requireRoles("admin"), asyncRoute(async (req, res) => {
    const orgId = paramString(req.params.id);
    const userId = paramString(req.params.userId);
    const { role } = memberRoleUpdateSchema.parse(req.body);
    const snapshot = store.snapshot();

    const member = snapshot.members.find(
      (m) => m.organizationId === orgId && (m.userId === userId || m.userEmail.toLowerCase() === userId.toLowerCase())
    );
    if (!member) throw new HttpError(404, "MEMBER_NOT_FOUND", "Member not found in organization.");

    let updated;
    await store.update((draft) => {
      const index = draft.members.findIndex(
        (m) => m.organizationId === orgId && (m.userId === userId || m.userEmail.toLowerCase() === userId.toLowerCase())
      );
      if (index !== -1) {
        draft.members[index].role = role;
        updated = draft.members[index];
      }
    });

    res.json(updated);
  }));

  api.delete("/organizations/:id/members/:userId", requireRoles("admin"), asyncRoute(async (req, res) => {
    const orgId = paramString(req.params.id);
    const userId = paramString(req.params.userId);
    const snapshot = store.snapshot();
    const admins = snapshot.members.filter((m) => m.organizationId === orgId && m.role === "admin");
    const target = snapshot.members.find(
      (m) => m.organizationId === orgId && (m.userId === userId || m.userEmail.toLowerCase() === userId.toLowerCase())
    );

    if (!target) throw new HttpError(404, "MEMBER_NOT_FOUND", "Member not found.");
    if (target.role === "admin" && admins.length <= 1) {
      throw new HttpError(400, "CANNOT_REMOVE_LAST_ADMIN", "Cannot remove the only administrator of the organization.");
    }

    await store.update((draft) => {
      const index = draft.members.findIndex(
        (m) => m.organizationId === orgId && (m.userId === userId || m.userEmail.toLowerCase() === userId.toLowerCase())
      );
      if (index !== -1) draft.members.splice(index, 1);
    });

    res.status(204).end();
  }));

  // -------------------------------------------------------------
  // 1. Queued Content Requests
  // -------------------------------------------------------------
  api.get("/content-requests", (req, res, next) => {
    try {
      const user = principal(res);
      const orgId = (req.query.organizationId as string) || user.currentOrgId;
      const statusParam = req.query.status as string | undefined;
      const assignedTeam = req.query.assignedTeam as string | undefined;
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = req.query.limit ? Math.max(1, Number(req.query.limit)) : 100;

      let list = store.snapshot().contentRequests;
      if (orgId) {
        list = list.filter((r) => r.organizationId === orgId);
      }

      if (statusParam) {
        const statuses = statusParam.split(",") as RequestStatus[];
        list = list.filter((r) => statuses.includes(r.status));
      }

      if (assignedTeam) {
        list = list.filter((r) => r.assignedTeam.toLowerCase() === assignedTeam.toLowerCase());
      }

      // Sort newest first
      list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const total = list.length;
      const paginated = list.slice((page - 1) * limit, page * limit);

      res.json({ data: paginated, total });
    } catch (error) {
      next(error);
    }
  });

  api.post("/content-requests", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const input = contentRequestCreateSchema.parse(req.body);
    const user = principal(res);
    const orgId = input.organizationId || user.currentOrgId;
    if (!orgId) throw new HttpError(400, "MISSING_ORG", "Organization is required.");

    const newRequest: ContentRequest = {
      id: `req-${randomUUID().slice(0, 8)}`,
      organizationId: orgId,
      title: input.title,
      requesterName: input.requesterName,
      requesterId: input.requesterId,
      currentStage: input.currentStage,
      assignedTeam: input.assignedTeam,
      status: input.status,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await store.update((draft) => {
      draft.contentRequests.push(newRequest);
      draft.notifications.unshift({
        id: randomUUID(),
        organizationId: orgId,
        title: "New Request Queued",
        message: `${newRequest.title} requested by ${newRequest.requesterName}.`,
        type: "request",
        read: false,
        createdAt: new Date().toISOString()
      });
    });

    res.status(201).json(newRequest);
  }));

  api.patch("/content-requests/:id", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const input = contentRequestUpdateSchema.parse(req.body);
    const requestId = paramString(req.params.id);

    let updated: ContentRequest | undefined;
    await store.update((draft) => {
      const item = draft.contentRequests.find((r) => r.id === requestId);
      if (!item) throw new HttpError(404, "REQUEST_NOT_FOUND", "Content request not found.");

      if (input.title !== undefined) item.title = input.title;
      if (input.requesterName !== undefined) item.requesterName = input.requesterName;
      if (input.requesterId !== undefined) item.requesterId = input.requesterId;
      if (input.currentStage !== undefined) item.currentStage = input.currentStage;
      if (input.assignedTeam !== undefined) item.assignedTeam = input.assignedTeam;
      if (input.status !== undefined) item.status = input.status;
      item.updatedAt = new Date().toISOString();

      updated = structuredClone(item);
    });

    res.json(updated);
  }));

  api.delete("/content-requests/:id", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const requestId = paramString(req.params.id);
    await store.update((draft) => {
      const index = draft.contentRequests.findIndex((r) => r.id === requestId);
      if (index === -1) throw new HttpError(404, "REQUEST_NOT_FOUND", "Content request not found.");
      draft.contentRequests.splice(index, 1);
    });
    res.status(204).end();
  }));

  // -------------------------------------------------------------
  // 2. Media Projects
  // -------------------------------------------------------------
  api.get("/media-projects", (req, res, next) => {
    try {
      const user = principal(res);
      const orgId = (req.query.organizationId as string) || user.currentOrgId;
      const assignedTeam = req.query.assignedTeam as string | undefined;
      const sortBy = (req.query.sortBy as string) || "dueDate";
      const order = (req.query.order as string)?.toLowerCase() === "desc" ? "desc" : "asc";
      const search = (req.query.search as string)?.trim().toLowerCase();
      const page = Math.max(1, Number(req.query.page || 1));
      const limit = req.query.limit ? Math.max(1, Number(req.query.limit)) : 100;

      let list = store.snapshot().mediaProjects;
      if (orgId) {
        list = list.filter((p) => p.organizationId === orgId);
      }

      // Filter by permissions (Public vs Private)
      list = list.filter((project) => canViewProject(project, user));

      if (assignedTeam) {
        list = list.filter((p) => p.assignedTeam.toLowerCase() === assignedTeam.toLowerCase());
      }

      if (search) {
        list = list.filter(
          (p) =>
            p.title.toLowerCase().includes(search) ||
            p.assignedTeam.toLowerCase().includes(search) ||
            p.phases.some((ph) => ph.phase.toLowerCase().includes(search))
        );
      }

      // Sorting
      list.sort((a, b) => {
        let cmp = 0;
        if (sortBy === "dueDate") cmp = a.dueDate.localeCompare(b.dueDate);
        else if (sortBy === "title") cmp = a.title.localeCompare(b.title);
        else if (sortBy === "lastUpdated") cmp = a.lastUpdated.localeCompare(b.lastUpdated);
        else cmp = a.createdAt.localeCompare(b.createdAt);
        return order === "desc" ? -cmp : cmp;
      });

      const total = list.length;
      const paginated = list.slice((page - 1) * limit, page * limit);

      res.json({ data: paginated, total });
    } catch (error) {
      next(error);
    }
  });

  api.get("/media-projects/:id", (req, res, next) => {
    try {
      const user = principal(res);
      const projectId = paramString(req.params.id);
      const project = store.snapshot().mediaProjects.find((p) => p.id === projectId);
      if (!project) throw new HttpError(404, "PROJECT_NOT_FOUND", "Media project not found.");
      if (!canViewProject(project, user)) {
        throw new HttpError(403, "FORBIDDEN", "You do not have access to this private project.");
      }
      res.json(project);
    } catch (error) {
      next(error);
    }
  });

  api.post("/media-projects", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const input = mediaProjectCreateSchema.parse(req.body);
    const user = principal(res);
    const orgId = input.organizationId || user.currentOrgId;
    if (!orgId) throw new HttpError(400, "MISSING_ORG", "Organization is required.");

    const newProject: MediaProject = {
      id: `proj-${randomUUID().slice(0, 8)}`,
      organizationId: orgId,
      title: input.title,
      thumbnailUrl: input.thumbnailUrl,
      videoUrl: input.videoUrl,
      phases: input.phases,
      assignedTeam: input.assignedTeam,
      dueDate: input.dueDate,
      lastUpdated: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      isPublic: input.isPublic,
      allowedViewers: input.allowedViewers,
      createdById: user.id
    };

    await store.update((draft) => {
      draft.mediaProjects.push(newProject);
      draft.notifications.unshift({
        id: randomUUID(),
        organizationId: orgId,
        title: "New Project Added",
        message: `${newProject.title} assigned to ${newProject.assignedTeam}.`,
        type: "project",
        read: false,
        createdAt: new Date().toISOString()
      });
    });

    res.status(201).json(newProject);
  }));

  api.put("/media-projects/:id", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const input = mediaProjectPutSchema.parse(req.body);
    const projectId = paramString(req.params.id);

    let updated: MediaProject | undefined;
    await store.update((draft) => {
      const project = draft.mediaProjects.find((p) => p.id === projectId);
      if (!project) throw new HttpError(404, "PROJECT_NOT_FOUND", "Media project not found.");

      project.title = input.title;
      project.thumbnailUrl = input.thumbnailUrl;
      project.videoUrl = input.videoUrl;
      project.phases = input.phases;
      project.assignedTeam = input.assignedTeam;
      project.dueDate = input.dueDate;
      project.isPublic = input.isPublic;
      project.allowedViewers = input.allowedViewers;
      project.lastUpdated = new Date().toISOString();

      updated = structuredClone(project);
    });

    res.json(updated);
  }));

  api.patch("/media-projects/:id/progress", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const input = mediaProjectProgressSchema.parse(req.body);
    const projectId = paramString(req.params.id);

    let updated: MediaProject | undefined;
    await store.update((draft) => {
      const project = draft.mediaProjects.find((p) => p.id === projectId);
      if (!project) throw new HttpError(404, "PROJECT_NOT_FOUND", "Media project not found.");

      project.phases = input.phases;
      project.lastUpdated = new Date().toISOString();

      updated = structuredClone(project);
      draft.notifications.unshift({
        id: randomUUID(),
        organizationId: project.organizationId,
        title: "Project Progress Updated",
        message: `${project.title} progress updated.`,
        type: "project",
        read: false,
        createdAt: new Date().toISOString()
      });
    });

    res.json(updated);
  }));

  api.delete("/media-projects/:id", requireRoles("admin", "associate"), asyncRoute(async (req, res) => {
    const projectId = paramString(req.params.id);
    await store.update((draft) => {
      const index = draft.mediaProjects.findIndex((p) => p.id === projectId);
      if (index === -1) throw new HttpError(404, "PROJECT_NOT_FOUND", "Media project not found.");
      draft.mediaProjects.splice(index, 1);
    });
    res.status(204).end();
  }));

  // -------------------------------------------------------------
  // Notifications
  // -------------------------------------------------------------
  api.get("/notifications", (_req, res) => {
    const user = principal(res);
    const orgId = user.currentOrgId;
    const notifs = store.snapshot().notifications.filter((n) => !n.organizationId || n.organizationId === orgId);
    res.json(notifs);
  });

  api.patch("/notifications/:id/read", asyncRoute(async (req, res) => {
    const notifId = paramString(req.params.id);
    await store.update((draft) => {
      const notif = draft.notifications.find((n) => n.id === notifId);
      if (notif) notif.read = true;
    });
    res.json({ ok: true });
  }));

  api.post("/notifications/clear", asyncRoute(async (_req, res) => {
    const user = principal(res);
    await store.update((draft) => {
      for (const n of draft.notifications) {
        if (!n.organizationId || n.organizationId === user.currentOrgId) {
          n.read = true;
        }
      }
    });
    res.json({ ok: true });
  }));

  const gpuQueue = new UnifiedGpuQueueManager(store);
  gpuQueue.start();
  app.locals.gpuQueue = gpuQueue;

  registerPipelineRoutes(api, store, { requireRoles, asyncRoute, canViewProject, gpuQueue });

  app.use("/api/v1", api);

  // Serve static dist in production
  const distPath = resolve("dist");
  if (existsSync(distPath)) {
    app.use(express.static(distPath, { maxAge: "1d", etag: true }));
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
      return res.sendFile(resolve(distPath, "index.html"));
    });
  }

  app.use((_req, res) => {
    const body: ApiErrorBody = { error: { code: "NOT_FOUND", message: "The requested resource does not exist." } };
    res.status(404).json(body);
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      _next(error);
      return;
    }
    if (error instanceof AuthError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } } satisfies ApiErrorBody);
      return;
    }
    if (error instanceof PipelineServiceError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } } satisfies ApiErrorBody);
      return;
    }
    if (error instanceof ZodError) {
      const body: ApiErrorBody = {
        error: { code: "VALIDATION_ERROR", message: "The request contains invalid data.", details: error.flatten() }
      };
      res.status(400).json(body);
      return;
    }
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: { code: error.code, message: error.message } } satisfies ApiErrorBody);
      return;
    }
    console.error("Unhandled server error:", error);
    const fallbackMessage =
      error instanceof Error && error.message
        ? error.message
        : "The server could not complete the request.";
    res.status(500).json({ error: { code: "INTERNAL_ERROR", message: fallbackMessage } } satisfies ApiErrorBody);
  });

  return app;
}
