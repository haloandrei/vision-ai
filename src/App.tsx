import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Copy,
  Film,
  Globe,
  Inbox,
  LayoutGrid,
  Lock,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X
} from "lucide-react";
import { api, setActiveOrgHeader } from "./api.ts";
import { MediaPipelineStudio } from "./components/MediaPipelineStudio.tsx";
import { ProjectPipelineOutputs } from "./components/PipelineOutputs.tsx";
import { OaiflowFileControl } from "./components/OaiflowFileControl.tsx";
import {
  type ContentRequest,
  type MediaProject,
  type NotificationItem,
  type Organization,
  type OrgInvite,
  type OrgMember,
  type OrgRole,
  type PipelineRun,
  type PipelineStepId,
  type ProjectPhaseProgress,
  ProjectPhaseType,
  RequestStage,
  RequestStatus,
  type SessionUser
} from "./types.ts";

const PIPELINE_STEP_PILLS: { id: PipelineStepId; short: string; label: string }[] = [
  { id: "extract", short: "01 Extract", label: "Step 1 · Extraction" },
  { id: "asset_prep", short: "02 Assets", label: "Step 2 · Asset Prep" },
  { id: "narration", short: "03 Script", label: "Step 3 · Narration Script" },
  { id: "video_gen", short: "04 Replace", label: "Step 4 · Video Replacement" },
  { id: "lipsync", short: "05 Lip Sync", label: "Step 5 · Audio & Lip Sync" },
  { id: "postprocess", short: "06 Master", label: "Step 6 · Post Processing" },
  { id: "sentiment", short: "07 Sentiment", label: "Step 7 · Public Sentiment" },
];

function phaseToPipelineStep(phase: string): PipelineStepId {
  const lower = phase.toLowerCase();
  if (lower.includes("script")) return "narration";
  if (lower.includes("plan")) return "extract";
  if (lower.includes("design") || lower.includes("asset") || lower.includes("prep")) return "asset_prep";
  if (lower.includes("film") || lower.includes("prod") || lower.includes("video")) return "video_gen";
  if (lower.includes("edit") || lower.includes("audio") || lower.includes("lip")) return "lipsync";
  return "postprocess";
}

export function App() {
  const initialQuery = useMemo(() => new URLSearchParams(window.location.search), []);
  // Navigation & View state
  const [navExpanded, setNavExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<"dashboard" | "pipeline" | "projects" | "requests" | "calendar" | "reports" | "team">(
    initialQuery.get("tab") === "pipeline" ? "pipeline" : initialQuery.get("tab") === "projects" ? "projects" : "dashboard"
  );

  // User & Org state
  const [session, setSession] = useState<SessionUser | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [organizations, setOrganizations] = useState<(Organization & { role: OrgRole; isMember: boolean })[]>([]);
  const [currentOrg, setCurrentOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [invites, setInvites] = useState<OrgInvite[]>([]);

  // Core Data
  const [contentRequests, setContentRequests] = useState<ContentRequest[]>([]);
  const [mediaProjects, setMediaProjects] = useState<MediaProject[]>([]);
  const [pipelineRuns, setPipelineRuns] = useState<PipelineRun[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | undefined>(
    initialQuery.get("projectId") || undefined
  );
  const [selectedPipelineStep, setSelectedPipelineStep] = useState<PipelineStepId | undefined>(
    (initialQuery.get("step") as PipelineStepId | null) || undefined
  );
  const [stepNonce, setStepNonce] = useState(0);
  const projectId = selectedProjectId;
  const viewedProject = mediaProjects.find((project) => project.id === projectId);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // Filtering & Search
  const [searchQuery, setSearchQuery] = useState("");
  const [requestFilter, setRequestFilter] = useState<string>("ALL");
  const [projectTeamFilter, setProjectTeamFilter] = useState<string>("ALL");
  const [projectPrivacyFilter, setProjectPrivacyFilter] = useState<string>("ALL");
  const [projectSortBy, setProjectSortBy] = useState<"dueDate" | "title" | "lastUpdated">("dueDate");
  const [projectSortOrder, setProjectSortOrder] = useState<"asc" | "desc">("asc");

  // Modals
  const [showOrgModal, setShowOrgModal] = useState(false);
  const [showJoinOrgModal, setShowJoinOrgModal] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [showNewRequestModal, setShowNewRequestModal] = useState(false);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [editingProject, setEditingProject] = useState<MediaProject | null>(null);
  const [progressModalProject, setProgressModalProject] = useState<MediaProject | null>(null);
  const [playingVideo, setPlayingVideo] = useState<{ title: string; url: string } | null>(null);

  // Dropdown states
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showOrgDropdown, setShowOrgDropdown] = useState(false);
  const [showMobileCreateMenu, setShowMobileCreateMenu] = useState(false);

  const syncBrowserUrl = (
    tab: "dashboard" | "pipeline" | "projects" | "requests" | "calendar" | "reports" | "team",
    projId?: string,
    step?: PipelineStepId
  ) => {
    const params = new URLSearchParams();
    if (tab !== "dashboard") params.set("tab", tab);
    if (projId) params.set("projectId", projId);
    if (tab === "pipeline" && step) params.set("step", step);
    const qs = params.toString();
    window.history.pushState(null, "", qs ? `/?${qs}` : "/");
  };

  const navigateTab = (tab: "dashboard" | "pipeline" | "projects" | "requests" | "calendar" | "reports" | "team") => {
    setActiveTab(tab);
    if (tab !== "pipeline") {
      setSelectedProjectId(undefined);
      syncBrowserUrl(tab);
    } else {
      syncBrowserUrl("pipeline", selectedProjectId, selectedPipelineStep);
    }
  };

  const openProjectPipeline = (targetProjectId: string | undefined, step: PipelineStepId = "extract") => {
    setSelectedProjectId(targetProjectId);
    setSelectedPipelineStep(step);
    setStepNonce((n) => n + 1);
    setActiveTab("pipeline");
    syncBrowserUrl("pipeline", targetProjectId, step);
  };

  const openProjectOutputs = (targetProjectId: string) => {
    setSelectedProjectId(targetProjectId);
    setActiveTab("projects");
    syncBrowserUrl("projects", targetProjectId);
  };

  useEffect(() => {
    const onPopState = () => {
      const q = new URLSearchParams(window.location.search);
      const t = q.get("tab");
      setActiveTab(
        t === "pipeline" || t === "projects" || t === "requests" || t === "calendar" || t === "reports" || t === "team"
          ? t
          : "dashboard"
      );
      setSelectedProjectId(q.get("projectId") || undefined);
      setSelectedPipelineStep((q.get("step") as PipelineStepId | null) || undefined);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Toast / Status Message
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Initial Data Fetch
  const loadData = async () => {
    try {
      const sessionRes = await api.getSession();
      setSession(sessionRes.user);
      setAuthRequired(false);

      const orgsRes = await api.getOrganizations();
      setOrganizations(orgsRes);

      const activeOrgId = sessionRes.user.currentOrgId || (orgsRes.length > 0 ? orgsRes[0].id : "");
      if (activeOrgId) {
        setActiveOrgHeader(activeOrgId);
        const active = orgsRes.find((o) => o.id === activeOrgId) || orgsRes[0];
        setCurrentOrg(active);

        const orgDetails = await api.getOrganization(activeOrgId);
        setMembers(orgDetails.members);
        setInvites(orgDetails.invites);
      }

      const [requestsRes, projectsRes, notifsRes, runsRes] = await Promise.all([
        api.getContentRequests({ organizationId: activeOrgId }),
        api.getMediaProjects({ organizationId: activeOrgId }),
        api.getNotifications(),
        api.getPipelineRuns().catch(() => ({ runs: [] as PipelineRun[] }))
      ]);

      setContentRequests(requestsRes.data);
      setMediaProjects(projectsRes.data);
      setNotifications(notifsRes);
      setPipelineRuns(runsRes.runs);
    } catch (error: any) {
      if (error?.status === 401) {
        setSession(null);
        setAuthRequired(true);
        return;
      }
      console.error("Failed to load initial data:", error);
    }
  };

  const handleLogout = async () => {
    setShowProfileMenu(false);
    try {
      await api.logout();
    } catch {
      // Clear local session state regardless
    }
    setSession(null);
    setAuthRequired(true);
  };

  const handleSwitchAccount = async () => {
    setShowProfileMenu(false);
    try {
      await api.logout();
    } catch {
      // Proceed to Google account selector
    }
    const returnTo = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/api/auth/login?returnTo=${encodeURIComponent(returnTo || "/")}`);
  };

  useEffect(() => {
    loadData();
  }, []);

  const currentRole: OrgRole = useMemo(() => {
    if (!session || !currentOrg) return "viewer";
    const member = members.find((m) => m.userId === session.id || m.userEmail.toLowerCase() === session.email.toLowerCase());
    return session.role === "admin" ? "admin" : (member?.role || "viewer");
  }, [session, currentOrg, members]);

  const canEdit = currentRole === "admin" || currentRole === "associate";
  const isAdmin = currentRole === "admin";

  // Switch Organization
  const handleSwitchOrg = async (org: Organization & { role: OrgRole }) => {
    setActiveOrgHeader(org.id);
    setCurrentOrg(org);
    setShowOrgDropdown(false);
    try {
      const orgDetails = await api.getOrganization(org.id);
      setMembers(orgDetails.members);
      setInvites(orgDetails.invites);

      const [requestsRes, projectsRes, runsRes] = await Promise.all([
        api.getContentRequests({ organizationId: org.id }),
        api.getMediaProjects({ organizationId: org.id }),
        api.getPipelineRuns().catch(() => ({ runs: [] as PipelineRun[] }))
      ]);
      setContentRequests(requestsRes.data);
      setMediaProjects(projectsRes.data);
      setPipelineRuns(runsRes.runs);
      showToast(`Switched to ${org.name}`);
    } catch (err) {
      console.error(err);
    }
  };

  // Filtered Content Requests
  const filteredRequests = useMemo(() => {
    return contentRequests.filter((req) => {
      if (requestFilter !== "ALL" && req.status !== requestFilter) return false;
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        return (
          req.title.toLowerCase().includes(query) ||
          req.requesterName.toLowerCase().includes(query) ||
          req.assignedTeam.toLowerCase().includes(query)
        );
      }
      return true;
    });
  }, [contentRequests, requestFilter, searchQuery]);

  // Filtered Media Projects
  const filteredProjects = useMemo(() => {
    let result = mediaProjects.filter((proj) => {
      if (projectTeamFilter !== "ALL" && proj.assignedTeam.toLowerCase() !== projectTeamFilter.toLowerCase()) {
        return false;
      }
      if (projectPrivacyFilter === "PUBLIC" && !proj.isPublic) return false;
      if (projectPrivacyFilter === "PRIVATE" && proj.isPublic) return false;
      if (searchQuery) {
        const query = searchQuery.toLowerCase();
        return (
          proj.title.toLowerCase().includes(query) ||
          proj.assignedTeam.toLowerCase().includes(query) ||
          proj.phases.some((ph) => ph.phase.toLowerCase().includes(query))
        );
      }
      return true;
    });

    result.sort((a, b) => {
      let cmp = 0;
      if (projectSortBy === "dueDate") cmp = a.dueDate.localeCompare(b.dueDate);
      else if (projectSortBy === "title") cmp = a.title.localeCompare(b.title);
      else if (projectSortBy === "lastUpdated") cmp = a.lastUpdated.localeCompare(b.lastUpdated);
      return projectSortOrder === "desc" ? -cmp : cmp;
    });

    return result;
  }, [mediaProjects, projectTeamFilter, projectPrivacyFilter, projectSortBy, projectSortOrder, searchQuery]);

  // Content Request Actions
  const handleAdvanceStage = async (request: ContentRequest) => {
    if (!canEdit) return;
    let nextStage: RequestStage = request.currentStage;
    let nextStatus: RequestStatus = request.status;

    if (request.currentStage === RequestStage.BRIEF) {
      nextStage = RequestStage.REVIEW;
      nextStatus = RequestStatus.IN_REVISION;
    } else if (request.currentStage === RequestStage.REVIEW) {
      nextStage = RequestStage.ASSIGN;
      nextStatus = RequestStatus.PRIORITIZED;
    } else if (request.currentStage === RequestStage.ASSIGN) {
      nextStatus = RequestStatus.COMPLETED;
    }

    try {
      const updated = await api.updateContentRequest(request.id, {
        currentStage: nextStage,
        status: nextStatus
      });
      setContentRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      showToast(`Updated stage for ${request.title}`);
    } catch (err: any) {
      showToast(err.message || "Failed to update request stage");
    }
  };

  const handleDeleteRequest = async (id: string, title: string) => {
    if (!canEdit) return;
    if (!confirm(`Are you sure you want to remove request "${title}"?`)) return;
    try {
      await api.deleteContentRequest(id);
      setContentRequests((prev) => prev.filter((r) => r.id !== id));
      showToast(`Removed request "${title}"`);
    } catch (err: any) {
      showToast(err.message || "Failed to delete request");
    }
  };

  // Media Project Actions
  const handleDeleteProject = async (id: string, title: string) => {
    if (!canEdit) return;
    if (!confirm(`Are you sure you want to remove project "${title}"?`)) return;
    try {
      await api.deleteMediaProject(id);
      setMediaProjects((prev) => prev.filter((p) => p.id !== id));
      showToast(`Removed project "${title}"`);
    } catch (err: any) {
      showToast(err.message || "Failed to delete project");
    }
  };

  const handleCopyInvite = (code: string) => {
    const inviteLink = `${window.location.origin}/?join=${code}`;
    navigator.clipboard.writeText(inviteLink);
    showToast(`Copied invite link (${code})`);
  };

  // Helper for Status Pill
  const renderStatusPill = (status: RequestStatus) => {
    switch (status) {
      case RequestStatus.AWAITING_APPROVAL:
        return <span className="status-pill awaiting-approval">Awaiting Approval</span>;
      case RequestStatus.IN_REVISION:
        return <span className="status-pill in-revision">In Revision</span>;
      case RequestStatus.PLANNING:
        return <span className="status-pill planning">Planning</span>;
      case RequestStatus.PRIORITIZED:
        return <span className="status-pill prioritized">Prioritized</span>;
      case RequestStatus.COMPLETED:
        return <span className="status-pill completed">Completed</span>;
      default:
        return <span className="status-pill">{status}</span>;
    }
  };

  // Helper for Relative Time
  const formatRelativeTime = (isoString: string) => {
    try {
      const diffMs = Date.now() - new Date(isoString).getTime();
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      if (diffHours < 1) return "Just now";
      if (diffHours < 24) return `${diffHours}h ago`;
      const diffDays = Math.floor(diffHours / 24);
      if (diffDays === 1) return "Yesterday";
      if (diffDays < 30) return `${diffDays}d ago`;
      return new Date(isoString).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    } catch {
      return "Recently";
    }
  };

  // Helper for Circular Radial SVG (clickable to jump to corresponding project pipeline step)
  const renderCircularMeter = (phase: ProjectPhaseProgress, index: number, targetProjectId?: string) => {
    const radius = 24;
    const circumference = 2 * Math.PI * radius;
    const strokeDashoffset = circumference - (phase.percentage / 100) * circumference;
    const colorClass = index === 1 ? "secondary" : index > 1 ? "tertiary" : "";
    const targetStep = phaseToPipelineStep(phase.phase);

    return (
      <button
        key={phase.phase}
        type="button"
        className="radial-meter-item clickable"
        title={targetProjectId ? `Open ${phase.phase} in pipeline` : phase.phase}
        onClick={() => targetProjectId && openProjectPipeline(targetProjectId, targetStep)}
      >
        <div className="radial-svg-wrap">
          <svg className="radial-svg" viewBox="0 0 58 58">
            <circle className="radial-bg-circle" cx="29" cy="29" r={radius} fill="none" strokeWidth="4.5" />
            <circle
              className={`radial-progress-circle ${colorClass}`}
              cx="29"
              cy="29"
              r={radius}
              fill="none"
              strokeWidth="4.5"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
            />
          </svg>
          <span className="radial-percent-label">{Math.round(phase.percentage)}%</span>
        </div>
        <span className="radial-phase-title">{phase.phase}</span>
      </button>
    );
  };

  const getProjectRun = (projId: string): PipelineRun | undefined =>
    pipelineRuns.find((r) => r.projectId === projId);

  const getProjectPlayUrl = (project: MediaProject): string | null => {
    if (project.videoUrl) return project.videoUrl;
    const run = getProjectRun(project.id);
    if (!run) return null;
    const fileId =
      run.artifacts.finalVideoFileId ||
      run.artifacts.lipSyncedVideoFileId ||
      run.artifacts.generatedVideoFileId ||
      run.sourceFileIds[0];
    if (!fileId) return null;
    if (run.importedMedia?.[fileId]) {
      return `/api/v1/pipeline/runs/${encodeURIComponent(run.id)}/media/${encodeURIComponent(fileId)}`;
    }
    return `/api/v1/drive/files/${encodeURIComponent(fileId)}/stream?variant=original`;
  };

  const renderProjectPipelinePills = (project: MediaProject) => {
    const run = getProjectRun(project.id);
    return (
      <div className="project-step-pills-cluster" role="group" aria-label={`${project.title} pipeline steps`}>
        {PIPELINE_STEP_PILLS.map((step) => {
          const status = run?.steps[step.id] ?? "pending";
          return (
            <button
              key={step.id}
              type="button"
              className={`project-step-pill status-${status}`}
              title={`${step.label} (${status}) — Click to open in Pipeline Studio`}
              onClick={() => openProjectPipeline(project.id, step.id)}
            >
              <span>{step.short}</span>
              {status === "ready" && <CheckCircle2 size={11} />}
            </button>
          );
        })}
      </div>
    );
  };

  if (authRequired) {
    const returnTo = `${window.location.pathname}${window.location.search}` || "/";
    return (
      <div className="auth-gate-screen">
        <div className="auth-gate-card">
          <div className="auth-gate-logo">
            <Film size={24} />
          </div>
          <h1>Vision AI</h1>
          <p>Sign in with your Google / HaloAndrei account to access OAIFLow Drive, media projects, and the AI video replacement studio.</p>
          <div className="auth-gate-actions">
            <a className="btn-primary auth-gate-btn" href={`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`}>
              Sign in / Choose Google Account
            </a>
            <a className="btn-secondary auth-gate-btn" href="https://haloandrei.com/login">
              Sign in with Email on haloandrei.com
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="vision-ai-app">
      {/* 1. Far Left Nav Bar (Dark Slate) */}
      <aside className={`nav-sidebar ${navExpanded ? "expanded" : ""}`}>
        <div className="nav-brand-container">
          <div className="brand-icon-wrap">
            <Film size={22} />
          </div>
          {navExpanded && (
            <div className="brand-text-block">
              <span className="brand-title">Vision AI</span>
              <span className="brand-sub">Production Hub</span>
            </div>
          )}
        </div>

        <nav className="nav-menu">
          <button
            className={`nav-item ${activeTab === "dashboard" ? "active" : ""}`}
            onClick={() => setActiveTab("dashboard")}
            title="Dashboard"
          >
            <div className="nav-item-icon">
              <LayoutGrid size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Dashboard</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "pipeline" ? "active" : ""}`}
            onClick={() => setActiveTab("pipeline")}
            title="Media Pipeline"
          >
            <div className="nav-item-icon">
              <Sparkles size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Media Pipeline</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "projects" ? "active" : ""}`}
            onClick={() => navigateTab("projects")}
            title="Media Projects"
          >
            <div className="nav-item-icon">
              <Clapperboard size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Projects</span>}
            {navExpanded && mediaProjects.length > 0 && <span className="nav-badge">{mediaProjects.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "requests" ? "active" : ""}`}
            onClick={() => setActiveTab("requests")}
            title="Queued Requests"
          >
            <div className="nav-item-icon">
              <Inbox size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Requests</span>}
            {navExpanded && contentRequests.length > 0 && <span className="nav-badge">{contentRequests.length}</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "calendar" ? "active" : ""}`}
            onClick={() => setActiveTab("calendar")}
            title="Production Calendar"
          >
            <div className="nav-item-icon">
              <CalendarIcon size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Calendar</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "reports" ? "active" : ""}`}
            onClick={() => setActiveTab("reports")}
            title="Analytics & Reports"
          >
            <div className="nav-item-icon">
              <BarChart3 size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Reports</span>}
          </button>

          <button
            className={`nav-item ${activeTab === "team" ? "active" : ""}`}
            onClick={() => setActiveTab("team")}
            title="Team & Roles"
          >
            <div className="nav-item-icon">
              <Users size={18} />
            </div>
            {navExpanded && <span className="nav-item-label">Team & Roles</span>}
          </button>
        </nav>

        <div className="nav-bottom-actions">
          <button
            className="collapse-btn"
            onClick={() => setNavExpanded(!navExpanded)}
            title={navExpanded ? "Collapse Sidebar" : "Expand Sidebar"}
          >
            {navExpanded ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
            {navExpanded && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      {/* App Main Layout */}
      <div className="app-main-layout">
        {/* Top Header Bar */}
        <header className="top-header">
          <div className="header-left-group">
            <div className="header-brand-logo" style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 800, fontSize: "15px", color: "var(--slate-900)" }}>
              <div style={{ width: "28px", height: "28px", borderRadius: "6px", background: "linear-gradient(135deg, #6366F1, #06B6D4)", display: "grid", placeItems: "center", color: "#FFF" }}>
                <Film size={16} />
              </div>
              <span>Vision AI</span>
            </div>

            <div className="header-tabs">
              <button
                className={`header-tab-btn ${activeTab === "dashboard" ? "active" : ""}`}
                onClick={() => setActiveTab("dashboard")}
              >
                Dashboard
              </button>
              <button
                className={`header-tab-btn ${activeTab === "pipeline" ? "active" : ""}`}
                onClick={() => setActiveTab("pipeline")}
              >
                Media Pipeline
              </button>
              <button
                className={`header-tab-btn ${activeTab === "projects" ? "active" : ""}`}
                onClick={() => navigateTab("projects")}
              >
                Projects
              </button>
              <button
                className={`header-tab-btn ${activeTab === "requests" ? "active" : ""}`}
                onClick={() => setActiveTab("requests")}
              >
                Requests
              </button>
              <button
                className={`header-tab-btn ${activeTab === "calendar" ? "active" : ""}`}
                onClick={() => setActiveTab("calendar")}
              >
                Calendar
              </button>
              <button
                className={`header-tab-btn ${activeTab === "reports" ? "active" : ""}`}
                onClick={() => setActiveTab("reports")}
              >
                Reports
              </button>
            </div>

            <div className="search-box-wrap">
              <Search className="search-icon" size={14} />
              <input
                type="text"
                className="search-input"
                placeholder="Search projects, requests, teams..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button className="search-clear" onClick={() => setSearchQuery("")}>
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="header-right-group">
            {/* Active Org Selector */}
            <div className="desktop-org-selector" style={{ position: "relative" }}>
              <button className="org-selector-btn" onClick={() => setShowOrgDropdown(!showOrgDropdown)}>
                <ShieldCheck size={14} color="#6366F1" />
                <span>{currentOrg?.name || "Select Org"}</span>
                <span className={`org-badge-role ${currentRole}`}>{currentRole}</span>
              </button>

              {showOrgDropdown && (
                <div className="profile-menu-dropdown" style={{ left: 0, right: "auto", width: "240px" }}>
                  <div className="profile-menu-header">
                    <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--slate-400)", textTransform: "uppercase" }}>
                      Organizations
                    </span>
                  </div>
                  {organizations.map((org) => (
                    <button
                      key={org.id}
                      className="menu-item-btn"
                      style={{ fontWeight: org.id === currentOrg?.id ? 700 : 500 }}
                      onClick={() => handleSwitchOrg(org)}
                    >
                      <ShieldCheck size={14} />
                      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{org.name}</span>
                      <span className={`org-badge-role ${org.role}`}>{org.role}</span>
                    </button>
                  ))}
                  <div style={{ borderTop: "1px solid var(--slate-100)", marginTop: "4px", paddingTop: "4px" }}>
                    <button
                      className="menu-item-btn"
                      onClick={() => {
                        setShowOrgDropdown(false);
                        setShowOrgModal(true);
                      }}
                    >
                      <Plus size={14} />
                      <span>Create New Organization</span>
                    </button>
                    <button
                      className="menu-item-btn"
                      onClick={() => {
                        setShowOrgDropdown(false);
                        setShowJoinOrgModal(true);
                      }}
                    >
                      <UserPlus size={14} />
                      <span>Join with Invite Code</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Actions (Desktop button + Mobile multi-action menu) */}
            {canEdit && (
              <>
                <button
                  type="button"
                  className="btn-primary header-new-project-btn desktop-only-create"
                  onClick={() => setShowNewProjectModal(true)}
                >
                  <Plus size={15} />
                  <span className="new-project-label">New Project</span>
                </button>

                <div className="mobile-create-menu-wrap" style={{ position: "relative" }}>
                  <button
                    type="button"
                    className="btn-primary mobile-create-trigger-btn"
                    aria-label="Quick actions"
                    onClick={() => {
                      setShowMobileCreateMenu((v) => !v);
                      setShowProfileMenu(false);
                      setShowNotifications(false);
                    }}
                  >
                    <Plus size={15} />
                    <span>Actions</span>
                  </button>

                  {showMobileCreateMenu && (
                    <div className="profile-menu-dropdown mobile-actions-dropdown">
                      <div className="profile-menu-header">
                        <strong style={{ fontSize: "12px", display: "block" }}>Create & Run</strong>
                      </div>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowMobileCreateMenu(false);
                          setEditingProject(null);
                          setShowNewProjectModal(true);
                        }}
                      >
                        <Clapperboard size={14} />
                        <span>New Media Project</span>
                      </button>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowMobileCreateMenu(false);
                          openProjectPipeline(selectedProjectId, "extract");
                        }}
                      >
                        <Sparkles size={14} />
                        <span>Open AI Pipeline & Upload Media</span>
                      </button>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowMobileCreateMenu(false);
                          setShowNewRequestModal(true);
                        }}
                      >
                        <Inbox size={14} />
                        <span>New Content Request</span>
                      </button>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowMobileCreateMenu(false);
                          setShowOrgModal(true);
                        }}
                      >
                        <Plus size={14} />
                        <span>Create New Organization</span>
                      </button>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowMobileCreateMenu(false);
                          setShowJoinOrgModal(true);
                        }}
                      >
                        <UserPlus size={14} />
                        <span>Join Organization (Invite Code)</span>
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* Notifications Bell */}
            <div style={{ position: "relative" }}>
              <button
                className="icon-btn"
                onClick={() => setShowNotifications(!showNotifications)}
                title="Notifications"
              >
                <Clock size={18} />
                {notifications.some((n) => !n.read) && <span className="badge-dot" />}
              </button>

              {showNotifications && (
                <div className="notifications-dropdown">
                  <div className="notif-header">
                    <span>Notifications</span>
                    <button
                      style={{ fontSize: "11px", color: "var(--primary-600)", fontWeight: 600 }}
                      onClick={async () => {
                        await api.clearNotifications();
                        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                      }}
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="notif-list">
                    {notifications.length === 0 ? (
                      <div style={{ padding: "20px", textAlign: "center", fontSize: "12px", color: "var(--slate-400)" }}>
                        No new notifications
                      </div>
                    ) : (
                      notifications.map((notif) => (
                        <div key={notif.id} className={`notif-item ${notif.read ? "" : "unread"}`}>
                          <span className="notif-item-title">{notif.title}</span>
                          <span className="notif-item-msg">{notif.message}</span>
                          <span className="notif-item-time">{formatRelativeTime(notif.createdAt)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div style={{ position: "relative" }}>
              <button
                type="button"
                className="user-profile-btn"
                aria-label="Account menu"
                onClick={() => setShowProfileMenu(!showProfileMenu)}
              >
                <div className="user-avatar-circle">
                  {(session?.displayName || "U")[0].toUpperCase()}
                </div>
                <span className="user-display-name">{session?.displayName || "Account"}</span>
              </button>

              {showProfileMenu && (
                <div className="profile-menu-dropdown">
                  <div className="profile-menu-header">
                    <strong style={{ fontSize: "13px", display: "block" }}>{session?.displayName}</strong>
                    <span style={{ fontSize: "11px", color: "var(--slate-500)", display: "block", wordBreak: "break-all" }}>
                      {session?.email}
                    </span>
                    <span className={`quota-pill ${session?.quotaAllowed ? "allowed" : "restricted"}`}>
                      {session?.quotaAllowed ? "Pipeline Quota Active" : "Viewer · No Pipeline Quota"}
                    </span>
                  </div>

                  {organizations.length > 0 && (
                    <div className="mobile-org-menu-section">
                      <span className="mobile-org-menu-label">Organization</span>
                      {organizations.map((org) => (
                        <button
                          key={org.id}
                          type="button"
                          className="menu-item-btn"
                          style={{ fontWeight: org.id === currentOrg?.id ? 700 : 500 }}
                          onClick={() => {
                            setShowProfileMenu(false);
                            void handleSwitchOrg(org);
                          }}
                        >
                          <ShieldCheck size={14} />
                          <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{org.name}</span>
                          <span className={`org-badge-role ${org.role}`}>{org.role}</span>
                        </button>
                      ))}
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowProfileMenu(false);
                          setShowOrgModal(true);
                        }}
                      >
                        <Plus size={14} />
                        <span>Create New Organization</span>
                      </button>
                      <button
                        type="button"
                        className="menu-item-btn"
                        onClick={() => {
                          setShowProfileMenu(false);
                          setShowJoinOrgModal(true);
                        }}
                      >
                        <UserPlus size={14} />
                        <span>Join with Invite Code</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    className="menu-item-btn mobile-only-menu-item"
                    onClick={() => {
                      setShowProfileMenu(false);
                      navigateTab("calendar");
                    }}
                  >
                    <CalendarIcon size={14} />
                    <span>Production Calendar</span>
                  </button>
                  <button
                    type="button"
                    className="menu-item-btn mobile-only-menu-item"
                    onClick={() => {
                      setShowProfileMenu(false);
                      navigateTab("reports");
                    }}
                  >
                    <BarChart3 size={14} />
                    <span>Analytics & Reports</span>
                  </button>

                  <button
                    type="button"
                    className="menu-item-btn"
                    onClick={() => {
                      setShowProfileMenu(false);
                      setActiveTab("team");
                    }}
                  >
                    <Users size={14} />
                    <span>Manage Team & Invites</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      className="menu-item-btn"
                      onClick={() => {
                        setShowProfileMenu(false);
                        setShowInviteModal(true);
                      }}
                    >
                      <Share2 size={14} />
                      <span>Generate Invite Link</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="menu-item-btn"
                    style={{ borderTop: "1px solid var(--slate-100)", marginTop: "4px" }}
                    onClick={() => void handleSwitchAccount()}
                  >
                    <RefreshCw size={14} />
                    <span>Switch Account</span>
                  </button>
                  <button
                    type="button"
                    className="menu-item-btn"
                    style={{ color: "#E11D48" }}
                    onClick={() => void handleLogout()}
                  >
                    <LogOut size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* 2-Pane Content Area (Queue Sidebar + Main Grid Workspace) */}
        {activeTab === "dashboard" && (
          <div className="workspace-container">
            {/* 2. Queued Content Requests Sidebar (Left Column) */}
            <aside className="requests-sidebar">
              <div className="sidebar-header">
                <div className="sidebar-title-row">
                  <span className="sidebar-title">
                    <Inbox size={16} />
                    Queued Content Requests
                    <span className="count-pill">{contentRequests.length}</span>
                  </span>
                  {canEdit && (
                    <button
                      className="action-btn-sm"
                      style={{ color: "var(--primary-600)", borderColor: "var(--primary-200)", backgroundColor: "var(--primary-50)" }}
                      onClick={() => setShowNewRequestModal(true)}
                    >
                      <Plus size={13} style={{ display: "inline", verticalAlign: "middle" }} /> Request
                    </button>
                  )}
                </div>

                <div className="request-filter-pills">
                  {["ALL", RequestStatus.AWAITING_APPROVAL, RequestStatus.IN_REVISION, RequestStatus.PLANNING, RequestStatus.PRIORITIZED, RequestStatus.COMPLETED].map(
                    (filterKey) => (
                      <button
                        key={filterKey}
                        className={`filter-pill ${requestFilter === filterKey ? "active" : ""}`}
                        onClick={() => setRequestFilter(filterKey)}
                      >
                        {filterKey === "ALL" ? "All" : filterKey.replace(/_/g, " ").toLowerCase()}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="requests-card-list">
                {filteredRequests.length === 0 ? (
                  <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--slate-400)", fontSize: "12px" }}>
                    No content requests found.
                  </div>
                ) : (
                  filteredRequests.map((req) => {
                    const stageOrder = [RequestStage.BRIEF, RequestStage.REVIEW, RequestStage.ASSIGN];
                    const currentIndex = stageOrder.indexOf(req.currentStage);

                    return (
                      <article key={req.id} className="request-card">
                        <div className="card-top-row">
                          <div className="card-title-group">
                            <h3 className="request-card-title">{req.title}</h3>
                            <span className="request-card-requester">Requested by {req.requesterName}</span>
                          </div>
                          {canEdit && (
                            <button
                              className="card-menu-btn"
                              onClick={() => handleDeleteRequest(req.id, req.title)}
                              title="Delete request"
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>

                        {/* Linear Progress Tracker: Brief -> Review -> Assign */}
                        <div className="linear-progress-tracker">
                          <div className="tracker-line" />
                          <div
                            className="tracker-line-fill"
                            style={{
                              width:
                                currentIndex === 0 ? "0%" : currentIndex === 1 ? "50%" : "calc(100% - 40px)"
                            }}
                          />

                          {stageOrder.map((st, idx) => {
                            const isCompleted = idx < currentIndex || req.status === RequestStatus.COMPLETED;
                            const isCurrent = idx === currentIndex && req.status !== RequestStatus.COMPLETED;

                            return (
                              <button
                                key={st}
                                className={`tracker-step ${isCompleted ? "completed" : isCurrent ? "current" : ""}`}
                                onClick={() => canEdit && handleAdvanceStage(req)}
                                title={canEdit ? "Advance stage" : undefined}
                                disabled={!canEdit}
                              >
                                <div className="step-node">
                                  {isCompleted ? <CheckCircle2 size={12} /> : idx + 1}
                                </div>
                                <span className="step-label">{st}</span>
                              </button>
                            );
                          })}
                        </div>

                        {/* Footer Metadata */}
                        <div className="card-footer-row">
                          <span className="team-badge-label">
                            Production Team: <strong>{req.assignedTeam}</strong>
                          </span>
                          {renderStatusPill(req.status)}
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </aside>

            {/* 3. Media Projects Grid (Main Workspace) */}
            <main className="main-workspace">
              {/* Mobile Quick Actions & Search Bar */}
              <div className="mobile-quick-bar">
                <div className="mobile-quick-actions-row">
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => {
                          setEditingProject(null);
                          setShowNewProjectModal(true);
                        }}
                      >
                        <Plus size={14} />
                        <span>New Project</span>
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => setShowNewRequestModal(true)}
                      >
                        <Inbox size={14} />
                        <span>New Request</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => openProjectPipeline(mediaProjects[0]?.id, "extract")}
                  >
                    <Sparkles size={14} />
                    <span>AI Pipeline</span>
                  </button>
                </div>
                <div className="mobile-search-row">
                  <Search size={14} className="mobile-search-icon" />
                  <input
                    type="text"
                    className="search-input mobile-search-input"
                    placeholder="Search projects, requests, teams..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  {searchQuery && (
                    <button type="button" className="icon-btn" onClick={() => setSearchQuery("")}>
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              <div className="workspace-controls-bar">
                <div className="workspace-heading-block">
                  <h1>Media Projects</h1>
                  <p>Track production pipelines, multi-phase depletion charts, and delivery milestones</p>
                </div>

                <div className="workspace-filters">
                  <select
                    className="filter-select"
                    value={projectTeamFilter}
                    onChange={(e) => setProjectTeamFilter(e.target.value)}
                  >
                    <option value="ALL">All Teams</option>
                    <option value="Team Alpha">Team Alpha</option>
                    <option value="Team Bravo">Team Bravo</option>
                    <option value="Team Charlie">Team Charlie</option>
                  </select>

                  <select
                    className="filter-select"
                    value={projectPrivacyFilter}
                    onChange={(e) => setProjectPrivacyFilter(e.target.value)}
                  >
                    <option value="ALL">All Visibility</option>
                    <option value="PUBLIC">Public Only</option>
                    <option value="PRIVATE">Private Only</option>
                  </select>

                  <select
                    className="filter-select"
                    value={projectSortBy}
                    onChange={(e) => setProjectSortBy(e.target.value as any)}
                  >
                    <option value="dueDate">Sort by Due Date</option>
                    <option value="title">Sort by Title</option>
                    <option value="lastUpdated">Sort by Last Updated</option>
                  </select>

                  <button
                    className="btn-secondary"
                    onClick={() => setProjectSortOrder(projectSortOrder === "asc" ? "desc" : "asc")}
                    title="Toggle Sort Order"
                  >
                    {projectSortOrder === "asc" ? "Asc ↑" : "Desc ↓"}
                  </button>
                </div>
              </div>

              {/* Projects Grid Container */}
              <div className="projects-grid">
                {filteredProjects.length === 0 ? (
                  <div
                    style={{
                      gridColumn: "1 / -1",
                      padding: "60px 20px",
                      textAlign: "center",
                      backgroundColor: "#FFFFFF",
                      borderRadius: "12px",
                      border: "1px dashed var(--slate-300)"
                    }}
                  >
                    <Film size={32} color="var(--slate-400)" style={{ margin: "0 auto 12px" }} />
                    <h3 style={{ fontSize: "15px", color: "var(--slate-700)", marginBottom: "4px" }}>
                      No media projects found
                    </h3>
                    <p style={{ fontSize: "12px", color: "var(--slate-400)", marginBottom: "16px" }}>
                      Create a project or adjust your active search and filter options.
                    </p>
                    {canEdit && (
                      <button className="btn-primary" onClick={() => setShowNewProjectModal(true)}>
                        <Plus size={14} />
                        <span>Create Project</span>
                      </button>
                    )}
                  </div>
                ) : (
                  filteredProjects.map((project) => (
                    <article key={project.id} className="project-card">
                      {/* 16:9 Media Thumbnail */}
                      <div className="project-thumbnail-wrap">
                        {project.thumbnailUrl ? (
                          <img
                            src={project.thumbnailUrl}
                            alt={project.title}
                            className="project-thumbnail-img"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src =
                                "https://images.unsplash.com/photo-1536240478700-b869070f9279?auto=format&fit=crop&w=800&q=80";
                            }}
                          />
                        ) : (
                          <div className="project-cover-empty">
                            <Film size={28} />
                          </div>
                        )}
                        <div className="thumbnail-gradient-overlay">
                          <div className="thumbnail-top-badges">
                            <span className={`visibility-badge ${project.isPublic ? "public" : "private"}`}>
                              {project.isPublic ? <Globe size={11} /> : <Lock size={11} />}
                              {project.isPublic ? "Public" : "Private"}
                            </span>
                          </div>

                          <button
                            className="play-center-btn"
                            onClick={() => {
                              const playUrl = getProjectPlayUrl(project);
                              if (playUrl) {
                                setPlayingVideo({ title: project.title, url: playUrl });
                              } else {
                                openProjectPipeline(project.id, "extract");
                              }
                            }}
                            title={getProjectPlayUrl(project) ? "Play Video Preview" : "Open Project Pipeline"}
                          >
                            <Play size={18} fill="currentColor" />
                          </button>

                          <button
                            type="button"
                            className="thumbnail-title-overlay clickable-title"
                            onClick={() => openProjectPipeline(project.id, "extract")}
                          >
                            {project.title}
                          </button>
                        </div>
                      </div>

                      {/* Project Body & Pipeline Step Pills */}
                      <div className="project-body">
                        {renderProjectPipelinePills(project)}

                        <div className="circular-progress-cluster">
                          {project.phases.map((phase, idx) => renderCircularMeter(phase, idx, project.id))}
                        </div>

                        {/* Card Footer */}
                        <div className="project-card-footer">
                          <div className="footer-meta-line">
                            <span className="meta-assigned">Assigned to: {project.assignedTeam}</span>
                            <span className="meta-due">
                              Due: {new Date(project.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                            </span>
                          </div>
                          <div className="footer-meta-line">
                            <span className="meta-updated">Last Updated: {formatRelativeTime(project.lastUpdated)}</span>
                          </div>
                        </div>

                        <div className="project-primary-links">
                          <button
                            type="button"
                            className="action-btn-sm project-open-pipeline-btn"
                            onClick={() => openProjectPipeline(project.id, "extract")}
                          >
                            <Sparkles size={12} /> Open pipeline
                          </button>
                          <a
                            className="action-btn-sm project-output-link"
                            href={`/?tab=projects&projectId=${encodeURIComponent(project.id)}`}
                            onClick={(e) => {
                              e.preventDefault();
                              openProjectOutputs(project.id);
                            }}
                          >
                            Pipeline outputs
                          </a>
                        </div>
                        {/* Card Action Toolbar */}
                        {canEdit && (
                          <div className="project-card-actions">
                            <button
                              className="action-btn-sm"
                              onClick={() => setProgressModalProject(project)}
                              title="Update Progress"
                            >
                              Progress
                            </button>
                            <button
                              className="action-btn-sm"
                              onClick={() => {
                                setEditingProject(project);
                                setShowNewProjectModal(true);
                              }}
                              title="Edit Project"
                            >
                              Edit
                            </button>
                            <button
                              className="action-btn-sm danger"
                              onClick={() => handleDeleteProject(project.id, project.title)}
                              title="Delete Project"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))
                )}
              </div>
            </main>
          </div>
        )}

        {/* Alternate Tab: Projects View */}
        {activeTab === "projects" && viewedProject && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <ProjectPipelineOutputs
                key={viewedProject.id}
                project={viewedProject}
                onBackToProjects={() => navigateTab("projects")}
                onOpenPipeline={(step) => openProjectPipeline(viewedProject.id, step ?? "extract")}
              />
            </main>
          </div>
        )}
        {activeTab === "projects" && !viewedProject && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <div className="workspace-controls-bar">
                <div className="workspace-heading-block">
                  <h1>All Media Projects ({filteredProjects.length})</h1>
                  <p>Comprehensive grid of current production projects and radial metrics</p>
                </div>
                {canEdit && (
                  <button className="btn-primary" onClick={() => setShowNewProjectModal(true)}>
                    <Plus size={14} />
                    <span>New Project</span>
                  </button>
                )}
              </div>

              <div className="projects-grid">
                {filteredProjects.map((project) => (
                  <article key={project.id} className="project-card">
                    <div className="project-thumbnail-wrap">
                      {project.thumbnailUrl ? (
                        <img src={project.thumbnailUrl} alt={project.title} className="project-thumbnail-img" />
                      ) : (
                        <div className="project-cover-empty">
                          <Film size={28} />
                        </div>
                      )}
                      <div className="thumbnail-gradient-overlay">
                        <span className={`visibility-badge ${project.isPublic ? "public" : "private"}`}>
                          {project.isPublic ? <Globe size={11} /> : <Lock size={11} />}
                          {project.isPublic ? "Public" : "Private"}
                        </span>
                        <button
                          className="play-center-btn"
                          onClick={() => {
                            const playUrl = getProjectPlayUrl(project);
                            if (playUrl) {
                              setPlayingVideo({ title: project.title, url: playUrl });
                            } else {
                              openProjectPipeline(project.id, "extract");
                            }
                          }}
                        >
                          <Play size={18} fill="currentColor" />
                        </button>
                        <button
                          type="button"
                          className="thumbnail-title-overlay clickable-title"
                          onClick={() => openProjectPipeline(project.id, "extract")}
                        >
                          {project.title}
                        </button>
                      </div>
                    </div>
                    <div className="project-body">
                      {renderProjectPipelinePills(project)}
                      <div className="circular-progress-cluster">
                        {project.phases.map((phase, idx) => renderCircularMeter(phase, idx, project.id))}
                      </div>
                      <div className="project-card-footer">
                        <div className="footer-meta-line">
                          <span className="meta-assigned">Assigned: {project.assignedTeam}</span>
                          <span className="meta-due">
                            Due: {new Date(project.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </span>
                        </div>
                      </div>
                      <div className="project-primary-links">
                        <button
                          type="button"
                          className="action-btn-sm project-open-pipeline-btn"
                          onClick={() => openProjectPipeline(project.id, "extract")}
                        >
                          <Sparkles size={12} /> Open pipeline
                        </button>
                        <a
                          className="action-btn-sm project-output-link"
                          href={`/?tab=projects&projectId=${encodeURIComponent(project.id)}`}
                          onClick={(e) => {
                            e.preventDefault();
                            openProjectOutputs(project.id);
                          }}
                        >
                          Pipeline outputs
                        </a>
                      </div>
                      {canEdit && (
                        <div className="project-card-actions">
                          <button className="action-btn-sm" onClick={() => setProgressModalProject(project)}>
                            Update Progress
                          </button>
                          <button
                            className="action-btn-sm"
                            onClick={() => {
                              setEditingProject(project);
                              setShowNewProjectModal(true);
                            }}
                          >
                            Edit
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </main>
          </div>
        )}

        {/* Alternate Tab: Requests View */}
        {activeTab === "requests" && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <div className="workspace-controls-bar">
                <div className="workspace-heading-block">
                  <h1>Content Requests Queue ({contentRequests.length})</h1>
                  <p>Track incoming requests, creative briefs, reviews, and team assignments</p>
                </div>
                {canEdit && (
                  <button className="btn-primary" onClick={() => setShowNewRequestModal(true)}>
                    <Plus size={14} />
                    <span>Create Request</span>
                  </button>
                )}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: "16px" }}>
                {contentRequests.map((req) => (
                  <article key={req.id} className="request-card">
                    <div className="card-top-row">
                      <div className="card-title-group">
                        <h3 className="request-card-title">{req.title}</h3>
                        <span className="request-card-requester">Requested by {req.requesterName}</span>
                      </div>
                      {canEdit && (
                        <button
                          className="card-menu-btn"
                          onClick={() => handleDeleteRequest(req.id, req.title)}
                          title="Delete request"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    <div className="linear-progress-tracker">
                      <div className="tracker-line" />
                      <div
                        className="tracker-line-fill"
                        style={{
                          width:
                            req.currentStage === RequestStage.BRIEF
                              ? "0%"
                              : req.currentStage === RequestStage.REVIEW
                              ? "50%"
                              : "calc(100% - 40px)"
                        }}
                      />
                      {[RequestStage.BRIEF, RequestStage.REVIEW, RequestStage.ASSIGN].map((st, idx) => (
                        <button
                          key={st}
                          className={`tracker-step ${
                            req.currentStage === st || req.status === RequestStatus.COMPLETED ? "completed" : ""
                          }`}
                          onClick={() => canEdit && handleAdvanceStage(req)}
                        >
                          <div className="step-node">{idx + 1}</div>
                          <span className="step-label">{st}</span>
                        </button>
                      ))}
                    </div>

                    <div className="card-footer-row">
                      <span className="team-badge-label">
                        Team: <strong>{req.assignedTeam}</strong>
                      </span>
                      {renderStatusPill(req.status)}
                    </div>
                  </article>
                ))}
              </div>
            </main>
          </div>
        )}

        {/* Alternate Tab: Calendar View */}
        {activeTab === "calendar" && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <div className="workspace-heading-block" style={{ marginBottom: "20px" }}>
                <h1>Production Milestones & Calendar</h1>
                <p>Timeline of project deliveries, review rounds, and content request dates</p>
              </div>

              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  borderRadius: "12px",
                  border: "1px solid var(--slate-200)",
                  padding: "24px"
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
                  {mediaProjects.map((p) => (
                    <div
                      key={p.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "12px 16px",
                        borderRadius: "8px",
                        backgroundColor: "var(--slate-50)",
                        border: "1px solid var(--slate-200)"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
                        <Film size={18} color="var(--primary-600)" />
                        <div>
                          <strong style={{ fontSize: "13px", display: "block" }}>{p.title}</strong>
                          <span style={{ fontSize: "11px", color: "var(--slate-500)" }}>Team: {p.assignedTeam}</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <span style={{ fontSize: "12px", fontWeight: 700, color: "var(--primary-600)" }}>
                          Due {new Date(p.dueDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                        </span>
                        <span className={`visibility-badge ${p.isPublic ? "public" : "private"}`}>
                          {p.isPublic ? "Public" : "Private"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </main>
          </div>
        )}

        {/* Alternate Tab: Reports View */}
        {activeTab === "reports" && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <div className="workspace-heading-block" style={{ marginBottom: "24px" }}>
                <h1>Production Analytics & Reports</h1>
                <p>Metrics on phase progression, team workloads, and request throughput</p>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", marginBottom: "24px" }}>
                <div style={{ backgroundColor: "#FFFFFF", padding: "20px", borderRadius: "12px", border: "1px solid var(--slate-200)" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--slate-400)", textTransform: "uppercase" }}>Total Projects</span>
                  <strong style={{ fontSize: "28px", display: "block", marginTop: "4px", color: "var(--slate-900)" }}>{mediaProjects.length}</strong>
                </div>
                <div style={{ backgroundColor: "#FFFFFF", padding: "20px", borderRadius: "12px", border: "1px solid var(--slate-200)" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--slate-400)", textTransform: "uppercase" }}>Queued Requests</span>
                  <strong style={{ fontSize: "28px", display: "block", marginTop: "4px", color: "var(--primary-600)" }}>{contentRequests.length}</strong>
                </div>
                <div style={{ backgroundColor: "#FFFFFF", padding: "20px", borderRadius: "12px", border: "1px solid var(--slate-200)" }}>
                  <span style={{ fontSize: "11px", fontWeight: 700, color: "var(--slate-400)", textTransform: "uppercase" }}>Active Members</span>
                  <strong style={{ fontSize: "28px", display: "block", marginTop: "4px", color: "var(--accent-sky)" }}>{members.length}</strong>
                </div>
              </div>
            </main>
          </div>
        )}

        {/* Alternate Tab: Team & Roles View */}
        {activeTab === "pipeline" && (!projectId || viewedProject || mediaProjects.length === 0) && (
          <div className="workspace-container pipeline-container">
            <MediaPipelineStudio
              canEdit={canEdit}
              quotaAllowed={session?.quotaAllowed ?? true}
              userEmail={session?.email}
              projects={filteredProjects.length > 0 ? filteredProjects : mediaProjects}
              initialCampaignId={initialQuery.get("campaignId") || undefined}
              initialProjectId={viewedProject?.id}
              initialProjectTitle={viewedProject?.title}
              initialStep={selectedPipelineStep}
              initialStepNonce={stepNonce}
              initialFolderName={initialQuery.get("folder") || "Vision AI Studio"}
              returnUrl={initialQuery.get("returnUrl") || undefined}
              onSelectProject={(projId, step) => openProjectPipeline(projId, step ?? selectedPipelineStep ?? "extract")}
              onCreateProject={() => {
                setEditingProject(null);
                setShowNewProjectModal(true);
              }}
              onRunChange={(updatedRun) => {
                setPipelineRuns((prev) =>
                  prev.some((r) => r.id === updatedRun.id)
                    ? prev.map((r) => (r.id === updatedRun.id ? updatedRun : r))
                    : [updatedRun, ...prev]
                );
              }}
              onToast={showToast}
              onInspectVideo={(video) => setPlayingVideo(video)}
            />
          </div>
        )}

        {activeTab === "team" && (
          <div className="workspace-container">
            <main className="main-workspace" style={{ width: "100%" }}>
              <div className="workspace-controls-bar">
                <div className="workspace-heading-block">
                  <h1>{currentOrg?.name} - Members & Roles</h1>
                  <p>Assign organization roles (Admin, Associate, Viewer) and invite collaborators</p>
                </div>
                {isAdmin && (
                  <div style={{ display: "flex", gap: "10px" }}>
                    <button className="btn-secondary" onClick={() => handleCopyInvite(currentOrg?.inviteCode || "")}>
                      <Copy size={14} />
                      <span>Copy General Join Link</span>
                    </button>
                    <button className="btn-primary" onClick={() => setShowInviteModal(true)}>
                      <Share2 size={14} />
                      <span>Create Role Invite</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Members Table */}
              <div
                style={{
                  backgroundColor: "#FFFFFF",
                  borderRadius: "12px",
                  border: "1px solid var(--slate-200)",
                  overflow: "hidden",
                  marginBottom: "24px"
                }}
              >
                <div style={{ padding: "16px 20px", borderBottom: "1px solid var(--slate-200)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <strong style={{ fontSize: "14px" }}>Active Organization Members ({members.length})</strong>
                  <span style={{ fontSize: "12px", color: "var(--slate-500)" }}>General Invite Code: <code style={{ fontWeight: 700 }}>{currentOrg?.inviteCode}</code></span>
                </div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {members.map((member) => (
                    <div
                      key={member.userId}
                      style={{
                        padding: "14px 20px",
                        borderBottom: "1px solid var(--slate-100)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "16px"
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        <div className="user-avatar-circle">{member.userName[0].toUpperCase()}</div>
                        <div>
                          <strong style={{ fontSize: "13px", display: "block" }}>{member.userName}</strong>
                          <span style={{ fontSize: "11px", color: "var(--slate-500)" }}>{member.userEmail}</span>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                        {isAdmin && member.userId !== session?.id ? (
                          <select
                            className="form-select"
                            style={{ width: "130px", height: "32px", padding: "0 8px", fontSize: "12px" }}
                            value={member.role}
                            onChange={async (e) => {
                              const newRole = e.target.value as OrgRole;
                              try {
                                if (currentOrg) {
                                  await api.updateMemberRole(currentOrg.id, member.userId, newRole);
                                  setMembers((prev) =>
                                    prev.map((m) => (m.userId === member.userId ? { ...m, role: newRole } : m))
                                  );
                                  showToast(`Updated role for ${member.userName} to ${newRole}`);
                                }
                              } catch (err: any) {
                                showToast(err.message || "Failed to update role");
                              }
                            }}
                          >
                            <option value="admin">Admin</option>
                            <option value="associate">Associate</option>
                            <option value="viewer">Viewer</option>
                          </select>
                        ) : (
                          <span className={`org-badge-role ${member.role}`}>{member.role}</span>
                        )}

                        {isAdmin && member.userId !== session?.id && (
                          <button
                            className="action-btn-sm danger"
                            onClick={async () => {
                              if (!confirm(`Remove ${member.userName} from organization?`)) return;
                              if (currentOrg) {
                                try {
                                  await api.removeMember(currentOrg.id, member.userId);
                                  setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
                                  showToast(`Removed ${member.userName}`);
                                } catch (err: any) {
                                  showToast(err.message || "Failed to remove member");
                                }
                              }
                            }}
                            title="Remove Member"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Active Role Invites */}
              {isAdmin && invites.length > 0 && (
                <div
                  style={{
                    backgroundColor: "#FFFFFF",
                    borderRadius: "12px",
                    border: "1px solid var(--slate-200)",
                    padding: "20px"
                  }}
                >
                  <strong style={{ fontSize: "14px", display: "block", marginBottom: "14px" }}>
                    Active Role Invite Links
                  </strong>
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {invites.map((inv) => (
                      <div
                        key={inv.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          padding: "10px 14px",
                          borderRadius: "8px",
                          backgroundColor: "var(--slate-50)",
                          border: "1px solid var(--slate-200)"
                        }}
                      >
                        <div>
                          <code style={{ fontSize: "12px", fontWeight: 700 }}>{inv.code}</code>
                          <span style={{ marginLeft: "12px", fontSize: "11px", color: "var(--slate-500)" }}>
                            Grants: <strong className={`org-badge-role ${inv.role}`}>{inv.role}</strong>
                          </span>
                        </div>
                        <button className="action-btn-sm" onClick={() => handleCopyInvite(inv.code)}>
                          <Copy size={12} /> Copy Link
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </main>
          </div>
        )}

        {/* Simplified Mobile Bottom Navigation */}
        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === "dashboard" ? "active" : ""}`}
            onClick={() => navigateTab("dashboard")}
          >
            <LayoutGrid size={18} />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === "pipeline" ? "active" : ""}`}
            onClick={() => navigateTab("pipeline")}
          >
            <Sparkles size={18} />
            <span>Pipeline</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === "projects" ? "active" : ""}`}
            onClick={() => navigateTab("projects")}
          >
            <Clapperboard size={18} />
            <span>Projects</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === "requests" ? "active" : ""}`}
            onClick={() => navigateTab("requests")}
          >
            <Inbox size={18} />
            <span>Requests</span>
          </button>
          <button
            type="button"
            className={`mobile-nav-btn ${activeTab === "team" ? "active" : ""}`}
            onClick={() => navigateTab("team")}
          >
            <Users size={18} />
            <span>Team</span>
          </button>
        </nav>
      </div>

      {/* Video Preview Modal */}
      {playingVideo && (
        <div className="modal-overlay" onClick={() => setPlayingVideo(null)}>
          <div className="modal-dialog video-modal-dialog" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ borderColor: "#334155" }}>
              <span className="modal-title" style={{ color: "#FFFFFF" }}>{playingVideo.title}</span>
              <button onClick={() => setPlayingVideo(null)} style={{ color: "#94A3B8" }}>
                <X size={18} />
              </button>
            </div>
            <div className="video-container">
              <video src={playingVideo.url} controls autoPlay className="video-element" />
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Content Request Modal */}
      {showNewRequestModal && (
        <ContentRequestModal
          onClose={() => setShowNewRequestModal(false)}
          onSubmit={async (data) => {
            try {
              if (currentOrg) {
                const created = await api.createContentRequest({
                  ...data,
                  organizationId: currentOrg.id
                });
                setContentRequests((prev) => [created, ...prev]);
                showToast(`Request "${created.title}" queued`);
                setShowNewRequestModal(false);
              }
            } catch (err: any) {
              showToast(err.message || "Failed to create request");
            }
          }}
        />
      )}

      {/* Create / Edit Media Project Modal */}
      {showNewProjectModal && (
        <MediaProjectModal
          editingProject={editingProject}
          onClose={() => {
            setShowNewProjectModal(false);
            setEditingProject(null);
          }}
          onSubmit={async (data) => {
            try {
              if (editingProject) {
                const updated = await api.updateMediaProject(editingProject.id, data);
                setMediaProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
                showToast(`Updated "${updated.title}"`);
              } else if (currentOrg) {
                const { coverFileId, coverFolderId, coverOrientation, ...projectPayload } = data;
                const created = await api.createMediaProject({
                  ...projectPayload,
                  organizationId: currentOrg.id
                });
                setMediaProjects((prev) => [created, ...prev]);
                try {
                  const initRun = await api.createPipelineRun({
                    title: created.title,
                    projectId: created.id,
                    folderId: coverFolderId || undefined,
                    orientation: coverOrientation === "landscape" ? "landscape" : "portrait",
                    sourceFileIds: coverFileId ? [coverFileId] : [],
                  });
                  setPipelineRuns((prev) => [initRun.run, ...prev]);
                } catch {
                  // Project remains usable even if initial pipeline creation is deferred
                }
                showToast(`Created project "${created.title}" — click any step pill to run its pipeline`);
              }
              setShowNewProjectModal(false);
              setEditingProject(null);
            } catch (err: any) {
              showToast(err.message || "Failed to save project");
            }
          }}
        />
      )}

      {/* Quick Update Progress Modal */}
      {progressModalProject && (
        <ProgressUpdateModal
          project={progressModalProject}
          onClose={() => setProgressModalProject(null)}
          onSubmit={async (phases) => {
            try {
              const updated = await api.updateProjectProgress(progressModalProject.id, phases);
              setMediaProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
              showToast(`Updated progress for ${updated.title}`);
              setProgressModalProject(null);
            } catch (err: any) {
              showToast(err.message || "Failed to update progress");
            }
          }}
        />
      )}

      {/* Create Organization Modal */}
      {showOrgModal && (
        <CreateOrgModal
          onClose={() => setShowOrgModal(false)}
          onSubmit={async (data) => {
            try {
              const newOrg = await api.createOrganization(data);
              const orgItem = { ...newOrg, role: "admin" as OrgRole, isMember: true };
              setOrganizations((prev) => [...prev, orgItem]);
              handleSwitchOrg(orgItem);
              showToast(`Created organization "${newOrg.name}"`);
              setShowOrgModal(false);
            } catch (err: any) {
              showToast(err.message || "Failed to create organization");
            }
          }}
        />
      )}

      {/* Join Organization Modal */}
      {showJoinOrgModal && (
        <JoinOrgModal
          onClose={() => setShowJoinOrgModal(false)}
          onSubmit={async (code) => {
            try {
              const res = await api.joinOrganization(code);
              const orgItem = { ...res.organization, role: res.role, isMember: true };
              setOrganizations((prev) => [...prev.filter((o) => o.id !== res.organization.id), orgItem]);
              handleSwitchOrg(orgItem);
              showToast(`Joined ${res.organization.name} as ${res.role}`);
              setShowJoinOrgModal(false);
            } catch (err: any) {
              showToast(err.message || "Invalid invite code");
            }
          }}
        />
      )}

      {/* Role Invite Generator Modal */}
      {showInviteModal && currentOrg && (
        <RoleInviteModal
          orgId={currentOrg.id}
          onClose={() => setShowInviteModal(false)}
          onSubmit={async (data) => {
            try {
              const invite = await api.createInvite(currentOrg.id, data);
              setInvites((prev) => [invite, ...prev]);
              handleCopyInvite(invite.code);
              setShowInviteModal(false);
            } catch (err: any) {
              showToast(err.message || "Failed to create invite");
            }
          }}
        />
      )}

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div className="toast-banner">
          <Sparkles size={16} color="#38BDF8" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}

// -------------------------------------------------------------
// Sub-Modals
// -------------------------------------------------------------

function ContentRequestModal({
  onClose,
  onSubmit
}: {
  onClose: () => void;
  onSubmit: (data: any) => void;
}) {
  const [title, setTitle] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const requesterId = `usr_${Math.floor(10000 + Math.random() * 90000)}`;
  const [assignedTeam, setAssignedTeam] = useState("Team Alpha");
  const [currentStage, setCurrentStage] = useState(RequestStage.BRIEF);
  const [status, setStatus] = useState(RequestStatus.AWAITING_APPROVAL);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">New Content Request</span>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({ title, requesterName, requesterId, assignedTeam, currentStage, status });
          }}
        >
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Request Title</label>
              <input
                className="form-input"
                required
                placeholder="e.g. Q1 Marketing Video Script"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Requester Name</label>
              <input
                className="form-input"
                required
                placeholder="e.g. Sarah J."
                value={requesterName}
                onChange={(e) => setRequesterName(e.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Assigned Production Team</label>
              <select className="form-select" value={assignedTeam} onChange={(e) => setAssignedTeam(e.target.value)}>
                <option value="Team Alpha">Team Alpha</option>
                <option value="Team Bravo">Team Bravo</option>
                <option value="Team Charlie">Team Charlie</option>
              </select>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <div className="form-group">
                <label className="form-label">Initial Workflow Stage</label>
                <select className="form-select" value={currentStage} onChange={(e) => setCurrentStage(e.target.value as any)}>
                  <option value={RequestStage.BRIEF}>Brief</option>
                  <option value={RequestStage.REVIEW}>Review</option>
                  <option value={RequestStage.ASSIGN}>Assign</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Status</label>
                <select className="form-select" value={status} onChange={(e) => setStatus(e.target.value as any)}>
                  <option value={RequestStatus.AWAITING_APPROVAL}>Awaiting Approval</option>
                  <option value={RequestStatus.IN_REVISION}>In Revision</option>
                  <option value={RequestStatus.PLANNING}>Planning</option>
                  <option value={RequestStatus.PRIORITIZED}>Prioritized</option>
                  <option value={RequestStatus.COMPLETED}>Completed</option>
                </select>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">Create Request</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function MediaProjectModal({
  editingProject,
  onClose,
  onSubmit
}: {
  editingProject: MediaProject | null;
  onClose: () => void;
  onSubmit: (data: any) => void;
}) {
  const [title, setTitle] = useState(editingProject?.title || "");
  const [thumbnailUrl, setThumbnailUrl] = useState(editingProject?.thumbnailUrl || "");
  const [videoUrl, setVideoUrl] = useState(editingProject?.videoUrl || "");
  const [coverFilename, setCoverFilename] = useState<string | undefined>(undefined);
  const [coverFileId, setCoverFileId] = useState<string | undefined>(undefined);
  const [coverFolderId, setCoverFolderId] = useState<string | null | undefined>(undefined);
  const [coverOrientation, setCoverOrientation] = useState<"landscape" | "portrait" | "square" | undefined>(undefined);
  const [assignedTeam, setAssignedTeam] = useState(editingProject?.assignedTeam || "Team Alpha");
  const [dueDate, setDueDate] = useState(editingProject ? editingProject.dueDate.slice(0, 10) : "2026-11-15");
  const [isPublic, setIsPublic] = useState(editingProject ? editingProject.isPublic : true);
  const [allowedViewersText, setAllowedViewersText] = useState((editingProject?.allowedViewers || []).join(", "));
  const [phases, setPhases] = useState<ProjectPhaseProgress[]>(
    editingProject?.phases || [
      { phase: ProjectPhaseType.PLANNING, percentage: 0 }
    ]
  );

  const addPhase = () => {
    setPhases([...phases, { phase: ProjectPhaseType.FILMING, percentage: 0 }]);
  };

  const removePhase = (idx: number) => {
    if (phases.length <= 1) return;
    setPhases(phases.filter((_, i) => i !== idx));
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">{editingProject ? "Edit Media Project" : "New Media Project"}</span>
          <button type="button" onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editingProject) {
              onSubmit({
                title,
                ...(thumbnailUrl ? { thumbnailUrl } : {}),
                ...(videoUrl ? { videoUrl } : {}),
                ...(coverFileId ? { coverFileId } : {}),
                ...(coverFolderId ? { coverFolderId } : {}),
                ...(coverOrientation ? { coverOrientation } : {}),
              });
              return;
            }
            const allowedViewers = allowedViewersText
              .split(",")
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean);
            onSubmit({
              title,
              thumbnailUrl,
              videoUrl,
              assignedTeam,
              dueDate: new Date(dueDate).toISOString(),
              isPublic,
              allowedViewers,
              phases
            });
          }}
        >
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Project Title</label>
              <input
                className="form-input"
                required
                placeholder="e.g. Q1 Product Launch Reel"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Cover (Optional · OAIFLow Drive)</label>
              <OaiflowFileControl
                value={{ thumbnailUrl, videoUrl, filename: coverFilename, fileId: coverFileId, folderId: coverFolderId, orientation: coverOrientation }}
                onChange={(next) => {
                  setThumbnailUrl(next.thumbnailUrl);
                  setVideoUrl(next.videoUrl);
                  setCoverFilename(next.filename);
                  setCoverFileId(next.fileId);
                  setCoverFolderId(next.folderId);
                  setCoverOrientation(next.orientation);
                }}
              />
            </div>

            {editingProject && (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div className="form-group">
                    <label className="form-label">Assigned Team</label>
                    <select className="form-select" value={assignedTeam} onChange={(e) => setAssignedTeam(e.target.value)}>
                      <option value="Team Alpha">Team Alpha</option>
                      <option value="Team Bravo">Team Bravo</option>
                      <option value="Team Charlie">Team Charlie</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Target Due Date</label>
                    <input className="form-input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">Visibility & Access Control</label>
                  <div style={{ display: "flex", gap: "16px", marginTop: "4px" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
                      <input type="radio" checked={isPublic} onChange={() => setIsPublic(true)} /> Public (All Organization Members)
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
                      <input type="radio" checked={!isPublic} onChange={() => setIsPublic(false)} /> Private (Restricted Viewers)
                    </label>
                  </div>
                </div>

                {!isPublic && (
                  <div className="form-group">
                    <label className="form-label">Allowed Viewer Emails (Comma separated)</label>
                    <input
                      className="form-input"
                      placeholder="client@brand.com, viewer@acme.local"
                      value={allowedViewersText}
                      onChange={(e) => setAllowedViewersText(e.target.value)}
                    />
                    <span className="form-help">Only admins and users with these emails will be allowed to view this project link.</span>
                  </div>
                )}

                <div className="form-group">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" }}>
                    <label className="form-label">Phase Progress Metrics</label>
                    <button type="button" style={{ fontSize: "11px", color: "var(--primary-600)", fontWeight: 700 }} onClick={addPhase}>
                      + Add Phase Metric
                    </button>
                  </div>

                  {phases.map((ph, idx) => (
                    <div key={idx} style={{ display: "flex", gap: "10px", alignItems: "center", marginBottom: "8px" }}>
                      <select
                        className="form-select"
                        style={{ flex: 1 }}
                        value={ph.phase}
                        onChange={(e) => {
                          const next = [...phases];
                          next[idx].phase = e.target.value as any;
                          setPhases(next);
                        }}
                      >
                        {Object.values(ProjectPhaseType).map((pType) => (
                          <option key={pType} value={pType}>{pType}</option>
                        ))}
                      </select>

                      <input
                        type="range"
                        min="0"
                        max="100"
                        style={{ flex: 1 }}
                        value={ph.percentage}
                        onChange={(e) => {
                          const next = [...phases];
                          next[idx].percentage = Number(e.target.value);
                          setPhases(next);
                        }}
                      />
                      <span style={{ width: "40px", fontSize: "12px", fontFamily: "DM Mono" }}>{ph.percentage}%</span>
                      {phases.length > 1 && (
                        <button type="button" onClick={() => removePhase(idx)} style={{ color: "#E11D48" }}>
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">{editingProject ? "Save Changes" : "Create Project"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ProgressUpdateModal({
  project,
  onClose,
  onSubmit
}: {
  project: MediaProject;
  onClose: () => void;
  onSubmit: (phases: ProjectPhaseProgress[]) => void;
}) {
  const [phases, setPhases] = useState<ProjectPhaseProgress[]>(project.phases);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Update Progress: {project.title}</span>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(phases);
          }}
        >
          <div className="modal-body">
            {phases.map((ph, idx) => (
              <div key={ph.phase} className="form-group" style={{ marginBottom: "12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", fontWeight: 700 }}>
                  <span>{ph.phase}</span>
                  <span style={{ fontFamily: "DM Mono" }}>{ph.percentage}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={ph.percentage}
                  onChange={(e) => {
                    const next = [...phases];
                    next[idx].percentage = Number(e.target.value);
                    setPhases(next);
                  }}
                />
              </div>
            ))}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">Update Phases</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CreateOrgModal({
  onClose,
  onSubmit
}: {
  onClose: () => void;
  onSubmit: (data: { name: string; defaultRole: OrgRole }) => void;
}) {
  const [name, setName] = useState("");
  const [defaultRole, setDefaultRole] = useState<OrgRole>("associate");

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Create Organization</span>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({ name, defaultRole });
          }}
        >
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Organization Name</label>
              <input
                className="form-input"
                required
                placeholder="e.g. Apex Creative Studios"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <span className="form-help">You will automatically be assigned as Administrator of this organization.</span>
            </div>
            <div className="form-group">
              <label className="form-label">Default Join Role</label>
              <select className="form-select" value={defaultRole} onChange={(e) => setDefaultRole(e.target.value as any)}>
                <option value="associate">Associate (Can create & manage projects)</option>
                <option value="viewer">Viewer (Read-only access)</option>
              </select>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">Create Organization</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function JoinOrgModal({
  onClose,
  onSubmit
}: {
  onClose: () => void;
  onSubmit: (code: string) => void;
}) {
  const [code, setCode] = useState("");

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Join Organization</span>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(code.trim());
          }}
        >
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Invite Code or Join Token</label>
              <input
                className="form-input"
                required
                placeholder="e.g. ACME-MEDIA-2026 or INV-A1B2C3D4"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">Join Organization</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RoleInviteModal({
  orgId: _orgId,
  onClose,
  onSubmit
}: {
  orgId: string;
  onClose: () => void;
  onSubmit: (data: { role: OrgRole; targetEmail?: string }) => void;
}) {
  const [role, setRole] = useState<OrgRole>("associate");
  const [targetEmail, setTargetEmail] = useState("");

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span className="modal-title">Generate Role Invite Link</span>
          <button onClick={onClose}><X size={18} /></button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit({ role, targetEmail: targetEmail.trim() || undefined });
          }}
        >
          <div className="modal-body">
            <div className="form-group">
              <label className="form-label">Target Role to Grant</label>
              <select className="form-select" value={role} onChange={(e) => setRole(e.target.value as any)}>
                <option value="admin">Administrator (Full control)</option>
                <option value="associate">Associate (Manage projects & requests)</option>
                <option value="viewer">Viewer (View projects & requests)</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Restrict to Email (Optional)</label>
              <input
                className="form-input"
                placeholder="colleague@domain.com"
                value={targetEmail}
                onChange={(e) => setTargetEmail(e.target.value)}
              />
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">Generate & Copy Link</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default App;
