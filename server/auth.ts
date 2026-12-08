import { createHash } from "node:crypto";
import { parseCookie } from "cookie";
import type { Request } from "express";
import type { OrgRole, SessionOrg, SessionUser } from "../src/types.ts";
import { JsonStore } from "./store.ts";

interface IdentityUser {
  id: string;
  email: string;
  handle: string | null;
  displayName: string;
}

interface CachedIdentity {
  expiresAt: number;
  user: IdentityUser;
}

export interface RequestPrincipal extends SessionUser {
  authMethod: "session" | "development";
}

export class AuthError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export const DEFAULT_ALLOWED_QUOTA_EMAILS = [
  "haloandrei@gmail.com",
  "ioana.moldovan320@gmail.com"
];

export class SharedSessionVerifier {
  private readonly verifyUrl = process.env.AUTH_VERIFY_URL ?? "https://haloandrei.com/v1/me";
  private readonly cookieName = process.env.AUTH_COOKIE_NAME ?? "oaiflow_access_token";
  private readonly cacheSeconds = Math.max(0, Number(process.env.AUTH_CACHE_SECONDS ?? 60));
  private readonly adminEmails = new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
  private readonly allowedQuotaEmails = new Set(
    ((process.env.ALLOWED_QUOTA_EMAILS ?? DEFAULT_ALLOWED_QUOTA_EMAILS.join(",")) + "," + (process.env.ADMIN_EMAILS ?? ""))
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  );
  private readonly cache = new Map<string, CachedIdentity>();

  constructor(private readonly store: JsonStore) {}

  getCookieName() {
    return this.cookieName;
  }

  getVerifyUrl() {
    return this.verifyUrl;
  }

  getConfiguredAdminEmails() {
    return [...this.adminEmails];
  }

  isQuotaAllowed(email: string): boolean {
    if (process.env.DEV_BYPASS_AUTH === "true" && process.env.NODE_ENV !== "production") {
      return true;
    }
    return this.allowedQuotaEmails.has(email.trim().toLowerCase());
  }

  evict(token?: string | null) {
    if (!token) return;
    const digest = createHash("sha256").update(token).digest("hex");
    this.cache.delete(digest);
  }

  assertProductionConfig() {
    if (process.env.NODE_ENV !== "production") return;
    if (!this.adminEmails.size) throw new Error("ADMIN_EMAILS must contain at least one production administrator.");
    if (process.env.DEV_BYPASS_AUTH === "true") throw new Error("DEV_BYPASS_AUTH cannot be enabled in production.");
  }

  async verify(request: Request): Promise<RequestPrincipal> {
    let identity: IdentityUser;

    if (process.env.DEV_BYPASS_AUTH === "true" && process.env.NODE_ENV !== "production") {
      identity = {
        id: "development-user",
        email: "dev@localhost.local",
        handle: "developer",
        displayName: "Development User"
      };
    } else {
      const token = parseCookie(request.headers.cookie ?? "")[this.cookieName];
      if (!token) {
        throw new AuthError(401, "AUTH_REQUIRED", "Sign in on haloandrei.com to use Vision AI.");
      }
      identity = await this.getIdentity(token);
    }

    const { currentOrgId, role, organizations } = this.resolveOrgAndRole(identity, request);

    return {
      ...identity,
      currentOrgId,
      role,
      organizations,
      quotaAllowed: this.isQuotaAllowed(identity.email),
      authMethod: process.env.DEV_BYPASS_AUTH === "true" && process.env.NODE_ENV !== "production" ? "development" : "session"
    };
  }

  private resolveOrgAndRole(
    identity: IdentityUser,
    request: Request
  ): { currentOrgId: string; role: OrgRole; organizations: SessionOrg[] } {
    const snapshot = this.store.snapshot();
    const normalizedEmail = identity.email.toLowerCase();
    const isGlobalAdmin = this.adminEmails.has(normalizedEmail);

    // Find all memberships for this user
    let userMemberships = snapshot.members.filter(
      (m) => m.userId === identity.id || m.userEmail.toLowerCase() === normalizedEmail
    );

    // If user has no memberships but orgs exist:
    if (userMemberships.length === 0 && snapshot.organizations.length > 0) {
      const defaultOrg = snapshot.organizations[0];
      const targetedInvite = snapshot.invites.find(
        (inv) => inv.organizationId === defaultOrg.id && inv.targetEmail?.toLowerCase() === normalizedEmail
      );
      const initialRole: OrgRole = isGlobalAdmin
        ? "admin"
        : targetedInvite?.role ?? (this.isQuotaAllowed(normalizedEmail) ? "associate" : defaultOrg.defaultRole || "viewer");
      const newMember = {
        organizationId: defaultOrg.id,
        userId: identity.id,
        userEmail: normalizedEmail,
        userName: identity.displayName,
        role: initialRole,
        joinedAt: new Date().toISOString()
      };
      // Async update in background
      void this.store.update((draft) => {
        if (!draft.members.some((m) => m.organizationId === defaultOrg.id && m.userEmail.toLowerCase() === normalizedEmail)) {
          draft.members.push(newMember);
        }
      });
      userMemberships = [newMember];
    }

    const orgMap = new Map(snapshot.organizations.map((org) => [org.id, org]));

    const organizations: SessionOrg[] = userMemberships
      .map((membership) => {
        const org = orgMap.get(membership.organizationId);
        if (!org) return null;
        return {
          id: org.id,
          name: org.name,
          slug: org.slug,
          role: isGlobalAdmin ? ("admin" as OrgRole) : membership.role
        };
      })
      .filter((o): o is SessionOrg => o !== null);

    // Requested org from header or query
    const requestedOrgId = (request.headers["x-organization-id"] as string) || (request.query.organizationId as string) || "";
    let activeOrg = organizations.find((o) => o.id === requestedOrgId);
    if (!activeOrg && organizations.length > 0) {
      activeOrg = organizations[0];
    }

    const currentOrgId = activeOrg?.id || snapshot.organizations[0]?.id || "";
    const role: OrgRole = isGlobalAdmin ? "admin" : (activeOrg?.role || "viewer");

    return { currentOrgId, role, organizations };
  }

  private async getIdentity(token: string): Promise<IdentityUser> {
    const digest = createHash("sha256").update(token).digest("hex");
    const cached = this.cache.get(digest);
    if (cached && cached.expiresAt > Date.now()) return cached.user;

    let response: Response;
    try {
      response = await fetch(this.verifyUrl, {
        headers: { Accept: "application/json", Cookie: `${this.cookieName}=${token}` },
        redirect: "manual",
        signal: AbortSignal.timeout(5_000)
      });
    } catch {
      throw new AuthError(503, "IDENTITY_UNAVAILABLE", "The haloandrei.com identity service is unavailable.");
    }

    if (!response.ok) {
      throw new AuthError(401, "AUTH_REQUIRED", "Your haloandrei.com session is not valid.");
    }

    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const email = typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
    const id = typeof payload?.id === "string" ? payload.id : "";
    if (!email || !id) {
      throw new AuthError(503, "IDENTITY_INVALID", "The identity service returned an invalid user.");
    }
    const handle = typeof payload?.handle === "string" && payload.handle.trim() ? payload.handle.trim() : null;
    const displayName =
      typeof payload?.displayName === "string" && payload.displayName.trim()
        ? payload.displayName.trim()
        : handle ?? email.split("@")[0];

    const user: IdentityUser = { id, email, handle, displayName };
    this.cache.set(digest, { expiresAt: Date.now() + this.cacheSeconds * 1_000, user });
    if (this.cache.size > 1_024) {
      for (const [key, entry] of this.cache) {
        if (entry.expiresAt <= Date.now()) this.cache.delete(key);
      }
    }
    return user;
  }
}
