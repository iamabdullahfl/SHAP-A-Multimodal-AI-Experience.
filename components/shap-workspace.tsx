"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ChangeEvent, FormEvent, KeyboardEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiRequestError, apiConfigured, apiRequest, streamChat } from "@/lib/api";
import { Icon } from "@/components/icon";

type Section = "overview" | "chat" | "studio" | "agents" | "library" | "sentinel" | "models" | "usage" | "team" | "audit" | "settings";
type StudioMode = "image" | "audio" | "video" | "threeD" | "code";
type ChatMessage = { id: string; role: "user" | "assistant" | "system"; content: string; createdAt: string; pending?: boolean };
type LocalFile = { id: string; name: string; size: number; type: string; file: File; url: string };
type Toast = { id: number; title: string; detail?: string; kind?: "success" | "error" | "info" };
type ConversationItem = { conversation_id?: string; id?: string; title?: string; updated_at?: string; created_at?: string };
type RemoteAsset = { asset_id?: string; id?: string; filename?: string; name?: string; mime_type?: string; byte_size?: number; size?: number; download_url?: string; created_at?: string };
type RemoteAgent = { agent_id?: string; id?: string; name: string; description?: string | null; instructions?: string; status?: string; tools?: string[]; agent_version_id?: string; version_no?: number; model_key?: string | null; configuration?: Record<string, unknown> };
type MissionStep = { step_id?: string; sequence_no?: number; kind?: string; label?: string; status?: string; input?: string | null; started_at?: string | null; ended_at?: string | null; error?: string | null };
type MissionEvent = { event_type?: string; sequence_no?: number; metrics?: string; occurred_at?: string };
type MissionToolCall = { tool_call_id?: string; tool_code?: string; tool_name?: string; status?: string; arguments?: string; result?: string | null; sequence_no?: number };
type MissionDetail = { mission_id?: string; run_id?: string; prompt?: string; status?: string; mission_status?: string; run_status?: string; awaiting_delegations?: boolean; agent_name?: string; started_at?: string | null; ended_at?: string | null; result?: string | null; iteration?: number; steps?: MissionStep[]; events?: MissionEvent[]; tool_calls?: MissionToolCall[] };
type ApprovalItem = { action_request_id?: string; id?: string; action_type?: string; title?: string; description?: string; status?: string; created_at?: string };
type MissionItem = { mission_id?: string; id?: string; title?: string; prompt?: string; status?: string; run_status?: string; agent_name?: string; created_at?: string; run_id?: string };
type ModelItem = { model_id?: string; id?: string; display_name?: string; model_key?: string; modality?: string; provider_name?: string; is_active?: boolean };
type ConnectionItem = { connection_id?: string; id?: string; provider?: string; display_name?: string; status?: string; env_var?: string; capabilities?: string[] };
type UsageSummary = { request_count?: number; total_tokens?: number; media_jobs?: number; estimated_cost_usd?: number; currency?: string };
type WorkspaceInfo = { name?: string; slug?: string; require_approval?: boolean };
type WorkspaceChoice = { workspace_id?: string; id?: string; name: string; slug?: string; role?: string };
type TeamMember = { membership_id?: string; id?: string; user_id?: string; full_name?: string; email?: string; role?: string; status?: string; joined_at?: string };
type WorkspaceInvitation = { invitation_id?: string; id?: string; email: string; role?: string; status?: string; expires_at?: string; invite_url?: string; email_sent?: boolean; message?: string };
type AuditEvent = { event_id?: string; id?: string; event_type?: string; actor_email?: string; subject_type?: string; summary?: string; created_at?: string; outcome?: string };
type NotificationItem = { notification_id?: string; id?: string; title?: string; body?: string; created_at?: string; read_at?: string };

const navGroups: { label: string; items: { id: Section; label: string; icon: Parameters<typeof Icon>[0]["name"]; hint?: string }[] }[] = [
  { label: "WORKSPACE", items: [
    { id: "overview", label: "Overview", icon: "grid" },
    { id: "chat", label: "Chat", icon: "message", hint: "⌘ 1" },
    { id: "studio", label: "Creative studio", icon: "spark" },
    { id: "agents", label: "Agents", icon: "bot" },
    { id: "library", label: "Library", icon: "library" },
    { id: "sentinel", label: "Sentinel", icon: "shield" },
  ] },
  { label: "MANAGE", items: [
    { id: "models", label: "Models & providers", icon: "cpu" },
    { id: "usage", label: "Usage & activity", icon: "chart" },
    { id: "team", label: "Members & roles", icon: "team" },
    { id: "audit", label: "Audit log", icon: "activity" },
    { id: "settings", label: "Settings", icon: "settings" },
  ] },
];

const titles: Record<Section, { title: string; eyebrow: string; description: string }> = {
  overview: { title: "Your workspace, in focus.", eyebrow: "OVERVIEW", description: "A clear place to think, make, and get work moving." },
  chat: { title: "A better kind of conversation.", eyebrow: "CHAT", description: "Work through ideas with the models connected to your workspace." },
  studio: { title: "Make something remarkable.", eyebrow: "CREATIVE STUDIO", description: "Generate and edit images, understand recordings, and create speech." },
  agents: { title: "Delegate the work, keep the judgment.", eyebrow: "AGENTS", description: "Create focused agents and coordinate work with clear human control." },
  library: { title: "Everything you bring into SHAP.", eyebrow: "LIBRARY", description: "One organized home for source files, generated media, and deliverables." },
  sentinel: { title: "Control that stays in your hands.", eyebrow: "SENTINEL", description: "Review sensitive actions, policies, and execution decisions." },
  models: { title: "Choose the intelligence behind the work.", eyebrow: "MODELS & PROVIDERS", description: "Route each capability to the model that fits the work." },
  usage: { title: "Understand how your workspace is being used.", eyebrow: "USAGE & ACTIVITY", description: "Usage and cost visibility will be grounded in actual provider events." },
  team: { title: "The right people, with the right access.", eyebrow: "MEMBERS & ROLES", description: "Invite collaborators and manage workspace access with clear role boundaries." },
  audit: { title: "A clear record of what happened.", eyebrow: "AUDIT LOG", description: "Review security, workspace, agent, and approval events from the audit trail." },
  settings: { title: "Set up SHAP around the way you work.", eyebrow: "SETTINGS", description: "Manage your workspace, integrations, preferences, and security." },
};

const starterPrompts = [
  { title: "Think something through", prompt: "Help me reason through a complex decision. Start by clarifying the goal, constraints, and trade-offs.", icon: "message" as const },
  { title: "Create a visual direction", prompt: "Help me develop a strong visual direction for a new project, including composition, palette, and art direction.", icon: "image" as const },
  { title: "Build a practical plan", prompt: "Turn this goal into a practical plan with milestones, dependencies, risks, and clear next actions.", icon: "activity" as const },
];

const studioModes: { id: StudioMode; label: string; icon: Parameters<typeof Icon>[0]["name"]; helper: string }[] = [
  { id: "image", label: "Image", icon: "image", helper: "Generate or edit images from a prompt and reference files." },
  { id: "audio", label: "Audio", icon: "audio", helper: "Transcribe recordings, analyze transcripts, and synthesize speech." },
];

function uid() { return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`; }
function pickItems<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === "object") {
    const value = payload as { items?: unknown; data?: unknown; results?: unknown };
    if (Array.isArray(value.items)) return value.items as T[];
    if (Array.isArray(value.data)) return value.data as T[];
    if (Array.isArray(value.results)) return value.results as T[];
  }
  return [];
}
function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function BrandMark() {
  return <div className="brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M20 3.5c5.6 0 10.2 4.5 10.2 10.1 0 3.2-1.5 5.9-3.8 7.7 2.3 1.8 3.8 4.6 3.8 7.7 0 5.6-4.6 10.1-10.2 10.1S9.8 34.6 9.8 29c0-3.1 1.5-5.9 3.8-7.7-2.3-1.8-3.8-4.5-3.8-7.7C9.8 8 14.4 3.5 20 3.5Z" fill="currentColor" opacity=".16"/><path d="M20 5v30M5 20h30M9.4 9.4l21.2 21.2M30.6 9.4 9.4 30.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round"/><circle cx="20" cy="20" r="4.4" fill="#fff" stroke="currentColor" strokeWidth="2"/></svg></div>;
}

function SectionHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{action && <div className="heading-action">{action}</div>}</div>;
}

function StatusPill({ children, tone = "neutral", dot = false }: { children: ReactNode; tone?: "neutral" | "green" | "amber" | "red" | "indigo" | "signal"; dot?: boolean }) {
  return <span className={`status-pill ${tone}`}>{dot && <i />}{children}</span>;
}

function EmptyState({ icon, title, body, action }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state"><div className="empty-icon"><Icon name={icon} size={23}/></div><h3>{title}</h3><p>{body}</p>{action}</div>;
}

export default function ShapWorkspace() {
  const [active, setActive] = useState<Section>("overview");
  const [mobileNav, setMobileNav] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);
  const [workspaceChoices, setWorkspaceChoices] = useState<WorkspaceChoice[]>([]);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState("");
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("member");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditSearch, setAuditSearch] = useState("");
  const [chatOptionsOpen, setChatOptionsOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [conversationSearch, setConversationSearch] = useState("");
  const [remoteAgents, setRemoteAgents] = useState<RemoteAgent[]>([]);
  const [missions, setMissions] = useState<MissionItem[]>([]);
  const [missionDetail, setMissionDetail] = useState<MissionDetail | null>(null);
  const [remoteModels, setRemoteModels] = useState<ModelItem[]>([]);
  const [connections, setConnections] = useState<ConnectionItem[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [workspaceInfo, setWorkspaceInfo] = useState<WorkspaceInfo | null>(null);
  const [remoteAssets, setRemoteAssets] = useState<RemoteAsset[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatRecording, setChatRecording] = useState(false);
  const [chatTranscribing, setChatTranscribing] = useState(false);
  const [chatModel, setChatModel] = useState("workspace-default");
  const [chatFiles, setChatFiles] = useState<File[]>([]);
  const [studioMode, setStudioMode] = useState<StudioMode>("image");
  const [studioPrompt, setStudioPrompt] = useState("");
  const [studioModel, setStudioModel] = useState("provider-default");
  const [imageOperation, setImageOperation] = useState<"generate" | "edit">("generate");
  const [studioSize, setStudioSize] = useState("1024 × 1024");
  const [studioCount, setStudioCount] = useState("1");
  const [referenceFiles, setReferenceFiles] = useState<File[]>([]);
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioResult, setStudioResult] = useState<{ id: string; status: string; message?: string; outputUrl?: string; progress?: number } | null>(null);
  const [agentName, setAgentName] = useState("");
  const [agentDescription, setAgentDescription] = useState("");
  const [agentInstructions, setAgentInstructions] = useState("");
  const [agentModel, setAgentModel] = useState("workspace-default");
  const [agentTools, setAgentTools] = useState<string[]>(["search_workspace_assets", "search_workspace_conversations", "create_workspace_document"]);
  const [editingAgentId, setEditingAgentId] = useState<string | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState("");
  const [agentMaxIterations, setAgentMaxIterations] = useState(6);
  const [agentMaxToolCalls, setAgentMaxToolCalls] = useState(12);
  const [missionPrompt, setMissionPrompt] = useState("");
  const [missionBusy, setMissionBusy] = useState(false);
  const [libraryFiles, setLibraryFiles] = useState<LocalFile[]>([]);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryFilter, setLibraryFilter] = useState("all");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryMessage, setLibraryMessage] = useState("");
  const [audioText, setAudioText] = useState("");
  const [speechVoice, setSpeechVoice] = useState("neutral");
  const [speechAudio, setSpeechAudio] = useState<string | null>(null);
  const [audioBusy, setAudioBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordedAudio, setRecordedAudio] = useState<string | null>(null);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [requireApproval, setRequireApproval] = useState(true);
  const [workspaceName, setWorkspaceName] = useState("Studio workspace");
  const [workspaceSlug, setWorkspaceSlug] = useState("studio-workspace");
  const [backendState, setBackendState] = useState<"unknown" | "online" | "offline">("unknown");
  const [apiStatusText, setApiStatusText] = useState("Checking service status");
  const [serviceChecks, setServiceChecks] = useState<{ database: string; storage: string }>({ database: "unknown", storage: "unknown" });
  const [nowLabel, setNowLabel] = useState("your workspace");
  const commandRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const referenceUploadRef = useRef<HTMLInputElement>(null);
  const libraryUploadRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const chatMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chatRecordingChunksRef = useRef<Blob[]>([]);
  const chatMicStreamRef = useRef<MediaStream | null>(null);
  const messageEndRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const appApiAvailable = apiConfigured();
  const connected = appApiAvailable;
  const page = titles[active];
  const missionDetailStatus = missionDetail?.run_status || missionDetail?.status || "unknown";
  const missionSteps = missionDetail?.steps || [];
  const missionEvents = missionDetail?.events || [];
  const missionToolCalls = missionDetail?.tool_calls || [];
  const notify = useCallback((title: string, detail?: string, kind: Toast["kind"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, title, detail, kind }]);
    window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), 4800);
  }, []);

  useEffect(() => {
    const hour = new Date().getHours();
    setNowLabel(hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening");
  }, []);

  useEffect(() => {
    if (!connected) {
      setBackendState("offline");
      setApiStatusText("Service status unavailable");
      return;
    }
    let cancelled = false;
    apiRequest<{ status?: string; service?: string; checks?: { database?: string; storage?: string } }>("/health")
      .then((health) => {
        if (cancelled) return;
        const ready = health.status === "ok";
        setBackendState(ready ? "online" : "offline");
        setServiceChecks({ database: health.checks?.database || "unknown", storage: health.checks?.storage || "unknown" });
        setApiStatusText(ready ? "Application API and Neon PostgreSQL are reachable" : `Service status · Database: ${health.checks?.database || "unknown"}`);
      })
      .catch((error: Error) => { if (!cancelled) { setBackendState("offline"); setApiStatusText(error.message); } });
    return () => { cancelled = true; };
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    apiRequest("/api/v1/auth/session").catch((error) => {
      if (!cancelled && error instanceof ApiRequestError && [401, 403].includes(error.status || 0)) {
        window.location.replace("/login");
      }
    });
    return () => { cancelled = true; };
  }, [connected]);

  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    const loadSectionData = async () => {
      setRemoteLoading(true);
      try {
        if (active === "chat") {
          const [conversationResult, modelResult] = await Promise.all([
            apiRequest<unknown>("/api/v1/conversations?limit=50"),
            apiRequest<unknown>("/api/v1/models"),
          ]);
          if (!cancelled) { setConversations(pickItems<ConversationItem>(conversationResult)); setRemoteModels(pickItems<ModelItem>(modelResult)); }
        } else if (active === "agents") {
          const [agentsResult, missionsResult] = await Promise.all([
            apiRequest<unknown>("/api/v1/agents"),
            apiRequest<unknown>("/api/v1/missions?limit=20"),
          ]);
          if (!cancelled) { setRemoteAgents(pickItems<RemoteAgent>(agentsResult)); setMissions(pickItems<MissionItem>(missionsResult)); }
        } else if (active === "studio") {
          const result = await apiRequest<unknown>("/api/v1/integrations/connections");
          if (!cancelled) setConnections(pickItems<ConnectionItem>(result));
        } else if (active === "models") {
          const [modelsResult, connectionsResult] = await Promise.all([
            apiRequest<unknown>("/api/v1/models"),
            apiRequest<unknown>("/api/v1/integrations/connections"),
          ]);
          if (!cancelled) { setRemoteModels(pickItems<ModelItem>(modelsResult)); setConnections(pickItems<ConnectionItem>(connectionsResult)); }
        } else if (active === "usage") {
          const result = await apiRequest<UsageSummary>("/api/v1/usage/summary");
          if (!cancelled) setUsageSummary(result);
        } else if (active === "settings") {
          const [workspaceResult, connectionResult] = await Promise.all([
            apiRequest<WorkspaceInfo>("/api/v1/workspace"),
            apiRequest<unknown>("/api/v1/integrations/connections"),
          ]);
          if (!cancelled) {
            setWorkspaceInfo(workspaceResult);
            if (workspaceResult.name) setWorkspaceName(workspaceResult.name);
            if (workspaceResult.slug) setWorkspaceSlug(workspaceResult.slug);
            if (typeof workspaceResult.require_approval === "boolean") setRequireApproval(workspaceResult.require_approval);
            setConnections(pickItems<ConnectionItem>(connectionResult));
          }
        } else if (active === "library") {
          const result = await apiRequest<unknown>("/api/v1/assets?limit=100");
          if (!cancelled) setRemoteAssets(pickItems<RemoteAsset>(result));
        } else if (active === "sentinel") {
          const result = await apiRequest<unknown>("/api/v1/sentinel/approvals?status=pending");
          if (!cancelled) setApprovals(pickItems<ApprovalItem>(result));
        } else if (active === "team") {
          const [membersResult, invitationsResult] = await Promise.all([
            apiRequest<unknown>("/api/v1/workspace/members"),
            apiRequest<unknown>("/api/v1/workspace/invitations"),
          ]);
          if (!cancelled) { setTeamMembers(pickItems<TeamMember>(membersResult)); setInvitations(pickItems<WorkspaceInvitation>(invitationsResult)); }
        } else if (active === "audit") {
          const result = await apiRequest<unknown>("/api/v1/audit/events?limit=100");
          if (!cancelled) setAuditEvents(pickItems<AuditEvent>(result));
        }
      } catch (error) {
        if (!cancelled) notify("Workspace data couldn't be loaded", error instanceof Error ? error.message : "The API request failed.", "error");
      } finally { if (!cancelled) setRemoteLoading(false); }
    };
    void loadSectionData();
    return () => { cancelled = true; };
  }, [active, connected, notify]);

  useEffect(() => {
    if (!remoteAgents.length) {
      setSelectedAgentId("");
      return;
    }
    const stillAvailable = remoteAgents.some((agent) => (agent.agent_id || agent.id) === selectedAgentId && agent.status === "active");
    if (!stillAvailable) {
      const firstActive = remoteAgents.find((agent) => agent.status === "active");
      setSelectedAgentId(firstActive?.agent_id || firstActive?.id || "");
    }
  }, [remoteAgents, selectedAgentId]);

  useEffect(() => {
    if (!connected || active !== "agents") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const list = await apiRequest<unknown>("/api/v1/missions?limit=30");
        if (!cancelled) setMissions(pickItems<MissionItem>(list));
        const detailId = missionDetail?.mission_id;
        if (detailId) {
          const detail = await apiRequest<MissionDetail>(`/api/v1/missions/${encodeURIComponent(detailId)}`);
          if (!cancelled) setMissionDetail(detail);
        }
      } catch {
        // Polling is best-effort; the manual refresh and detail actions surface actionable errors.
      }
    };
    const timer = window.setInterval(() => { void poll(); }, 4500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [active, connected, missionDetail?.mission_id]);

  useEffect(() => {
    if (!notificationsOpen || !connected) return;
    let cancelled = false;
    apiRequest<unknown>("/api/v1/notifications?limit=10").then((result) => {
      if (!cancelled) setNotifications(pickItems<NotificationItem>(result));
    }).catch((error) => {
      if (!cancelled) notify("Notifications unavailable", error instanceof Error ? error.message : "Could not load notifications.", "error");
    });
    return () => { cancelled = true; };
  }, [notificationsOpen, connected, notify]);

  useEffect(() => {
    if (active === "chat") messageEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chatMessages, active]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault(); setCommandOpen(true); setCommandQuery("");
      }
      if (event.key === "Escape") { setCommandOpen(false); setNotificationsOpen(false); setMobileNav(false); }
      if ((event.metaKey || event.ctrlKey) && event.key === "1") { event.preventDefault(); setActive("chat"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!recordedAudio) return;
    return () => URL.revokeObjectURL(recordedAudio);
  }, [recordedAudio]);

  useEffect(() => () => {
    abortRef.current?.abort();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") mediaRecorderRef.current.stop();
    if (chatMediaRecorderRef.current && chatMediaRecorderRef.current.state !== "inactive") {
      chatMediaRecorderRef.current.onstop = null;
      chatMediaRecorderRef.current.stop();
    }
    chatMicStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const go = (section: Section) => { setActive(section); setMobileNav(false); setCommandOpen(false); setNotificationsOpen(false); setWorkspacePickerOpen(false); };

  const downloadText = (filename: string, content: string, mime = "text/plain;charset=utf-8") => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click();
    URL.revokeObjectURL(url);
  };

  const exportConversation = () => {
    if (!chatMessages.length) { notify("Nothing to export", "This conversation has no messages yet.", "info"); return; }
    const title = conversations.find((item) => (item.conversation_id || item.id) === selectedConversationId)?.title || "SHAP conversation";
    const markdown = `# ${title}\n\n${chatMessages.map((message) => `## ${message.role === "assistant" ? "SHAP" : message.role === "user" ? "You" : "System"}\n\n${message.content}`).join("\n\n---\n\n")}\n`;
    downloadText(`${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "shap-conversation"}.md`, markdown);
    setChatOptionsOpen(false);
  };

  const renameConversation = async () => {
    if (!selectedConversationId) return;
    const current = conversations.find((item) => (item.conversation_id || item.id) === selectedConversationId)?.title || "";
    const nextTitle = window.prompt("Conversation name", current)?.trim();
    if (!nextTitle || nextTitle === current) return;
    try {
      await apiRequest(`/api/v1/conversations/${encodeURIComponent(selectedConversationId)}`, { method: "PATCH", body: JSON.stringify({ title: nextTitle }) });
      setConversations((items) => items.map((item) => (item.conversation_id || item.id) === selectedConversationId ? { ...item, title: nextTitle } : item));
      notify("Conversation renamed", "The new title was saved.", "success");
    } catch (error) { notify("Rename failed", error instanceof Error ? error.message : "The title could not be saved.", "error"); }
    setChatOptionsOpen(false);
  };

  const deleteConversation = async () => {
    if (!selectedConversationId) return;
    if (!window.confirm("Delete this conversation? This cannot be undone.")) return;
    try {
      await apiRequest(`/api/v1/conversations/${encodeURIComponent(selectedConversationId)}`, { method: "DELETE" });
      setConversations((items) => items.filter((item) => (item.conversation_id || item.id) !== selectedConversationId));
      setSelectedConversationId(null); setChatMessages([]); setChatOptionsOpen(false);
      notify("Conversation deleted", "The conversation was removed from your workspace.", "success");
    } catch (error) { notify("Delete failed", error instanceof Error ? error.message : "The conversation could not be deleted.", "error"); }
  };

  const openWorkspacePicker = async () => {
    setWorkspacePickerOpen(true);
    if (!connected) { setWorkspaceChoices([]); return; }
    setWorkspaceBusy(true);
    try { const result = await apiRequest<unknown>("/api/v1/workspaces"); setWorkspaceChoices(pickItems<WorkspaceChoice>(result)); }
    catch (error) { notify("Workspaces unavailable", error instanceof Error ? error.message : "Could not load workspaces.", "error"); }
    finally { setWorkspaceBusy(false); }
  };

  const switchWorkspace = async (workspace: WorkspaceChoice) => {
    const id = workspace.workspace_id || workspace.id;
    if (!id) return;
    setWorkspaceBusy(true);
    try {
      await apiRequest(`/api/v1/workspaces/${encodeURIComponent(id)}/switch`, { method: "POST" });
      setWorkspaceName(workspace.name); setWorkspaceSlug(workspace.slug || "");
      setWorkspacePickerOpen(false); setConversations([]); setChatMessages([]); setSelectedConversationId(null);
      setRemoteAssets([]); setRemoteAgents([]); setMissions([]); setApprovals([]);
      notify("Workspace switched", `You're now working in ${workspace.name}.`, "success");
      go("overview");
    } catch (error) { notify("Workspace switch failed", error instanceof Error ? error.message : "The workspace could not be changed.", "error"); }
    finally { setWorkspaceBusy(false); }
  };

  const createWorkspace = async () => {
    const name = newWorkspaceName.trim();
    if (!name) return;
    setWorkspaceBusy(true);
    try {
      const created = await apiRequest<{ workspace_id?: string; id?: string; slug?: string }>("/api/v1/workspaces", { method: "POST", body: JSON.stringify({ name }) });
      const item = { workspace_id: created.workspace_id || created.id, name, slug: created.slug };
      if (item.workspace_id) await switchWorkspace(item);
      setNewWorkspaceName("");
    } catch (error) { notify("Workspace not created", error instanceof Error ? error.message : "Could not create workspace.", "error"); }
    finally { setWorkspaceBusy(false); }
  };

  const inviteMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviteBusy(true);
    try {
      const result = await apiRequest<WorkspaceInvitation>("/api/v1/workspace/invitations", { method: "POST", body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }) });
      setInvitations((items) => [result, ...items]); setInviteEmail("");
      if (result.invite_url && !result.email_sent) { try { await navigator.clipboard.writeText(result.invite_url); notify("Invitation link copied", `Share this secure link with ${result.email}.`, "success"); } catch { notify("Invitation created", result.invite_url, "success"); } } else { notify("Invitation created", `An invitation email was sent to ${result.email}.`, "success"); }
    } catch (error) { notify("Invitation failed", error instanceof Error ? error.message : "The invitation could not be created.", "error"); }
    finally { setInviteBusy(false); }
  };

  const updateMemberRole = async (member: TeamMember, role: string) => {
    const id = member.membership_id || member.id;
    if (!id) return;
    try {
      await apiRequest(`/api/v1/workspace/members/${encodeURIComponent(id)}/role`, { method: "PATCH", body: JSON.stringify({ role }) });
      setTeamMembers((items) => items.map((item) => (item.membership_id || item.id) === id ? { ...item, role } : item));
      notify("Role updated", `${member.email || member.full_name || "Member"} is now ${role}.`, "success");
    } catch (error) { notify("Role not updated", error instanceof Error ? error.message : "The role could not be changed.", "error"); }
  };

  const removeMember = async (member: TeamMember) => {
    const id = member.membership_id || member.id;
    if (!id || !window.confirm(`Remove ${member.email || member.full_name || "this member"} from the workspace?`)) return;
    try {
      await apiRequest(`/api/v1/workspace/members/${encodeURIComponent(id)}`, { method: "DELETE" });
      setTeamMembers((items) => items.filter((item) => (item.membership_id || item.id) !== id));
      notify("Member removed", "Workspace access has been revoked.", "success");
    } catch (error) { notify("Member not removed", error instanceof Error ? error.message : "Could not remove the member.", "error"); }
  };

  const exportRows = (filename: string, rows: Record<string, unknown>[]) => {
    if (!rows.length) { notify("Nothing to export", "There are no records in this view.", "info"); return; }
    const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    const csvCell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const csv = [columns.map(csvCell).join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\r\n");
    downloadText(filename, csv, "text/csv;charset=utf-8");
  };

  const markNotificationRead = async (item: NotificationItem) => {
    const id = item.notification_id || item.id;
    if (!id) return;
    try {
      await apiRequest(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
      setNotifications((items) => items.map((notification) => (notification.notification_id || notification.id) === id ? { ...notification, read_at: new Date().toISOString() } : notification));
    } catch (error) { notify("Notification not updated", error instanceof Error ? error.message : "Could not mark as read.", "error"); }
  };

  const signOut = async () => {
    try { await apiRequest("/api/v1/auth/logout", { method: "POST" }); }
    catch (error) { notify("Sign out could not be confirmed", error instanceof Error ? error.message : "The session endpoint is unavailable.", "error"); return; }
    window.location.assign("/login");
  };

  const startNewChat = () => { abortRef.current?.abort(); setChatMessages([]); setSelectedConversationId(null); setChatInput(""); setChatFiles([]); go("chat"); };

  const openConversation = async (conversation: ConversationItem) => {
    const id = conversation.conversation_id || conversation.id;
    if (!id) return;
    setSelectedConversationId(id);
    setChatMessages([]);
    try {
      const result = await apiRequest<unknown>(`/api/v1/conversations/${encodeURIComponent(id)}/messages`);
      const rows = pickItems<Record<string, unknown>>(result).map((row) => ({
        id: String(row.message_id || row.id || uid()),
        role: (row.role === "user" || row.role === "system" ? row.role : "assistant") as ChatMessage["role"],
        content: String(row.content || row.body || ""),
        createdAt: String(row.created_at || new Date().toISOString()),
      }));
      setChatMessages(rows);
    } catch (error) { notify("Conversation could not be loaded", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const sendChat = async (event?: FormEvent, supplied?: string) => {
    event?.preventDefault();
    const content = (supplied ?? chatInput).trim();
    if (!content || chatLoading) return;
    const userMessage: ChatMessage = { id: uid(), role: "user", content, createdAt: new Date().toISOString() };
    const assistantId = uid();
    setChatMessages((current) => [...current, userMessage, { id: assistantId, role: "assistant", content: "", createdAt: new Date().toISOString(), pending: true }]);
    setChatInput("");
    setChatLoading(true);
    const attachmentNames = chatFiles.map((file) => file.name);
    try {
      let conversationId = selectedConversationId;
      if (!conversationId) {
        const created = await apiRequest<{ conversation_id?: string; id?: string }>("/api/v1/conversations", {
          method: "POST", body: JSON.stringify({ title: content.slice(0, 72) || "New conversation" }),
        });
        conversationId = created.conversation_id || created.id || null;
        if (conversationId) {
          setSelectedConversationId(conversationId);
          setConversations((current) => [{ conversation_id: conversationId as string, title: content.slice(0, 72), created_at: new Date().toISOString() }, ...current]);
        }
      }
      const attachmentIds: string[] = [];
      for (const file of chatFiles) {
        const form = new FormData(); form.append("file", file);
        const uploaded = await apiRequest<{ asset_id?: string; id?: string }>("/api/v1/assets", { method: "POST", body: form });
        const assetId = uploaded.asset_id || uploaded.id;
        if (assetId) attachmentIds.push(assetId);
      }
      const controller = new AbortController();
      abortRef.current = controller;
      await streamChat({ conversation_id: conversationId, model: chatModel, messages: [...chatMessages, userMessage].map(({ role, content: text }) => ({ role, content: text })), attachments: attachmentIds, attachment_names: attachmentNames }, (delta) => {
        setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: message.content + delta, pending: true } : message));
      }, controller.signal);
      setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, pending: false } : message));
      setChatFiles([]);
    } catch (error) {
      const wasAborted = error instanceof Error && error.name === "AbortError";
      const detail = wasAborted ? "Generation was stopped." : error instanceof Error ? error.message : "The request could not be completed.";
      setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: wasAborted ? "Generation stopped." : `I couldn't complete this request. ${detail}`, pending: false } : message));
      if (!wasAborted) notify("Message not sent to a model", detail, "error");
    } finally { abortRef.current = null; setChatLoading(false); }
  };

  const regenerateLast = async () => {
    if (chatLoading) return;
    const lastUserIndex = chatMessages.map((message) => message.role).lastIndexOf("user");
    if (lastUserIndex < 0) return;
    const history = chatMessages.slice(0, lastUserIndex + 1);
    const assistantId = uid();
    setChatMessages([...history, { id: assistantId, role: "assistant", content: "", createdAt: new Date().toISOString(), pending: true }]);
    setChatLoading(true);
    try {
      const controller = new AbortController(); abortRef.current = controller;
      await streamChat({ conversation_id: selectedConversationId, model: chatModel, messages: history.map(({ role, content }) => ({ role, content })), regenerate: true }, (delta) => {
        setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: message.content + delta, pending: true } : message));
      }, controller.signal);
      setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, pending: false } : message));
    } catch (error) {
      const wasAborted = error instanceof Error && error.name === "AbortError";
      const detail = wasAborted ? "Generation was stopped." : error instanceof Error ? error.message : "The request could not be completed.";
      setChatMessages((current) => current.map((message) => message.id === assistantId ? { ...message, content: wasAborted ? "Generation stopped." : `Regeneration failed. ${detail}`, pending: false } : message));
      if (!wasAborted) notify("Response couldn't be regenerated", detail, "error");
    } finally { abortRef.current = null; setChatLoading(false); }
  };

  const addChatFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    const accepted = files.filter((file) => ["image/png", "image/jpeg", "image/webp"].includes(file.type) && file.size <= 4 * 1024 * 1024);
    if (accepted.length !== files.length) notify("Some attachments were skipped", "Chat vision currently accepts PNG, JPEG or WebP images up to 4 MB each.", "info");
    setChatFiles((current) => [...current, ...accepted].slice(0, 3));
    event.target.value = "";
  };

  const pollMediaJob = async (jobId: string) => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
      try {
        const job = await apiRequest<{ status?: string; message?: string; progress?: number; output_url?: string; outputs?: { download_url?: string; url?: string }[] }>(`/api/v1/media/jobs/${encodeURIComponent(jobId)}`);
        const status = job.status || "running";
        const outputUrl = job.output_url || job.outputs?.[0]?.download_url || job.outputs?.[0]?.url;
        setStudioResult({ id: jobId, status, message: job.message, progress: job.progress, outputUrl });
        if (["succeeded", "completed", "failed", "cancelled"].includes(status)) {
          if (["succeeded", "completed"].includes(status)) notify("Creative job complete", "Your output is ready and should be available in the Library.", "success");
          else notify("Creative job finished", job.message || `Job status: ${status}`, "error");
          return;
        }
      } catch (error) {
        notify("Couldn't refresh job status", error instanceof Error ? error.message : "Status request failed", "error");
        return;
      }
    }
    notify("Job is still running", "The job continues on the backend. Reopen the job from activity to check its final output.", "info");
  };

  const cancelMediaJob = async () => {
    if (!studioResult?.id) return;
    try {
      await apiRequest(`/api/v1/media/jobs/${encodeURIComponent(studioResult.id)}/cancel`, { method: "POST" });
      setStudioResult((current) => current ? { ...current, status: "cancelling", message: "Cancellation requested. Waiting for the worker to confirm." } : current);
      notify("Cancellation requested", "The backend will confirm when the provider job is stopped.", "info");
    } catch (error) { notify("Job could not be cancelled", error instanceof Error ? error.message : "Cancellation request failed.", "error"); }
  };

  const refreshAssets = async () => {
    if (!connected) { notify("Database not connected", "Configure the Neon PostgreSQL connection in Vercel Environment Variables to load saved assets.", "info"); return; }
    try {
      const result = await apiRequest<unknown>("/api/v1/assets?limit=100");
      setRemoteAssets(pickItems<RemoteAsset>(result)); notify("Library refreshed", "Asset records were loaded from the backend.", "success");
    } catch (error) { notify("Library refresh failed", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const generateMedia = async (event: FormEvent) => {
    event.preventDefault();
    if (studioMode !== "image") { notify("This creation mode is not connected yet", "Image generation is live. Audio is handled in the Voice Capture panel. Video, 3D and code generation require additional providers and backend workflows.", "info"); return; }
    if (!studioPrompt.trim()) { notify("Add a prompt first", "Describe what you want SHAP to create.", "info"); return; }
    if (studioMode === "image" && imageOperation === "edit" && !referenceFiles.some((file) => file.type.startsWith("image/"))) {
      notify("Add a reference image", "Image edit mode requires at least one source image.", "info"); return;
    }
    setStudioBusy(true); setStudioResult(null);
    try {
      const inputAssetIds: string[] = [];
      for (const file of referenceFiles) {
        const form = new FormData(); form.append("file", file);
        const uploaded = await apiRequest<{ asset_id?: string; id?: string }>("/api/v1/assets", { method: "POST", body: form });
        const assetId = uploaded.asset_id || uploaded.id;
        if (assetId) inputAssetIds.push(assetId);
      }
      const result = await apiRequest<{ job_id?: string; id?: string; status?: string; message?: string; progress?: number; output_url?: string; outputs?: { download_url?: string; url?: string }[] }>("/api/v1/media/jobs", {
        method: "POST", body: JSON.stringify({ modality: "image", operation: imageOperation === "edit" ? "image_edit" : "text_to_image", model: studioModel, prompt: studioPrompt, size: studioSize, count: Number(studioCount), input_asset_ids: inputAssetIds }),
      });
      const jobId = result.job_id || result.id || "job-created";
      const status = result.status || "queued";
      setStudioResult({ id: jobId, status, message: result.message, progress: result.progress, outputUrl: result.output_url || result.outputs?.[0]?.download_url || result.outputs?.[0]?.url });
      setReferenceFiles([]);
      notify("Creative job submitted", `Job ${jobId} is ${status}.`, "success");
      if (jobId !== "job-created" && !["succeeded", "completed", "failed", "cancelled"].includes(status)) void pollMediaJob(jobId);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "The media job could not be submitted.";
      setStudioResult({ id: "not-submitted", status: "not connected", message: detail });
      notify("Generation wasn't started", detail, "error");
    } finally { setStudioBusy(false); }
  };

  const resetAgentForm = () => {
    setEditingAgentId(null);
    setAgentName("");
    setAgentDescription("");
    setAgentInstructions("");
    setAgentModel("workspace-default");
    setAgentTools(["search_workspace_assets", "search_workspace_conversations", "create_workspace_document"]);
    setAgentMaxIterations(6);
    setAgentMaxToolCalls(12);
  };

  const beginEditAgent = (agent: RemoteAgent) => {
    const id = agent.agent_id || agent.id;
    if (!id) return;
    setEditingAgentId(id);
    setSelectedAgentId(id);
    setAgentName(agent.name);
    setAgentDescription(agent.description || "");
    setAgentInstructions(agent.instructions || "");
    setAgentModel("chat-api");
    setAgentTools(agent.tools || []);
    setAgentMaxIterations(Number(agent.configuration?.max_iterations || 6));
    setAgentMaxToolCalls(Number(agent.configuration?.max_tool_calls || 12));
    notify("Editing agent", `Changes will create a new version of ${agent.name}. Existing mission runs keep their original version.`, "info");
  };

  const createAgent = async (event: FormEvent) => {
    event.preventDefault();
    if (!agentName.trim() || !agentInstructions.trim()) { notify("Complete the agent details", "Name and instructions are both required.", "info"); return; }
    if (!agentTools.length) { notify("Select at least one tool", "An agent needs at least one permitted capability.", "info"); return; }
    const payload = { name: agentName, description: agentDescription, instructions: agentInstructions, model: agentModel, tools: agentTools, max_iterations: agentMaxIterations, max_tool_calls: agentMaxToolCalls };
    const editingId = editingAgentId;
    try {
      const saved = await apiRequest<RemoteAgent & { agent_version_id?: string; version_no?: number }>(editingId ? `/api/v1/agents/${encodeURIComponent(editingId)}` : "/api/v1/agents", {
        method: editingId ? "PATCH" : "POST",
        body: JSON.stringify(payload),
      });
      const savedId = saved.agent_id || saved.id || editingId || uid();
      const nextAgent: RemoteAgent = { ...saved, agent_id: savedId, name: saved.name || agentName, description: agentDescription, instructions: agentInstructions, status: saved.status || "active", tools: saved.tools || agentTools };
      setRemoteAgents((current) => editingId
        ? current.map((agent) => (agent.agent_id || agent.id) === editingId ? nextAgent : agent)
        : [nextAgent, ...current]);
      setSelectedAgentId(savedId);
      resetAgentForm();
      notify(editingId ? "Agent version saved" : "Agent is ready", editingId ? "A new immutable agent version is now active. Earlier missions keep their original configuration." : "The agent and its selected tool permissions are saved. You can launch a mission now.", "success");
    } catch (error) { notify(editingId ? "Agent could not be updated" : "Agent could not be created", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const runMission = async (event: FormEvent) => {
    event.preventDefault();
    if (!missionPrompt.trim()) { notify("Describe the mission", "Add a goal and the expected outcome.", "info"); return; }
    if (!selectedAgentId) { notify("Choose an agent", "Create or select an active agent before launching a mission.", "info"); return; }
    setMissionBusy(true);
    try {
      const result = await apiRequest<{ mission_id?: string; run_id?: string; status?: string; message?: string; agent_name?: string }>("/api/v1/missions", { method: "POST", body: JSON.stringify({ prompt: missionPrompt, agent_id: selectedAgentId }) });
      const item: MissionItem = { mission_id: result.mission_id, run_id: result.run_id, prompt: missionPrompt, title: missionPrompt.slice(0, 72), status: result.status || "queued", run_status: result.status || "queued", created_at: new Date().toISOString(), agent_name: result.agent_name };
      setMissions((current) => [item, ...current]);
      if (result.mission_id) await inspectMission(item);
      notify("Mission queued", result.message || `Mission assigned to ${result.agent_name || "the selected agent"}. Execution will continue through Vercel Queues.`, "success");
      setMissionPrompt("");
    } catch (error) { notify("Mission wasn't started", error instanceof Error ? error.message : "API request failed", "error"); }
    finally { setMissionBusy(false); }
  };

  const inspectMission = async (mission: MissionItem) => {
    const id = mission.mission_id || mission.id;
    if (!id) return;
    try {
      const detail = await apiRequest<MissionDetail>(`/api/v1/missions/${encodeURIComponent(id)}`);
      setMissionDetail(detail);
    } catch (error) { notify("Mission detail unavailable", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const controlMission = async (action: "pause" | "resume" | "cancel") => {
    const id = missionDetail?.mission_id;
    if (!id) return;
    try {
      const result = await apiRequest<{ status?: string; message?: string }>(`/api/v1/missions/${encodeURIComponent(id)}`, {
        method: action === "cancel" ? "POST" : "PATCH",
        body: action === "cancel" ? undefined : JSON.stringify({ action }),
      });
      if (action === "cancel") notify("Mission cancelled", "Cancellation was persisted. Any active provider call may finish its in-flight operation before the worker yields.", "success");
      else notify(action === "pause" ? "Pause requested" : "Mission resumed", result.message || `Mission status: ${result.status || action}.`, "success");
      const updated = await apiRequest<MissionDetail>(`/api/v1/missions/${encodeURIComponent(id)}`);
      setMissionDetail(updated);
      const list = await apiRequest<unknown>("/api/v1/missions?limit=30");
      setMissions(pickItems<MissionItem>(list));
    } catch (error) { notify("Mission control failed", error instanceof Error ? error.message : "The operation could not be completed.", "error"); }
  };

  const uploadLibraryFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = "";
    if (!selectedFiles.length) return;
    const allowedTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "application/pdf", "text/plain", "text/markdown", "text/csv", "audio/mpeg", "audio/wav", "audio/mp4", "audio/webm", "audio/ogg", "video/mp4", "video/webm", "video/quicktime"]);
    const files = selectedFiles.filter((file) => file.size > 0 && file.size <= 4 * 1024 * 1024 && allowedTypes.has(file.type));
    if (files.length !== selectedFiles.length) notify("Some files were skipped", "The Library accepts supported image, document, audio or video types up to 4 MB per file on the standard Vercel upload route.", "info");
    if (!files.length) return;
    setLibraryBusy(true); setLibraryMessage("");
    try {
      for (const file of files) {
        const data = new FormData(); data.append("file", file);
        const result = await apiRequest<{ asset_id?: string; id?: string; download_url?: string }>("/api/v1/assets", { method: "POST", body: data });
        const assetId = result.asset_id || result.id || uid();
        const url = URL.createObjectURL(file);
        setLibraryFiles((current) => [...current, { id: assetId, name: file.name, size: file.size, type: file.type || "application/octet-stream", file, url }]);
        setRemoteAssets((current) => [...current, { id: assetId, filename: file.name, mime_type: file.type, byte_size: file.size, download_url: result.download_url }]);
      }
      setLibraryMessage(`${files.length} file${files.length === 1 ? "" : "s"} uploaded successfully.`);
      notify("Upload complete", `${files.length} asset${files.length === 1 ? "" : "s"} stored in your library.`, "success");
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Upload failed.";
      setLibraryMessage(detail); notify("Upload failed", detail, "error");
    } finally { setLibraryBusy(false); }
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      notify("Recording isn't supported", "Use a recent browser with microphone access.", "error"); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordingChunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) recordingChunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (recordedAudio) URL.revokeObjectURL(recordedAudio);
        setRecordedAudio(URL.createObjectURL(blob));
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
      };
      mediaRecorderRef.current = recorder; recorder.start(); setRecording(true);
    } catch { notify("Microphone permission needed", "Allow microphone access in your browser and try again.", "error"); }
  };

  const stopRecording = () => { if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") mediaRecorderRef.current.stop(); };

  // Chat voice input: record in-browser, transcribe through the existing Nova-3
  // endpoint, then place editable text in the composer (never auto-send speech).
  const transcribeChatRecording = async (blob: Blob) => {
    if (!blob.size) { notify("No audio captured", "Try recording again and speak closer to your microphone.", "error"); return; }
    if (blob.size > 4 * 1024 * 1024) { notify("Recording is too large", "Keep voice messages shorter than the 4 MB upload limit, then try again.", "error"); return; }
    setChatTranscribing(true);
    try {
      const mime = (blob.type || "audio/webm").split(";")[0].toLowerCase();
      const extensionByMime: Record<string, string> = {
        "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a",
        "audio/mpeg": "mp3", "audio/wav": "wav",
      };
      const extension = extensionByMime[mime] || "webm";
      const audioFile = new File([blob], `shap-voice-message.${extension}`, { type: mime });
      const form = new FormData();
      form.append("file", audioFile);
      form.append("persist", "false");
      const result = await apiRequest<{ text?: string; transcript?: string }>("/api/v1/audio/transcriptions", { method: "POST", body: form });
      const transcript = (result.text || result.transcript || "").trim();
      if (!transcript) throw new Error("No speech was recognized. Please try again.");
      setChatInput((current) => current.trim() ? `${current.trim()}\n\n${transcript}` : transcript);
      notify("Voice message transcribed", "Review the words in the message box, then press Send.", "success");
    } catch (error) {
      notify("Voice transcription failed", error instanceof Error ? error.message : "The audio could not be transcribed.", "error");
    } finally { setChatTranscribing(false); }
  };

  const startChatRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      notify("Microphone unavailable", "Use a modern browser and allow microphone access. SHAP must be opened over HTTPS.", "error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      chatMicStreamRef.current = stream;
      const preferredMime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((mime) => MediaRecorder.isTypeSupported(mime));
      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      chatRecordingChunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chatRecordingChunksRef.current.push(event.data); };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        chatMicStreamRef.current = null;
        setChatRecording(false);
        notify("Recording failed", "The browser could not capture microphone audio. Please try again.", "error");
      };
      recorder.onstop = () => {
        const captured = new Blob(chatRecordingChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        stream.getTracks().forEach((track) => track.stop());
        chatMicStreamRef.current = null;
        chatMediaRecorderRef.current = null;
        setChatRecording(false);
        void transcribeChatRecording(captured);
      };
      chatMediaRecorderRef.current = recorder;
      recorder.start(1000);
      setChatRecording(true);
    } catch (error) {
      chatMicStreamRef.current?.getTracks().forEach((track) => track.stop());
      chatMicStreamRef.current = null;
      notify("Microphone permission needed", error instanceof Error && error.name === "NotAllowedError" ? "Allow microphone access for this site in your browser, then try again." : "SHAP could not access a microphone. Check your browser and device settings.", "error");
    }
  };

  const stopChatRecording = () => {
    if (chatMediaRecorderRef.current && chatMediaRecorderRef.current.state !== "inactive") chatMediaRecorderRef.current.stop();
  };

  const transcribeAudio = async () => {
    if (!recordedAudio && !audioFile) { notify("Add audio first", "Record a clip or choose an audio file before requesting transcription.", "info"); return; }
    setAudioBusy(true);
    try {
      let blob: Blob;
      if (audioFile) blob = audioFile;
      else if (recordedAudio) blob = await fetch(recordedAudio).then((response) => response.blob());
      else throw new Error("No audio source is selected.");
      const data = new FormData(); data.append("file", new File([blob], audioFile?.name || "recording.webm", { type: blob.type || "audio/webm" }));
      const result = await apiRequest<{ text?: string; transcript?: string }>("/api/v1/audio/transcriptions", { method: "POST", body: data });
      setAudioText(result.text || result.transcript || ""); notify("Transcription complete", "The transcript has been returned by the connected service.", "success");
    } catch (error) { notify("Transcription unavailable", error instanceof Error ? error.message : "API request failed", "error"); }
    finally { setAudioBusy(false); }
  };

  const analyzeTranscript = () => {
    const transcript = audioText.trim();
    if (!transcript) { notify("No transcript to analyze", "Transcribe a recording or paste text first.", "info"); return; }
    setChatInput(`Analyze this audio transcript. Provide a concise summary, key topics, important decisions, action items, notable quotes, and any uncertainties. Do not invent speaker identities.\n\nTranscript:\n${transcript}`);
    go("chat");
    notify("Transcript ready for analysis", "Review the prompt in Chat and send it when ready.", "success");
  };

  const generateSpeech = async () => {
    if (!audioText.trim()) { notify("Add some text", "Enter the words you want spoken.", "info"); return; }
    setAudioBusy(true);
    try {
      const result = await apiRequest<{ audio_url?: string; url?: string }>("/api/v1/audio/speech", { method: "POST", body: JSON.stringify({ text: audioText, voice: speechVoice }) });
      const url = result.audio_url || result.url;
      if (!url) throw new Error("The audio service returned no playback URL.");
      setSpeechAudio(url); notify("Speech generated", "The generated audio is ready to play.", "success");
    } catch (error) { notify("Speech generation unavailable", error instanceof Error ? error.message : "API request failed", "error"); }
    finally { setAudioBusy(false); }
  };

  const saveWorkspace = async () => {
    try {
      await apiRequest("/api/v1/workspace", { method: "PATCH", body: JSON.stringify({ name: workspaceName, slug: workspaceSlug, require_approval: requireApproval }) });
      setWorkspaceInfo({ name: workspaceName, slug: workspaceSlug, require_approval: requireApproval });
      notify("Workspace settings saved", "The workspace configuration has been updated.", "success");
    } catch (error) { notify("Workspace settings not saved", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const toggleApproval = async () => {
    const next = !requireApproval;
    try {
      await apiRequest("/api/v1/workspace/settings", { method: "PATCH", body: JSON.stringify({ require_approval: next }) });
      setRequireApproval(next); notify("Approval policy updated", next ? "External actions will require approval." : "Approval requirement was disabled.", "success");
    } catch (error) { notify("Policy was not changed", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const approveAction = async (id: string, decision: "approved" | "rejected") => {
    try {
      await apiRequest(`/api/v1/sentinel/approvals/${id}/decision`, { method: "POST", body: JSON.stringify({ decision }) });
      setApprovals((current) => current.filter((item) => (item.action_request_id || item.id) !== id));
      notify(`Action ${decision}`, "The decision was saved to the approval record.", "success");
    } catch (error) { notify("Decision not recorded", error instanceof Error ? error.message : "API request failed", "error"); }
  };

  const configuredProviderCount = connections.filter((connection) => connection.status === "configured").length;
  const cloudflareConfigured = connections.some((connection) => connection.provider?.toLowerCase().includes("cloudflare workers ai") && connection.status === "configured");
  const storageConnection = connections.find((connection) => connection.provider?.toLowerCase().includes("vercel blob"));
  const storageConfigured = storageConnection?.status === "configured" || storageConnection?.status === "verification_required";
  const imageApiConfigured = connections.some((connection) => connection.provider?.toLowerCase().includes("image api") && connection.status === "configured");
  const imageGenerationReady = imageApiConfigured && storageConfigured;
  const audioGenerationReady = cloudflareConfigured && storageConfigured;
  const matchingNav = useMemo(() => navGroups.flatMap((group) => group.items).filter((item) => item.label.toLowerCase().includes(commandQuery.toLowerCase())), [commandQuery]);
  const filteredLibrary = useMemo(() => libraryFiles.filter((file) => {
    const matchesSearch = file.name.toLowerCase().includes(librarySearch.toLowerCase());
    const matchesType = libraryFilter === "all" || (libraryFilter === "images" ? file.type.startsWith("image/") : libraryFilter === "audio" ? file.type.startsWith("audio/") : file.type.startsWith("application/") || file.type.startsWith("text/"));
    return matchesSearch && matchesType;
  }), [libraryFiles, librarySearch, libraryFilter]);

  const filteredAuditEvents = useMemo(() => auditEvents.filter((event) => `${event.summary || ""} ${event.event_type || ""} ${event.actor_email || ""} ${event.subject_type || ""}`.toLowerCase().includes(auditSearch.toLowerCase())), [auditEvents, auditSearch]);

  const sectionAction = active === "chat" ? <button className="button button-primary" onClick={startNewChat}><Icon name="plus" size={16}/> New chat</button> : active === "studio" ? <StatusPill tone="indigo">5 creative modes</StatusPill> : active === "agents" ? <button className="button button-primary" onClick={() => document.getElementById("new-agent-name")?.focus()}><Icon name="plus" size={16}/> New agent</button> : undefined;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "mobile-open" : ""}`}>
        <div className="sidebar-top">
          <div className="brand-lockup"><BrandMark/><div><div className="brand-word">shap<span>.</span></div><div className="brand-caption">YOUR AI WORKSPACE</div></div></div>
          <button className="icon-button mobile-close" aria-label="Close menu" onClick={() => setMobileNav(false)}><Icon name="close"/></button>
          <button className="workspace-switcher" onClick={() => void openWorkspacePicker()} aria-haspopup="dialog" aria-expanded={workspacePickerOpen}>
            <span className="workspace-avatar">{workspaceName.slice(0, 1).toUpperCase() || "S"}</span><span className="workspace-text"><strong>{workspaceName}</strong><small>{workspaceSlug || "Workspace"}</small></span><Icon name="chevron" size={15}/>
          </button>
        </div>
        <nav className="side-nav" aria-label="Main navigation">
          {navGroups.map((group) => <div className="nav-group" key={group.label}><div className="nav-label">{group.label}</div>{group.items.map((item) => <button key={item.id} className={`nav-item ${active === item.id ? "active" : ""} ${item.id === "studio" ? "signal-accent" : ""}`} onClick={() => go(item.id)}><Icon name={item.icon} size={18}/><span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}</button>)}</div>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span className={`pulse-dot ${backendState === "online" ? "online" : ""}`}/><div><strong>{backendState === "online" ? "Backend connected" : "Preview workspace"}</strong><small>{backendState === "online" ? "Live API available" : "Application services are standing by"}</small></div><button className="tiny-arrow" onClick={() => go("settings")} aria-label="Open settings"><Icon name="arrow" size={15}/></button></div>
          <button className="profile-row" onClick={() => go("settings")}><div className="profile-avatar">A</div><div className="profile-copy"><strong>Workspace owner</strong><small>Personal account</small></div><Icon name="dots" size={18}/></button>
        </div>
      </aside>
      {mobileNav && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMobileNav(false)}/>}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open menu" onClick={() => setMobileNav(true)}><Icon name="menu"/></button><div className="breadcrumbs"><span>{workspaceName}</span><b>/</b><strong>{page.eyebrow.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}</strong></div></div>
          <div className="topbar-actions">
            <button className="global-search" onClick={() => { setCommandOpen(true); setCommandQuery(""); }}><Icon name="search" size={16}/><span>Search anything...</span><kbd>⌘ K</kbd></button>
            <div className="topbar-notifications"><button className={`icon-button ${notificationsOpen ? "pressed" : ""}`} aria-label="Notifications" onClick={() => setNotificationsOpen((value) => !value)}><Icon name="bell" size={19}/><i/></button>{notificationsOpen && <div className="notification-popover"><div className="popover-title">Notifications <span>{notifications.filter((item) => !item.read_at).length} unread</span></div>{notifications.length ? <div className="notification-list">{notifications.map((item) => <button className={`notification-item ${item.read_at ? "read" : "unread"}`} key={item.notification_id || item.id} onClick={() => void markNotificationRead(item)}><i/><span><strong>{item.title || "Workspace notification"}</strong><small>{item.body || "Open to mark this notification as read."}</small><time>{item.created_at ? new Date(item.created_at).toLocaleString() : "Recently"}</time></span></button>)}</div> : <div className="notification-empty"><div className="notification-check"><Icon name="check"/></div><strong>{connected ? "Nothing needs your attention" : "No notifications loaded"}</strong><p>{connected ? "Workspace events and approvals will appear here." : "Configure Neon PostgreSQL in Vercel to load persisted notifications."}</p></div>}</div>}</div>
            <div className="topbar-divider"/><button className="topbar-avatar" onClick={() => go("settings")} aria-label="Account settings">A</button>
          </div>
        </header>

        <div className="content-wrap">
          {active === "overview" && <>
            <div className="welcome-band"><div className="welcome-copy"><div className="eyebrow light-eyebrow">A SPACE TO THINK BIGGER</div><h1>{nowLabel}.<br/><em>What are we working on?</em></h1><p>Bring a question, a rough idea, or a complex task. SHAP gives your work a place to take shape.</p><div className="welcome-actions"><button className="button button-white" onClick={() => go("chat")}><Icon name="message" size={16}/> Start a conversation <Icon name="arrow-right" size={15}/></button><button className="button button-ghost-white" onClick={() => go("studio")}><Icon name="spark" size={16}/> Open creative studio</button></div></div><div className="welcome-art" aria-hidden="true"><div className="orbit orbit-a"/><div className="orbit orbit-b"/><div className="orb-core"><BrandMark/></div><div className="orbit-dot dot-a"/><div className="orbit-dot dot-b"/><div className="orbit-dot dot-c"/></div><div className="welcome-index">SHAP / 001</div></div>
            <div className="section-intro-row"><div><div className="eyebrow">YOUR WORKSPACE</div><h2>Everything starts somewhere.</h2></div><StatusPill tone={backendState === "online" ? "green" : "amber"} dot>{backendState === "online" ? "Connected" : "Setup in progress"}</StatusPill></div>
            <div className="launch-grid">
              <button className="launch-card launch-chat" onClick={() => go("chat")}><div className="launch-top"><div className="launch-icon violet"><Icon name="message" size={20}/></div><span className="launch-arrow"><Icon name="arrow-up" size={16}/></span></div><div><h3>Ask SHAP</h3><p>Think, explore, research, and create through conversation.</p></div><span className="launch-foot">CONVERSATION <b>01</b></span></button>
              <button className="launch-card launch-create" onClick={() => go("studio")}><div className="launch-top"><div className="launch-icon coral"><Icon name="sparkles" size={20}/></div><span className="launch-arrow"><Icon name="arrow-up" size={16}/></span></div><div><h3>Make something</h3><p>Work across image creation, voice, and audio understanding.</p></div><span className="launch-foot">CREATIVE STUDIO <b>02</b></span></button>
              <button className="launch-card launch-agent" onClick={() => go("agents")}><div className="launch-top"><div className="launch-icon mint"><Icon name="bot" size={20}/></div><span className="launch-arrow"><Icon name="arrow-up" size={16}/></span></div><div><h3>Delegate a task</h3><p>Design an agent to carry a multi-step task forward.</p></div><span className="launch-foot">AGENT WORKSPACE <b>03</b></span></button>
            </div>
            <div className="overview-lower">
              <section className="panel setup-panel"><div className="panel-heading"><div><div className="eyebrow">GETTING READY</div><h3>Bring SHAP online</h3></div><StatusPill tone="amber">2 steps to go</StatusPill></div><p className="panel-lede">The interface and first Vercel-native routes are implemented. Configure Neon PostgreSQL, a private Vercel Blob store and optional AI providers to enable persistent data and live multimodal features.</p><div className="setup-list"><div className="setup-item done"><span className="setup-number"><Icon name="check" size={14}/></span><div><strong>Workspace interface</strong><small>Navigation and feature surfaces are ready.</small></div><StatusPill tone="green">Ready</StatusPill></div><div className={`setup-item ${backendState === "online" ? "done" : ""}`}><span className="setup-number">{backendState === "online" ? <Icon name="check" size={14}/> : "02"}</span><div><strong>Configure Neon PostgreSQL</strong><small>Connect the remote Neon PostgreSQL database through Vercel server-side functions.</small></div><button className="text-button" onClick={() => go("settings")}>{backendState === "online" ? "Connected" : "Configure"} <Icon name="arrow-right" size={14}/></button></div><div className="setup-item"><span className="setup-number">03</span><div><strong>Add an AI provider</strong><small>Configure text, vision, image, and audio models.</small></div><button className="text-button" onClick={() => go("models")}>Explore <Icon name="arrow-right" size={14}/></button></div></div></section>
              <section className="panel activity-panel"><div className="panel-heading"><div><div className="eyebrow">RECENT ACTIVITY</div><h3>Your work will live here.</h3></div><Icon name="activity" className="muted-icon"/></div><div className="activity-empty"><div className="activity-illustration"><div className="activity-line line-one"/><div className="activity-line line-two"/><div className="activity-node"><Icon name="spark"/></div></div><p>Nothing here just yet.</p><span>Start a conversation or create your first asset to build your workspace history.</span></div></section>
            </div>
          </>}

          {active === "chat" && <>
            <SectionHeading {...page} action={sectionAction}/>
            <div className="chat-layout">
              <aside className="chat-history panel"><div className="chat-history-head"><strong>Conversations</strong><button className="mini-icon" aria-label="New conversation" onClick={startNewChat}><Icon name="plus"/></button></div><div className="chat-history-search"><Icon name="search" size={15}/><input aria-label="Search conversations" placeholder="Find a conversation" value={conversationSearch} onChange={(event) => setConversationSearch(event.target.value)}/></div><div className="history-section-label">RECENT</div>{remoteLoading && conversations.length === 0 ? <div className="history-empty"><span className="button-spinner dark-spinner"/>Loading conversations…</div> : conversations.filter((item) => String(item.title || "New conversation").toLowerCase().includes(conversationSearch.toLowerCase())).length ? <div className="conversation-list">{conversations.filter((item) => String(item.title || "New conversation").toLowerCase().includes(conversationSearch.toLowerCase())).map((item) => <button key={item.conversation_id || item.id} className={`conversation-item ${(selectedConversationId === (item.conversation_id || item.id) ? "selected" : "")}`} onClick={() => void openConversation(item)}><Icon name="message" size={14}/><span>{item.title || "Untitled conversation"}</span></button>)}</div> : <div className="history-empty"><Icon name="message" size={18}/><span>{connected ? "No saved conversations yet." : "Conversation history is currently unavailable."}</span></div>}<div className="chat-history-foot"><span className="privacy-dot"/> Private to this workspace</div></aside>
              <section className="chat-main panel"><div className="chat-toolbar"><div className="model-picker"><span className="model-orb"><Icon name="spark" size={14}/></span><select value={chatModel} onChange={(event) => setChatModel(event.target.value)} aria-label="Select chat model"><option value="workspace-default">Workspace default</option>{remoteModels.filter((model) => model.is_active !== false && (!model.modality || model.modality === "text")).map((model) => { const key = model.model_key || model.model_id || model.id; return key ? <option key={key} value={key}>{model.display_name || key}{model.provider_name ? ` · ${model.provider_name}` : ""}</option> : null; })}{!remoteModels.length && <><option value="chat-api">Groq · GPT OSS</option></>}</select><StatusPill tone="neutral">Text generation</StatusPill></div><div className="chat-options-wrap"><button className={`mini-icon ${chatOptionsOpen ? "pressed" : ""}`} aria-label="Conversation options" aria-expanded={chatOptionsOpen} onClick={() => setChatOptionsOpen((value) => !value)}><Icon name="dots"/></button>{chatOptionsOpen && <div className="chat-options-menu"><button onClick={exportConversation} disabled={!chatMessages.length}><Icon name="download" size={14}/> Export as Markdown</button><button onClick={() => void renameConversation()} disabled={!selectedConversationId}><Icon name="edit" size={14}/> Rename conversation</button><button className="danger-action" onClick={() => void deleteConversation()} disabled={!selectedConversationId}><Icon name="trash" size={14}/> Delete conversation</button></div>}</div></div>
                <div className={`messages-area ${chatMessages.length ? "has-messages" : ""}`}>
                  {chatMessages.length === 0 ? <div className="chat-welcome"><div className="chat-welcome-mark"><BrandMark/></div><div className="eyebrow">YOUR THINKING PARTNER</div><h2>Where should we<br/><em>begin?</em></h2><p>Ask a question, bring a file, or start with one of these.</p><div className="prompt-suggestions">{starterPrompts.map((item) => <button key={item.title} onClick={() => { setChatInput(item.prompt); }}><span><Icon name={item.icon} size={17}/></span><div><strong>{item.title}</strong><small>{item.prompt.slice(0, 70)}…</small></div><Icon name="arrow-right" size={15}/></button>)}</div></div> : <div className="message-stack">{chatMessages.map((message) => <div className={`message-row ${message.role}`} key={message.id}><div className={`message-avatar ${message.role}`}>{message.role === "assistant" ? <BrandMark/> : message.role === "user" ? "A" : <Icon name="info"/>}</div><div className="message-body"><div className="message-meta"><strong>{message.role === "assistant" ? "SHAP" : message.role === "user" ? "You" : "System"}</strong><span>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>{message.pending && <span className="typing-indicator"><i/><i/><i/></span>}</div><div className="message-markdown">{message.content ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown> : message.pending ? null : <p>No response content.</p>}</div>{message.content && <div className="message-tools"><button onClick={() => { navigator.clipboard?.writeText(message.content); notify("Copied", "Message copied to clipboard.", "success"); }}><Icon name="copy" size={13}/> Copy</button>{message.role === "assistant" && <button onClick={() => void regenerateLast()}><Icon name="refresh" size={13}/> Regenerate</button>}</div>}</div></div>)}</div>}
                  <div ref={messageEndRef}/>
                </div>
                <div className="composer-wrap"><div className="composer-attachments">{chatFiles.map((file, index) => <span className="attachment-chip" key={`${file.name}-${index}`}><Icon name="file" size={13}/>{file.name}<button onClick={() => setChatFiles((current) => current.filter((_, i) => i !== index))} aria-label={`Remove ${file.name}`}><Icon name="close" size={12}/></button></span>)}</div><form className="composer" onSubmit={(event) => sendChat(event)}><textarea value={chatInput} onChange={(event) => setChatInput(event.target.value)} onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendChat(); } }} placeholder="Message SHAP…" rows={2} aria-label="Message SHAP"/><div className="composer-bottom"><div className="composer-tools"><input ref={uploadRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={addChatFiles}/><button type="button" className="composer-tool" onClick={() => uploadRef.current?.click()}><Icon name="paperclip" size={17}/><span>Attach images</span></button><button type="button" className="composer-tool" onClick={() => go("studio")}><Icon name="image" size={17}/><span>Create media</span></button><button type="button" className={`composer-tool ${chatRecording ? "voice-recording" : ""}`} onClick={() => chatRecording ? stopChatRecording() : void startChatRecording()} disabled={chatTranscribing || (chatLoading && !chatRecording)} aria-label={chatRecording ? "Stop voice recording" : "Record a voice message"} title={chatRecording ? "Stop recording" : "Record a voice message"}><Icon name={chatRecording ? "stop" : "mic"} size={17}/><span>{chatRecording ? "Stop recording" : chatTranscribing ? "Transcribing…" : "Record voice"}</span></button></div><div className="composer-submit"><span className="composer-hint">Enter to send · Shift + Enter for a new line</span>{chatLoading && <button type="button" className="stop-generation" onClick={() => abortRef.current?.abort()}><Icon name="stop" size={13}/> Stop</button>}<button className="send-button" type="submit" disabled={!chatInput.trim() || chatLoading} aria-label="Send message">{chatLoading ? <span className="button-spinner"/> : <Icon name="arrow-up" size={18}/>}</button></div></div></form>{(chatRecording || chatTranscribing) && <div className="voice-input-status" role="status"><span className={chatRecording ? "voice-live-dot" : "voice-working-dot"}/>{chatRecording ? "Listening… select Stop recording when you are finished." : "Transcribing your voice with Deepgram Nova-3…"}</div>}<div className="composer-disclaimer">SHAP can make mistakes. Verify important information. <span>{connected ? "Server-side services connected" : "Preview mode · limited functionality"}</span></div></div>
              </section>
            </div>
          </>}

          {active === "studio" && <>
            <SectionHeading {...page} action={<StatusPill tone="signal">Creative workspace</StatusPill>}/>
            <div className="studio-tabs" role="tablist" aria-label="Creative modes">{studioModes.map((mode) => { const available = mode.id === "image" || mode.id === "audio"; return <button key={mode.id} type="button" role="tab" aria-selected={studioMode === mode.id} aria-disabled={!available} title={available ? mode.label : `${mode.label} is not available yet`} disabled={!available} className={studioMode === mode.id ? "selected" : ""} onClick={() => { setStudioMode(mode.id); setStudioResult(null); }}><Icon name={mode.icon} size={17}/>{mode.label}{!available && <small className="mode-soon">Soon</small>}</button>; })}</div>
            <div className="studio-layout"><section className="panel studio-controls"><div className="panel-kicker"><span className="eyebrow">{studioMode === "threeD" ? "3D WORKBENCH" : `${studioMode.toUpperCase()} WORKBENCH`}</span><StatusPill tone={studioMode === "image" ? (imageGenerationReady ? "green" : "amber") : studioMode === "audio" ? (audioGenerationReady ? "green" : "amber") : "neutral"}>{studioMode === "image" ? (imageGenerationReady ? "Image available" : "Unavailable") : studioMode === "audio" ? (audioGenerationReady ? "Audio available" : "Unavailable") : "Not connected"}</StatusPill></div><h2>{studioModes.find((mode) => mode.id === studioMode)?.label} creation</h2><p className="panel-lede">{studioModes.find((mode) => mode.id === studioMode)?.helper}</p>
                <form onSubmit={generateMedia} className="studio-form"><label className="field-label" htmlFor="studio-prompt">Describe what you want to create</label><textarea id="studio-prompt" className="field-textarea" rows={5} value={studioPrompt} onChange={(event) => setStudioPrompt(event.target.value)} placeholder={studioMode === "image" ? "A quiet architectural reading room in warm afternoon light, tactile materials, editorial composition…" : studioMode === "audio" ? "Describe the voice, tone, language, and sound you want…" : `Describe your ${studioModes.find((mode) => mode.id === studioMode)?.label.toLowerCase()} output…`}/>
                  {studioMode === "image" && <><div className="field-block"><label className="field-label" htmlFor="image-operation">Image workflow</label><select id="image-operation" className="field-select" value={imageOperation} onChange={(event) => setImageOperation(event.target.value as "generate" | "edit")}><option value="generate">Generate from text</option><option value="edit">Edit with reference image</option></select></div><div className="field-block"><label className="field-label" htmlFor="studio-model">Image model</label><select id="studio-model" className="field-select" value={studioModel} onChange={(event) => setStudioModel(event.target.value)}>{remoteModels.filter((model) => model.modality === "image" && model.is_active !== false).map((model) => { const key = model.model_key || model.model_id || model.id; return key ? <option key={key} value={key}>{model.display_name || key}{model.provider_name ? ` · ${model.provider_name}` : ""}</option> : null; })}{!remoteModels.some((model) => model.modality === "image" && model.is_active !== false) && <><option value="provider-default">Cloudflare FLUX.2 Klein 4B</option></>}</select><div className="field-help">Image generation and reference editing use Cloudflare Workers AI.</div></div></>}
                  <div className="field-row"><div className="field-block"><label className="field-label" htmlFor="studio-size">Output size</label><select id="studio-size" className="field-select" value={studioSize} onChange={(event) => setStudioSize(event.target.value)}><option>1024 × 1024</option><option>1024 × 1536</option><option>1536 × 1024</option><option>512 × 512</option></select></div><div className="field-block"><label className="field-label" htmlFor="studio-count">Variations</label><select id="studio-count" className="field-select" value={studioCount} onChange={(event) => setStudioCount(event.target.value)}><option value="1">1 output</option><option value="2">2 outputs</option><option value="3">3 outputs</option><option value="4">4 outputs</option></select></div></div>
                  <input ref={referenceUploadRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(event: ChangeEvent<HTMLInputElement>) => { const selected = Array.from(event.target.files || []); const accepted = selected.filter((file) => ["image/png", "image/jpeg", "image/webp"].includes(file.type) && file.size <= 4 * 1024 * 1024); if (accepted.length !== selected.length) notify("Some reference images were skipped", "Use PNG, JPEG or WebP files up to 4 MB each.", "info"); setReferenceFiles((current) => [...current, ...accepted].slice(0, 4)); event.target.value = ""; }}/><div className="reference-upload"><Icon name="image"/><div><strong>Add reference images</strong><small>Up to 4 PNG, JPEG or WebP images · 4 MB maximum each.</small></div><button type="button" className="button button-secondary button-small" onClick={() => referenceUploadRef.current?.click()}>Add files</button></div>{referenceFiles.length > 0 && <div className="reference-file-list">{referenceFiles.map((file, index) => <span key={`${file.name}-${index}`}><Icon name="file" size={12}/>{file.name}<button type="button" onClick={() => setReferenceFiles((current) => current.filter((_, i) => i !== index))} aria-label={`Remove ${file.name}`}><Icon name="close" size={11}/></button></span>)}</div>}
                  <button className="button button-signal generate-button" disabled={studioBusy || !studioPrompt.trim() || studioMode !== "image"} type="submit">{studioBusy ? <span className="button-spinner"/> : <Icon name="sparkles" size={17}/>} {studioBusy ? "Submitting job…" : `Create ${studioMode === "threeD" ? "3D asset" : studioMode}`}</button>
                </form>
              </section>
              <section className="panel studio-canvas"><div className="canvas-toolbar"><div><div className="eyebrow">OUTPUT CANVAS</div><strong>Your creative space</strong></div><div className="canvas-actions"><StatusPill tone={studioResult?.status === "succeeded" || studioResult?.status === "completed" ? "green" : studioResult?.status === "failed" || studioResult?.status === "cancelled" ? "red" : studioResult ? "amber" : "neutral"}>{studioResult?.status || "No active job"}</StatusPill>{studioResult?.outputUrl ? <a className="mini-icon" aria-label="Open generated output" href={studioResult.outputUrl} target="_blank" rel="noreferrer"><Icon name="external"/></a> : <button className="mini-icon" aria-label="Clear output" onClick={() => setStudioResult(null)}><Icon name="close"/></button>}</div></div>{studioResult ? <div className="job-result">{studioResult.outputUrl && (studioMode === "image" ? <img className="generated-output" src={studioResult.outputUrl} alt="Generated output"/> : studioMode === "audio" ? <audio className="speech-player" controls src={studioResult.outputUrl}/> : studioMode === "video" ? <video className="generated-output" controls src={studioResult.outputUrl}/> : <a className="text-button" href={studioResult.outputUrl} target="_blank" rel="noreferrer">Open generated asset <Icon name="external" size={14}/></a>)}<div className="job-orb"><Icon name="clock" size={25}/></div><StatusPill tone={studioResult.status === "succeeded" || studioResult.status === "completed" ? "green" : studioResult.status === "failed" || studioResult.status === "cancelled" ? "red" : "amber"}>{studioResult.status}</StatusPill><h3>{["queued", "running", "processing"].includes(studioResult.status) ? "Your job is being processed." : ["succeeded", "completed"].includes(studioResult.status) ? "Your output is ready." : "The job needs attention."}</h3><p>{studioResult.message || `Job reference: ${studioResult.id}`}</p>{typeof studioResult.progress === "number" && <div className="job-progress"><div><span>Generation progress</span><strong>{Math.max(0, Math.min(100, Math.round(studioResult.progress)))}%</strong></div><span className="job-progress-track"><i style={{ width: `${Math.max(0, Math.min(100, studioResult.progress))}%` }}/></span></div>}<div className="job-result-actions">{["queued", "running", "processing", "cancelling"].includes(studioResult.status) && <button className="button button-secondary" onClick={() => void cancelMediaJob()} disabled={studioResult.status === "cancelling"}>Cancel job</button>}<button className="button button-secondary" onClick={() => go("usage")}>View activity <Icon name="arrow-right" size={15}/></button></div></div> : <div className="canvas-empty"><div className="canvas-grid"/><div className="canvas-center-mark"><BrandMark/></div><div className="canvas-empty-copy"><span className="eyebrow">A CLEAN CANVAS</span><h3>Ideas become artifacts here.</h3><p>Image generation uses Cloudflare FLUX.2 Klein 4B. Audio transcription and speech synthesis use Cloudflare Workers AI. Video and 3D are intentionally excluded from this release.</p></div><div className="canvas-coordinate">SHAP / STUDIO / {studioMode.toUpperCase()}</div></div>}<div className="canvas-foot"><span><i className="privacy-dot"/> Workspace assets stay private</span><span>Output history appears in Library</span></div></section></div>
            {studioMode === "audio" && <section className="panel audio-lab"><div className="audio-lab-head"><div><div className="eyebrow">VOICE CAPTURE</div><h3>Record and transcribe</h3><p>Recordings are captured in this browser, then sent to Cloudflare Nova-3. Transcripts and source audio are saved to your private Library.</p></div><div className="record-state"><span className={recording ? "recording-dot" : ""}/>{recording ? "Recording" : "Ready"}</div></div><div className="audio-record-row"><button className={`record-button ${recording ? "is-recording" : ""}`} onClick={recording ? stopRecording : startRecording}><Icon name={recording ? "stop" : "mic"} size={20}/>{recording ? "Stop recording" : "Start recording"}</button><label className="button button-secondary button-small audio-file-button"><Icon name="upload" size={14}/> Choose audio<input type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/webm,audio/ogg,audio/flac,audio/aac" onChange={(event) => { const file = event.target.files?.[0] || null; if (file && file.size > 4 * 1024 * 1024) { notify("Audio file is too large", "Choose an audio file up to 4 MB on the standard Vercel upload route.", "info"); event.target.value = ""; return; } setAudioFile(file); }}/></label>{recordedAudio && <audio controls src={recordedAudio}/>}<button className="button button-secondary" disabled={(!recordedAudio && !audioFile) || audioBusy} onClick={transcribeAudio}>{audioBusy ? "Processing…" : "Transcribe audio"}</button></div>{audioFile && <div className="selected-audio"><Icon name="file" size={14}/>{audioFile.name}<button className="mini-icon" onClick={() => setAudioFile(null)} aria-label="Remove audio file"><Icon name="close" size={13}/></button></div>}<label className="field-label" htmlFor="audio-transcript">Transcript / text to speak</label><textarea id="audio-transcript" className="field-textarea" rows={5} value={audioText} onChange={(event) => setAudioText(event.target.value)} placeholder="A returned transcript will appear here, or enter text to synthesize into speech."/><div className="audio-speech-row"><button className="button button-secondary" disabled={!audioText.trim()} onClick={analyzeTranscript}><Icon name="message" size={15}/> Analyze transcript in Chat</button><div className="field-block"><label className="field-label" htmlFor="speech-voice">Voice preset</label><select id="speech-voice" className="field-select" value={speechVoice} onChange={(event) => setSpeechVoice(event.target.value)}><option value="neutral">Neutral</option><option value="warm">Warm</option><option value="bright">Bright</option><option value="narration">Narration</option></select></div><button className="button button-primary" disabled={audioBusy || !audioText.trim()} onClick={generateSpeech}><Icon name="audio" size={15}/>{audioBusy ? "Working…" : "Generate speech"}</button></div>{speechAudio && <audio className="speech-player" controls src={speechAudio}/>}</section>}
          </>}

          {active === "agents" && <>
            <SectionHeading {...page} action={<StatusPill tone="signal">Vercel agent runtime</StatusPill>}/>
            <div className="agent-overview-strip"><div className="agent-overview-symbol"><Icon name="workflow" size={23}/></div><div><strong>Clear instructions. Visible execution. Human control.</strong><p>Agents plan and execute bounded tool calls through the configured Chat API. Runs, tool calls, artifacts and status changes persist in Neon PostgreSQL and Vercel Queues.</p></div><StatusPill tone="indigo">Agent system</StatusPill></div>
            <div className="agents-grid">
              <section className="panel agent-create-panel">
                <div className="eyebrow">AGENT DESIGNER · {editingAgentId ? "NEW VERSION" : "NEW AGENT"}</div>
                <h2>{editingAgentId ? "Refine your agent." : "Create a focused agent."}</h2>
                <p className="panel-lede">Give an agent one clear responsibility, explicit permissions and instructions it can follow consistently.</p>
                <form onSubmit={createAgent} className="agent-form">
                  <div className="field-block"><label htmlFor="new-agent-name" className="field-label">Agent name</label><input id="new-agent-name" className="field-input" value={agentName} onChange={(event) => setAgentName(event.target.value)} placeholder="e.g. Research analyst" maxLength={200}/></div>
                  <div className="field-block"><label htmlFor="agent-description" className="field-label">Description <span className="field-hint">Optional</span></label><input id="agent-description" className="field-input" value={agentDescription} onChange={(event) => setAgentDescription(event.target.value)} placeholder="What this agent is responsible for" maxLength={2000}/></div>
                  <div className="field-block"><label htmlFor="agent-instructions" className="field-label">Core instructions</label><textarea id="agent-instructions" className="field-textarea" rows={5} value={agentInstructions} onChange={(event) => setAgentInstructions(event.target.value)} placeholder="Define the agent's role, responsibilities, boundaries, tool-use rules, and expected output…" maxLength={30000}/></div>
                  <div className="field-block"><label htmlFor="agent-model" className="field-label">Reasoning model</label><select id="agent-model" className="field-select" value={agentModel} onChange={(event) => setAgentModel(event.target.value)}><option value="workspace-default">Workspace default</option><option value="chat-api">Groq · GPT OSS</option></select><small className="field-hint">The configured Groq model (XAI_MODEL, default openai/gpt-oss-120b) is used for agent reasoning and tool calls.</small></div>
                  <div className="agent-limits-grid">
                    <div className="field-block"><label htmlFor="agent-max-iterations" className="field-label">Reasoning turns</label><input id="agent-max-iterations" type="number" min={1} max={8} className="field-input" value={agentMaxIterations} onChange={(event) => setAgentMaxIterations(Math.max(1, Math.min(8, Number(event.target.value) || 1)))}/></div>
                    <div className="field-block"><label htmlFor="agent-max-tools" className="field-label">Tool calls per mission</label><input id="agent-max-tools" type="number" min={1} max={16} className="field-input" value={agentMaxToolCalls} onChange={(event) => setAgentMaxToolCalls(Math.max(1, Math.min(16, Number(event.target.value) || 1)))}/></div>
                  </div>
                  <div className="field-block"><span className="field-label">Allowed tools</span><div className="tool-checks">{[{ id: "search_workspace_assets", label: "Search workspace assets" }, { id: "search_workspace_conversations", label: "Search conversations" }, { id: "create_workspace_document", label: "Create documents" }, { id: "search_web", label: "Web search · Tavily key" }, { id: "generate_image", label: "Generate images · Cloudflare FLUX" }, { id: "delegate_agent", label: "Delegate to agents" }, { id: "get_delegated_results", label: "Retrieve delegated results · required for delegation" }].map((tool) => <label key={tool.id}><input type="checkbox" checked={agentTools.includes(tool.id)} disabled={tool.id === "get_delegated_results" && agentTools.includes("delegate_agent")} onChange={(event) => setAgentTools((current) => { if (event.target.checked) return [...new Set([...current, tool.id, ...(tool.id === "delegate_agent" ? ["get_delegated_results"] : [])])]; return current.filter((item) => item !== tool.id && !(tool.id === "delegate_agent" && item === "get_delegated_results")); })}/>{tool.label}</label>)}</div></div>
                  <div className="agent-permissions-note"><Icon name="shield-check" size={17}/><span>Only selected tools are granted. Write actions are workspace-scoped, bounded and recorded in the execution trace. Optional tools remain unavailable until their Vercel environment variables are configured.</span></div>
                  <div className="agent-form-actions"><button type="submit" className="button button-primary" disabled={!agentName.trim() || !agentInstructions.trim()}><Icon name={editingAgentId ? "check" : "plus"} size={16}/>{editingAgentId ? "Save new version" : "Create agent"}</button>{editingAgentId && <button type="button" className="button button-secondary" onClick={resetAgentForm}>Cancel editing</button>}</div>
                </form>
              </section>
              <div className="agent-side-stack">
                <section className="panel mission-panel">
                  <div className="eyebrow">MISSION CONTROL</div><h3>Launch a mission.</h3>
                  <p>Choose an active agent and give it an outcome, constraints and a definition of done. Execution is persisted and continues independently of this browser tab.</p>
                  <form onSubmit={runMission}>
                    <div className="field-block"><label className="field-label" htmlFor="mission-agent">Execution agent</label><select id="mission-agent" className="field-select" value={selectedAgentId} onChange={(event) => setSelectedAgentId(event.target.value)} disabled={!remoteAgents.some((agent) => agent.status === "active")}><option value="">Choose an agent</option>{remoteAgents.filter((agent) => agent.status === "active").map((agent) => <option key={agent.agent_id || agent.id} value={agent.agent_id || agent.id}>{agent.name}{agent.version_no ? ` · v${agent.version_no}` : ""}</option>)}</select></div>
                    <textarea className="field-textarea" rows={4} value={missionPrompt} onChange={(event) => setMissionPrompt(event.target.value)} placeholder="What outcome should the agent deliver? Include constraints, expected artifacts and a definition of done…"/>
                    <button className="button button-signal" type="submit" disabled={missionBusy || !missionPrompt.trim() || !selectedAgentId}>{missionBusy ? "Queueing…" : "Launch mission"}<Icon name="arrow-right" size={16}/></button>
                  </form>
                </section>
                <section className="panel orchestration-panel"><div className="panel-heading"><div><div className="eyebrow">EXECUTION MODEL</div><h3>Human-led orchestration</h3></div><Icon name="workflow"/></div><div className="orchestration-steps"><div><span>01</span><strong>Plan</strong><small>Reason and split the goal</small></div><div><span>02</span><strong>Execute</strong><small>Run permitted tools</small></div><div><span>03</span><strong>Verify</strong><small>Review outputs and evidence</small></div></div><p className="orchestration-footnote">Missions are processed through Vercel Queues. Long-running work is bounded into resumable executions; tool results and mission state are saved in Neon PostgreSQL.</p></section>
              </div>
            </div>
            <section className="panel agent-list-panel"><div className="panel-heading"><div><div className="eyebrow">YOUR AGENTS</div><h3>Agent directory</h3></div><StatusPill>{remoteAgents.length} agents</StatusPill></div>{remoteAgents.length ? <div className="agent-list">{remoteAgents.map((agent) => { const id = agent.agent_id || agent.id || ""; return <div className="agent-list-row" key={id}><div className="agent-avatar"><Icon name="bot"/></div><div className="agent-list-copy"><strong>{agent.name}</strong><small>{agent.description || agent.instructions || "No description provided."}</small><span className="agent-version-note">{agent.version_no ? `Version ${agent.version_no}` : "Latest version"} · {(agent.tools || []).length} tools</span></div><StatusPill tone={agent.status === "active" ? "green" : "amber"}>{agent.status || "draft"}</StatusPill><button className="mini-icon" onClick={() => beginEditAgent(agent)} aria-label={`Edit ${agent.name}`} title="Edit agent"><Icon name="edit" size={16}/></button><button className="mini-icon" onClick={() => void (async () => { if (!id) return; try { await apiRequest(`/api/v1/agents/${encodeURIComponent(id)}`, { method: "DELETE" }); setRemoteAgents((current) => current.filter((item) => (item.agent_id || item.id) !== id)); if (selectedAgentId === id) setSelectedAgentId(""); if (editingAgentId === id) resetAgentForm(); notify("Agent archived", "The agent was archived. Previous mission records remain available.", "success"); } catch (error) { notify("Agent not archived", error instanceof Error ? error.message : "API request failed", "error"); } })()} aria-label={`Archive ${agent.name}`} title="Archive agent"><Icon name="trash" size={16}/></button></div>; })}</div> : <EmptyState icon="bot" title="Your first agent starts here." body={connected ? "Create an agent above, then launch a mission to run its permitted tools." : "Connect Neon PostgreSQL and the Vercel application to create agents."}/>}</section>
            <section className="panel mission-history-panel"><div className="panel-heading"><div><div className="eyebrow">MISSION HISTORY</div><h3>Runs and execution trace</h3></div><div className="mission-heading-actions"><StatusPill>{missions.length} missions</StatusPill><button className="mini-icon" aria-label="Refresh mission history" onClick={() => { void apiRequest<unknown>("/api/v1/missions?limit=30").then((result) => setMissions(pickItems<MissionItem>(result))).catch((error) => notify("Missions could not refresh", error instanceof Error ? error.message : "Request failed", "error")); }}><Icon name="refresh"/></button></div></div>{missions.length ? <div className="mission-history-list">{missions.map((mission) => <button className="mission-history-row" key={mission.mission_id || mission.id || mission.run_id} onClick={() => void inspectMission(mission)}><span className="mission-status-dot"/><span className="mission-history-copy"><strong>{mission.title || mission.prompt || "Untitled mission"}</strong><small>{mission.agent_name || "Agent"} · {mission.created_at ? new Date(mission.created_at).toLocaleString() : "Created date unavailable"}</small></span><StatusPill tone={mission.status === "succeeded" ? "green" : mission.status === "failed" || mission.status === "aborted" || mission.status === "cancelled" ? "red" : mission.status === "paused" ? "indigo" : "amber"}>{mission.status || "unknown"}</StatusPill><Icon name="arrow-right" size={15}/></button>)}</div> : <EmptyState icon="activity" title="No mission runs yet." body={connected ? "Queued missions appear here with their live status, tool calls and execution trace." : "Connect Neon PostgreSQL and Vercel Queues to launch missions."}/>}</section>
            {missionDetail && <section className="panel mission-detail-panel">
              <div className="panel-heading"><div><div className="eyebrow">MISSION DETAIL · {missionDetail.run_id ? String(missionDetail.run_id).slice(0, 8) : "RUN"}</div><h3>{missionDetail.prompt || "Execution detail"}</h3><p>{missionDetail.agent_name || "Agent"} · {missionDetail.iteration || 0} reasoning turns</p></div><div className="mission-detail-head-actions"><StatusPill tone={missionDetailStatus === "succeeded" ? "green" : missionDetailStatus === "failed" || missionDetailStatus === "aborted" || missionDetailStatus === "cancelled" ? "red" : missionDetailStatus === "paused" ? "indigo" : "amber"}>{missionDetail.awaiting_delegations ? "waiting on agents" : missionDetailStatus}</StatusPill><button className="mini-icon" onClick={() => setMissionDetail(null)} aria-label="Close mission detail"><Icon name="close"/></button></div></div>
              <div className="mission-control-actions">{missionDetailStatus === "queued" || missionDetailStatus === "running" ? <button className="button button-secondary button-small" onClick={() => void controlMission("pause")}><Icon name="pause" size={14}/> Pause</button> : missionDetailStatus === "paused" && !missionDetail.awaiting_delegations ? <button className="button button-signal button-small" onClick={() => void controlMission("resume")}><Icon name="play" size={14}/> Resume</button> : missionDetail.awaiting_delegations ? <span className="mission-wait-note">Child agents are working. Parent resumes automatically.</span> : null}{["queued", "running", "paused"].includes(missionDetailStatus) && <button className="button button-danger button-small" onClick={() => void controlMission("cancel")}><Icon name="close" size={14}/> Cancel mission</button>}<button className="button button-secondary button-small" onClick={() => { if (missionDetail.mission_id) void inspectMission({ mission_id: missionDetail.mission_id }); }}><Icon name="refresh" size={14}/> Refresh trace</button></div>
              <div className="mission-detail-stats"><div><span>Steps</span><strong>{missionSteps.length}</strong></div><div><span>Tool calls</span><strong>{missionToolCalls.length}</strong></div><div><span>Reasoning turns</span><strong>{missionDetail.iteration || 0}</strong></div><div><span>Started</span><strong>{missionDetail.started_at ? new Date(missionDetail.started_at).toLocaleTimeString() : "Pending"}</strong></div></div>
              <div className="mission-trace-grid">
                <section><div className="eyebrow">EXECUTION STEPS</div>{missionSteps.length ? <div className="mission-trace-list">{missionSteps.map((step) => <div className="mission-trace-row" key={step.step_id || step.sequence_no}><span className="trace-sequence">{String(step.sequence_no || "—").padStart(2, "0")}</span><span className="mission-trace-copy"><strong>{step.label || step.kind || "Execution step"}</strong><small>{step.kind || "step"}{step.started_at ? ` · ${new Date(step.started_at).toLocaleTimeString()}` : ""}{step.error ? ` · ${step.error}` : ""}</small></span><StatusPill tone={step.status === "succeeded" ? "green" : step.status === "failed" || step.status === "aborted" ? "red" : "amber"}>{step.status || "queued"}</StatusPill></div>)}</div> : <p className="mission-trace-empty">The first execution step will appear when the queue consumer starts the mission.</p>}</section>
                <section><div className="eyebrow">TOOL EXECUTION</div>{missionToolCalls.length ? <div className="mission-trace-list">{missionToolCalls.map((call) => <details className="mission-tool-call" key={call.tool_call_id}><summary><span><strong>{call.tool_name || call.tool_code || "Tool"}</strong><small>{call.tool_code || "tool call"}</small></span><StatusPill tone={call.status === "succeeded" ? "green" : call.status === "failed" || call.status === "blocked" ? "red" : "amber"}>{call.status || "pending"}</StatusPill></summary><pre>{call.arguments ? `Arguments
${call.arguments}` : "No arguments"}{call.result ? `

Result
${call.result}` : ""}</pre></details>)}</div> : <p className="mission-trace-empty">No tool calls have been made yet.</p>}</section>
              </div>
              {missionDetail.result && <section className="mission-final-result"><div className="eyebrow">AGENT RESPONSE</div><pre>{missionDetail.result}</pre></section>}
              <section className="mission-events"><div className="eyebrow">EVENT HISTORY</div>{missionEvents.length ? <div className="mission-event-list">{missionEvents.slice(-18).reverse().map((event) => <div key={`${event.sequence_no}-${event.event_type}`}><span>{String(event.sequence_no || "").padStart(2, "0")}</span><strong>{event.event_type?.replaceAll("_", " ") || "event"}</strong><small>{event.occurred_at ? new Date(event.occurred_at).toLocaleString() : ""}</small></div>)}</div> : <p className="mission-trace-empty">Execution events will appear here.</p>}</section>
            </section>}
          </>}

          {active === "library" && <>
            <SectionHeading {...page} action={<button className="button button-primary" onClick={() => libraryUploadRef.current?.click()} disabled={libraryBusy}><Icon name="upload" size={16}/>{libraryBusy ? "Uploading…" : "Upload assets"}</button>}/>
            <input ref={libraryUploadRef} type="file" multiple hidden onChange={uploadLibraryFiles}/>
            <div className="library-toolbar"><div className="library-search"><Icon name="search" size={16}/><input value={librarySearch} onChange={(event) => setLibrarySearch(event.target.value)} placeholder="Search your assets…" aria-label="Search assets"/></div><div className="library-filters">{[{ id: "all", label: "All files" }, { id: "images", label: "Images" }, { id: "audio", label: "Audio" }, { id: "docs", label: "Documents" }].map((filter) => <button key={filter.id} className={libraryFilter === filter.id ? "active" : ""} onClick={() => setLibraryFilter(filter.id)}>{filter.label}</button>)}</div></div>
            {libraryMessage && <div className="inline-notice"><Icon name="info" size={16}/>{libraryMessage}</div>}
            <section className="panel library-panel"><div className="panel-heading"><div><div className="eyebrow">ASSET COLLECTION</div><h3>All assets <span className="count-bubble">{remoteAssets.length + libraryFiles.filter((file) => !remoteAssets.some((asset) => (asset.asset_id || asset.id) === file.id)).length}</span></h3></div><button className="mini-icon" aria-label="Refresh assets" onClick={() => void refreshAssets()}><Icon name="refresh"/></button></div>
              {(filteredLibrary.length || remoteAssets.length) ? <div className="asset-grid">{remoteAssets.filter((asset) => !libraryFiles.some((file) => file.id === (asset.asset_id || asset.id))).filter((asset) => String(asset.filename || asset.name || "").toLowerCase().includes(librarySearch.toLowerCase())).filter((asset) => libraryFilter === "all" || (libraryFilter === "images" ? String(asset.mime_type).startsWith("image/") : libraryFilter === "audio" ? String(asset.mime_type).startsWith("audio/") : String(asset.mime_type).startsWith("application/") || String(asset.mime_type).startsWith("text/"))).map((asset) => <div className="asset-card" key={asset.asset_id || asset.id}><div className="asset-preview">{asset.mime_type?.startsWith("image/") && asset.download_url ? <img src={asset.download_url} alt={asset.filename || asset.name || "Asset"}/> : asset.mime_type?.startsWith("audio/") ? <Icon name="audio" size={32}/> : asset.mime_type?.startsWith("video/") && asset.download_url ? <video src={asset.download_url} controls preload="metadata"/> : <Icon name="file" size={32}/>}<a className="asset-download visible" href={asset.download_url || "#"} target="_blank" rel="noreferrer" aria-label={`Open ${asset.filename || asset.name}`} onClick={(event) => { if (!asset.download_url) { event.preventDefault(); notify("Download unavailable", "The asset endpoint did not return a signed download URL.", "error"); } }}><Icon name="download" size={15}/></a></div><div className="asset-meta"><strong title={asset.filename || asset.name}>{asset.filename || asset.name || "Untitled asset"}</strong><small>{formatBytes(asset.byte_size || asset.size || 0)} · {asset.mime_type || "Unknown type"}</small></div></div>)}{filteredLibrary.map((file) => <div className="asset-card" key={file.id}><div className="asset-preview">{file.type.startsWith("image/") ? <img src={file.url} alt={file.name}/> : file.type.startsWith("audio/") ? <audio controls src={file.url}/> : file.type.startsWith("video/") ? <video controls src={file.url}/> : <Icon name="file" size={32}/>}<button className="asset-download visible" onClick={() => { const anchor = document.createElement("a"); anchor.href = file.url; anchor.download = file.name; anchor.click(); }} aria-label={`Download ${file.name}`}><Icon name="download" size={15}/></button></div><div className="asset-meta"><strong title={file.name}>{file.name}</strong><small>{formatBytes(file.size)} · {file.type || "Unknown type"}</small></div></div>)}</div> : <EmptyState icon="library" title="Your library is ready for its first asset." body="Upload an image, recording, document, or generated artifact. Files will be stored against your workspace and indexed in Neon PostgreSQL." action={<button className="button button-secondary" onClick={() => libraryUploadRef.current?.click()}><Icon name="upload" size={15}/> Choose files</button>}/>}
            </section><div className="library-footnote"><Icon name="lock" size={14}/> Assets are workspace-scoped. Server-side storage and signed downloads are required for persistence.</div>
          </>}

          {active === "sentinel" && <>
            <SectionHeading {...page} action={<StatusPill tone="green" dot>Human approval gate</StatusPill>}/>
            <div className="sentinel-banner"><div className="sentinel-mark"><Icon name="shield-check" size={24}/></div><div><strong>Safety is part of the execution path.</strong><p>Sentinel reviews actions against workspace policies before they reach external systems. Decisions are stored with an auditable record.</p></div></div>
            <div className="sentinel-stats"><div className="panel sentinel-stat"><span>Pending decisions</span><strong>—</strong><small>Awaiting API data</small></div><div className="panel sentinel-stat"><span>Approved actions</span><strong>—</strong><small>Awaiting API data</small></div><div className="panel sentinel-stat"><span>Policy checks</span><strong>—</strong><small>Awaiting API data</small></div><div className="panel sentinel-stat"><span>Dispatch status</span><strong>—</strong><small>Awaiting API data</small></div></div>
            <section className="panel approvals-panel"><div className="panel-heading"><div><div className="eyebrow">REVIEW QUEUE</div><h3>Requests needing your decision</h3></div><StatusPill tone={approvals.length ? "amber" : "neutral"}>{remoteLoading ? "Refreshing…" : `${approvals.length} pending`}</StatusPill></div>{approvals.length ? <div className="approval-list">{approvals.map((item) => { const id = item.action_request_id || item.id || ""; return <div className="approval-row" key={id}><div className="approval-icon"><Icon name="shield"/></div><div className="approval-copy"><strong>{item.title || item.action_type || "Action requires approval"}</strong><p>{item.description || "Review the requested operation and its associated context before deciding."}</p><small>{item.created_at ? new Date(item.created_at).toLocaleString() : "Timestamp unavailable"} · {item.status || "pending"}</small></div><div className="approval-actions"><button className="button button-secondary button-small" onClick={() => void approveAction(id, "rejected")} disabled={!id}>Reject</button><button className="button button-primary button-small" onClick={() => void approveAction(id, "approved")} disabled={!id}>Approve</button></div></div>; })}</div> : <EmptyState icon="shield" title={connected ? "No pending approvals." : "No approval records loaded."} body={connected ? "There are no pending Sentinel requests in the connected workspace." : "Action request information is currently unavailable. Sentinel will never show fabricated requests."}/>}</section>
            <div className="sentinel-policy-row"><div><Icon name="lock"/><div><strong>Default policy posture</strong><small>Require approval for external actions until workspace policy says otherwise.</small></div></div><button className="text-button" onClick={() => go("settings")}>Review settings <Icon name="arrow-right" size={14}/></button></div>
          </>}

          {active === "team" && <>
            <SectionHeading {...page} action={<StatusPill tone="indigo">Workspace administration</StatusPill>}/>
            <section className="panel team-invite-panel"><div className="panel-heading"><div><div className="eyebrow">INVITE A COLLABORATOR</div><h3>Bring the right people in.</h3></div><StatusPill>{teamMembers.length} members</StatusPill></div><p className="panel-lede">Invitations are sent by the backend and tracked against workspace membership records.</p><form className="team-invite-form" onSubmit={inviteMember}><div className="field-block"><label className="field-label" htmlFor="invite-email">Email address</label><input id="invite-email" className="field-input" type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="colleague@example.com"/></div><div className="field-block"><label className="field-label" htmlFor="invite-role">Workspace role</label><select id="invite-role" className="field-select" value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}><option value="member">Member</option><option value="admin">Administrator</option><option value="viewer">Viewer</option></select></div><button className="button button-primary" type="submit" disabled={!connected || inviteBusy || !inviteEmail.trim()}>{inviteBusy ? "Sending…" : "Send invitation"}<Icon name="arrow-right" size={15}/></button></form>{!connected && <div className="field-help">Workspace invitations are currently unavailable.</div>}</section>
            <section className="panel team-list-panel"><div className="panel-heading"><div><div className="eyebrow">WORKSPACE ACCESS</div><h3>Members and roles</h3></div><StatusPill>{teamMembers.length} loaded</StatusPill></div>{teamMembers.length ? <div className="team-table-wrap"><table className="data-table"><thead><tr><th>Member</th><th>Status</th><th>Role</th><th>Access</th></tr></thead><tbody>{teamMembers.map((member) => { const id = member.membership_id || member.id || member.user_id || member.email || "member"; return <tr key={id}><td><strong>{member.full_name || member.email || "Workspace member"}</strong><small>{member.email || "Email unavailable"}</small></td><td><StatusPill tone={member.status === "active" ? "green" : "amber"}>{member.status || "unknown"}</StatusPill></td><td><select className="table-select" aria-label={`Role for ${member.email || member.full_name || "member"}`} value={member.role || "member"} onChange={(event) => void updateMemberRole(member, event.target.value)} disabled={!connected || member.role === "owner"}><option value="owner">Owner</option><option value="admin">Administrator</option><option value="member">Member</option><option value="viewer">Viewer</option></select></td><td><button className="mini-icon danger-icon" aria-label={`Remove ${member.email || member.full_name || "member"}`} onClick={() => void removeMember(member)} disabled={!connected || member.role === "owner"}><Icon name="trash" size={15}/></button></td></tr>; })}</tbody></table></div> : <EmptyState icon="team" title="No member records loaded." body={connected ? "No workspace members are currently listed." : "Workspace member information is currently unavailable."}/>}</section>
            <section className="panel team-list-panel"><div className="panel-heading"><div><div className="eyebrow">PENDING ACCESS</div><h3>Invitations</h3></div><StatusPill>{invitations.length} pending</StatusPill></div>{invitations.length ? <div className="invitation-list">{invitations.map((item) => <div className="invitation-row" key={item.invitation_id || item.id || item.email}><div><strong>{item.email}</strong><small>{item.role || "member"} · {item.expires_at ? `Expires ${new Date(item.expires_at).toLocaleDateString()}` : item.status || "Invitation"}</small></div><StatusPill tone="amber">{item.status || "pending"}</StatusPill></div>)}</div> : <p className="empty-inline">No pending invitations were returned.</p>}</section>
          </>}

          {active === "audit" && <>
            <SectionHeading {...page} action={<button className="button button-secondary" onClick={() => exportRows("shap-audit-events.csv", filteredAuditEvents as unknown as Record<string, unknown>[])}><Icon name="download" size={15}/> Export events</button>}/>
            <div className="audit-callout"><Icon name="shield-check" size={22}/><div><strong>Traceability is part of the platform.</strong><p>Events are read from the server audit trail. The browser cannot create, modify, or erase audit history.</p></div></div>
            <section className="panel audit-panel"><div className="audit-toolbar"><div className="library-search"><Icon name="search" size={16}/><input value={auditSearch} onChange={(event) => setAuditSearch(event.target.value)} placeholder="Search events, actors, or subjects…" aria-label="Search audit events"/></div><StatusPill>{filteredAuditEvents.length} events</StatusPill></div>{filteredAuditEvents.length ? <div className="audit-list">{filteredAuditEvents.map((event) => <div className="audit-row" key={event.event_id || event.id || `${event.event_type}-${event.created_at}`}><span className="audit-icon"><Icon name="activity" size={16}/></span><div className="audit-copy"><strong>{event.summary || event.event_type || "Workspace event"}</strong><small>{event.actor_email || "System"} · {event.subject_type || "Workspace"}</small></div><StatusPill tone={event.outcome === "success" ? "green" : event.outcome === "failure" ? "red" : "neutral"}>{event.outcome || "recorded"}</StatusPill><time>{event.created_at ? new Date(event.created_at).toLocaleString() : "Time unavailable"}</time></div>)}</div> : <EmptyState icon="activity" title="No audit events to show." body={connected ? "No matching audit events were returned for this workspace." : "Configure Neon PostgreSQL in Vercel to query immutable audit events and subjects."}/>}</section>
          </>}

          {active === "models" && <>
            <SectionHeading {...page}/>
            
            <div className="models-grid"><section className="panel models-panel"><div className="panel-heading"><div><div className="eyebrow">PROVIDER CATALOG</div><h3>Providers</h3></div><StatusPill tone={configuredProviderCount ? "green" : "amber"}>{configuredProviderCount} configured</StatusPill></div>{connections.length ? connections.map((connection) => <div className="provider-row" key={connection.connection_id || connection.id || connection.provider}><div className={`provider-logo ${connection.provider?.toLowerCase().includes("cloudflare") ? "cloudflare-logo" : connection.provider?.toLowerCase().includes("google") ? "gemini-logo" : "local-logo"}`}>{connection.provider?.toLowerCase().includes("cloudflare") ? "cf" : connection.provider?.toLowerCase().includes("google") ? "✦" : <Icon name="key"/>}</div><div className="provider-info"><strong>{connection.display_name || connection.provider}</strong><small>{(connection.capabilities || []).join(" · ") || "Server-side provider"}</small></div><StatusPill tone={connection.status === "configured" ? "green" : "amber"} dot>{connection.status === "configured" ? "Available" : connection.status === "verification_required" ? "Verification pending" : "Unavailable"}</StatusPill></div>) : <p className="empty-inline">Provider information is currently unavailable.</p>}<div className="provider-row"><div className="provider-logo local-logo"><Icon name="cpu"/></div><div className="provider-info"><strong>Custom Qwen inference</strong><small>Optional authenticated endpoint · Qwen2.5-0.5B engine</small></div><StatusPill tone="amber">Separate runtime</StatusPill></div></section>
              <section className="panel capability-panel"><div className="eyebrow">CAPABILITY ROUTING</div><h3>Model capabilities</h3><p className="panel-lede">Availability reflects the latest service health checks.</p>{(() => { const groq = connections.some((connection) => String(connection.provider || "").toLowerCase() === "groq" && connection.status === "configured"); const cloudflare = connections.some((connection) => String(connection.provider || "").toLowerCase().includes("cloudflare") && connection.status === "configured"); const rows = [{ label: "Text & reasoning", sub: "Groq GPT-OSS", icon: "message" as const, ready: groq }, { label: "Vision", sub: "Groq Qwen vision routing", icon: "image" as const, ready: groq }, { label: "Image generation & editing", sub: "Cloudflare FLUX.2 Klein", icon: "spark" as const, ready: cloudflare }, { label: "Audio transcription & speech", sub: "Cloudflare Nova-3 and Aura-2", icon: "audio" as const, ready: cloudflare }]; return rows.map((item) => <div className="capability-row" key={item.label}><span><Icon name={item.icon} size={16}/></span><div><strong>{item.label}</strong><small>{item.sub}</small></div><StatusPill tone={item.ready ? "green" : "amber"}>{item.ready ? "Available" : "Unavailable"}</StatusPill></div>); })()}</section></div>
            <section className="panel model-catalog-panel"><div className="panel-heading"><div><div className="eyebrow">DATABASE MODEL CATALOG</div><h3>Available models</h3></div><StatusPill>{remoteModels.length} loaded</StatusPill></div>{remoteModels.length ? <div className="model-catalog-list">{remoteModels.map((model) => <div className="model-catalog-row" key={model.model_id || model.id || model.model_key}><span className="model-catalog-icon"><Icon name={model.modality === "image" ? "image" : model.modality === "audio" ? "audio" : model.modality === "video" ? "video" : "cpu"}/></span><div><strong>{model.display_name || model.model_key || "Unnamed model"}</strong><small>{model.provider_name || "Provider"} · {model.modality || "modality unknown"}</small></div><StatusPill tone={model.is_active === false ? "red" : "green"}>{model.is_active === false ? "Inactive" : "Active"}</StatusPill></div>)}</div> : <EmptyState icon="cpu" title="No model records returned." body={connected ? "Model catalog information is currently unavailable." : "Model catalog information is currently unavailable."}/>}</section>
            <section className="panel connection-catalog-panel"><div className="panel-heading"><div><div className="eyebrow">WORKSPACE INTEGRATIONS</div><h3>Connected providers</h3></div><StatusPill>{connections.length} saved</StatusPill></div>{connections.length ? connections.map((connection) => <div className="connection-row" key={connection.connection_id || connection.id}><span className="connection-icon"><Icon name="key"/></span><div><strong>{connection.display_name || connection.provider}</strong><small>{connection.provider}</small></div><StatusPill tone={connection.status === "active" ? "green" : "amber"}>{connection.status || "unknown"}</StatusPill></div>) : <p className="empty-inline">No provider information is currently available.</p>}</section>
          </>}

          {active === "usage" && <>
            <SectionHeading {...page} action={<button className="button button-secondary" onClick={() => exportRows("shap-usage-summary.csv", usageSummary ? [usageSummary as unknown as Record<string, unknown>] : [])}><Icon name="download" size={15}/> Export report</button>}/>
            <section className="usage-overview panel"><div className="usage-overview-copy"><div className="eyebrow">CURRENT BILLING PERIOD</div><h2>Visibility before volume.</h2><p>SHAP will report tokens, provider requests, media jobs, execution time, and cost only from recorded provider/database usage—not browser estimates.</p><StatusPill tone="amber">Awaiting usage events</StatusPill></div><div className="usage-number-grid"><div><span>Model requests</span><strong>{usageSummary ? (usageSummary.request_count ?? 0).toLocaleString() : "—"}</strong><small>{usageSummary ? "Recorded requests" : "No data connected"}</small></div><div><span>Tokens processed</span><strong>{usageSummary ? (usageSummary.total_tokens ?? 0).toLocaleString() : "—"}</strong><small>{usageSummary ? "Recorded tokens" : "No data connected"}</small></div><div><span>Media jobs</span><strong>{usageSummary ? (usageSummary.media_jobs ?? 0).toLocaleString() : "—"}</strong><small>{usageSummary ? "Recorded media jobs" : "No data connected"}</small></div><div><span>Estimated spend</span><strong>{usageSummary ? `${usageSummary.currency || "USD"} ${(usageSummary.estimated_cost_usd ?? 0).toFixed(2)}` : "—"}</strong><small>{usageSummary ? "Provider-reported estimate" : "No data connected"}</small></div></div></section>
            <div className="usage-panels"><section className="panel"><div className="panel-heading"><div><div className="eyebrow">ACTIVITY</div><h3>Request volume</h3></div><StatusPill>Not available</StatusPill></div><EmptyState icon="chart" title="No usage series yet." body="Once model_requests and model_usage are populated, this chart will show real activity over time."/></section><section className="panel"><div className="panel-heading"><div><div className="eyebrow">COST CONTROL</div><h3>Workspace budget</h3></div><Icon name="wallet"/></div><div className="budget-empty"><div className="budget-ring"><span>—</span></div><strong>No budget configured</strong><p>Set a monthly workspace budget after the billing and usage endpoints are connected.</p><button className="text-button" onClick={() => go("settings")}>Configure budget <Icon name="arrow-right" size={14}/></button></div></section></div>
          </>}

          {active === "settings" && <>
            <SectionHeading {...page}/>
            <div className="settings-layout"><nav className="settings-nav"><a className="selected" href="#workspace-settings"><Icon name="globe"/> Workspace</a><a href="#provider-settings"><Icon name="cpu"/> Provider status</a><a href="#security-settings"><Icon name="shield"/> Security</a><a href="#connection-settings"><Icon name="database"/> Connection status</a></nav><div className="settings-content">
              <section id="workspace-settings" className="panel settings-panel"><div className="eyebrow">WORKSPACE IDENTITY</div><h3>Workspace details</h3><p className="panel-lede">Workspace identity and membership are stored in the SHAP database.</p><div className="settings-form-grid"><div className="field-block"><label className="field-label" htmlFor="workspace-name">Workspace name</label><input id="workspace-name" className="field-input" value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)}/></div><div className="field-block"><label className="field-label" htmlFor="workspace-slug">Workspace slug</label><input id="workspace-slug" className="field-input" value={workspaceSlug} onChange={(event) => setWorkspaceSlug(event.target.value)}/></div></div><div className="settings-row"><div><strong>Require approval for external actions</strong><small>New integrations and agent actions should pass through Sentinel.</small></div><button type="button" className={`toggle ${requireApproval ? "on" : ""}`} aria-pressed={requireApproval} onClick={() => void toggleApproval()} disabled={!connected}><i/></button></div><button className="button button-primary button-small" onClick={() => void saveWorkspace()}>Save workspace</button></section>
              <section id="provider-settings" className="panel settings-panel"><div className="eyebrow">INTEGRATIONS</div><h3>Provider status</h3><p className="panel-lede">Current availability across workspace capabilities.</p><div className="provider-env-list">{connections.length ? connections.map((connection) => <div className="provider-env-row" key={connection.connection_id || connection.id || connection.provider}><div><strong>{connection.display_name || connection.provider}</strong><small>{(connection.capabilities || []).join(" · ") || "Workspace capability"}</small></div><StatusPill tone={connection.status === "configured" ? "green" : "amber"} dot>{connection.status === "configured" ? "Available" : connection.status === "verification_required" ? "Verification pending" : "Unavailable"}</StatusPill></div>) : <p className="empty-inline">Provider information is currently unavailable.</p>}</div></section>
              <section id="security-settings" className="panel settings-panel"><div className="eyebrow">SECURITY & ACCESS</div><h3>Workspace safeguards</h3><div className="settings-row"><div><strong>Session-based authentication</strong><small>HttpOnly secure cookies with server-side session records.</small></div><StatusPill tone="amber">Unavailable</StatusPill></div><div className="settings-row"><div><strong>Workspace-scoped asset access</strong><small>Private Vercel Blob storage served through workspace-authorized routes.</small></div><StatusPill tone="amber">Unavailable</StatusPill></div><div className="settings-row"><div><strong>Audit trail</strong><small>Record security, approval, and dispatch events.</small></div><StatusPill tone="amber">Unavailable</StatusPill></div><div className="settings-row"><div><strong>Sign out</strong><small>End this browser session and return to the sign-in screen.</small></div><button className="button button-secondary button-small" onClick={() => void signOut()} disabled={!connected}><Icon name="logout" size={14}/> Sign out</button></div></section>
              <section id="connection-settings" className="panel settings-panel"><div className="eyebrow">SERVICE CONNECTIONS</div><h3>Connection health</h3><div className="connection-row"><span className="connection-icon"><Icon name="server"/></span><div><strong>SHAP API</strong><small>{apiStatusText}</small></div><StatusPill tone={backendState === "online" ? "green" : "amber"} dot>{backendState === "online" ? "Online" : "Offline"}</StatusPill></div><div className="connection-row"><span className="connection-icon"><Icon name="database"/></span><div><strong>Neon PostgreSQL</strong><small>{serviceChecks.database === "connected" ? "Neon PostgreSQL responded to the readiness query." : serviceChecks.database === "unreachable" ? "Credentials exist, but the database could not be reached." : "Database status is currently unavailable."}</small></div><StatusPill tone={serviceChecks.database === "connected" ? "green" : "amber"} dot>{serviceChecks.database}</StatusPill></div><div className="connection-row"><span className="connection-icon"><Icon name="cloud"/></span><div><strong>Object storage</strong><small>{serviceChecks.storage === "configured" ? "A Blob read/write token is available; perform a real upload/download test before production use." : serviceChecks.storage === "verification_required" ? "Storage verification is pending." : "Storage is currently unavailable."}</small></div><StatusPill tone={serviceChecks.storage === "configured" ? "green" : "amber"}>{serviceChecks.storage === "verification_required" ? "Verify store" : serviceChecks.storage}</StatusPill></div><button className="button button-secondary button-small" onClick={() => { setBackendState("unknown"); apiRequest<{ status?: string; checks?: { database?: string; storage?: string } }>("/health").then((health) => { const ready = health.status === "ok"; setBackendState(ready ? "online" : "offline"); setApiStatusText(ready ? "Application API and Neon PostgreSQL are reachable" : `Service status · Database: ${health.checks?.database || "unknown"}`); }).catch((error: Error) => { setBackendState("offline"); setApiStatusText(error.message); }); }}>Recheck services <Icon name="refresh" size={14}/></button></section>
            </div></div>
          </>}
          <footer className="page-footer"><span>SHAP <b>•</b> A workspace for intelligent work.</span><span><i className={`pulse-dot ${backendState === "online" ? "online" : ""}`}/>{backendState === "online" ? "Neon PostgreSQL and server-side services connected" : "Vercel-first app · service status"}</span></footer>
        </div>
      </main>

      {workspacePickerOpen && <div className="command-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setWorkspacePickerOpen(false); }}><section className="workspace-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-picker-title"><div className="workspace-picker-head"><div><div className="eyebrow">YOUR WORKSPACES</div><h2 id="workspace-picker-title">Choose where to work.</h2></div><button className="mini-icon" onClick={() => setWorkspacePickerOpen(false)} aria-label="Close workspace picker"><Icon name="close"/></button></div>{workspaceBusy ? <div className="history-empty"><span className="button-spinner dark-spinner"/>Loading workspaces…</div> : workspaceChoices.length ? <div className="workspace-choice-list">{workspaceChoices.map((workspace) => <button key={workspace.workspace_id || workspace.id || workspace.slug} onClick={() => void switchWorkspace(workspace)} disabled={workspaceBusy}><span className="workspace-choice-avatar">{workspace.name.slice(0, 1).toUpperCase()}</span><span><strong>{workspace.name}</strong><small>{workspace.role || workspace.slug || "Workspace"}</small></span><Icon name="arrow-right" size={15}/></button>)}</div> : <div className="workspace-picker-empty"><Icon name="globe" size={23}/><strong>{connected ? "No other workspaces found." : "Workspace switching unavailable"}</strong><p>{connected ? "Create a workspace below or ask an administrator to invite you." : "Workspace switching is temporarily unavailable."}</p></div>}<form className="workspace-create-form" onSubmit={(event) => { event.preventDefault(); void createWorkspace(); }}><input className="field-input" value={newWorkspaceName} onChange={(event) => setNewWorkspaceName(event.target.value)} placeholder="New workspace name" aria-label="New workspace name"/><button className="button button-primary button-small" disabled={!connected || workspaceBusy || !newWorkspaceName.trim()}><Icon name="plus" size={14}/> Create</button></form></section></div>}
      {commandOpen && <div className="command-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandOpen(false); }}><div className="command-dialog"><div className="command-input-wrap"><Icon name="search" size={19}/><input ref={commandRef} autoFocus placeholder="Go to a page or feature…" value={commandQuery} onChange={(event) => setCommandQuery(event.target.value)}/><kbd>ESC</kbd></div><div className="command-results"><div className="eyebrow">NAVIGATION</div>{matchingNav.length ? matchingNav.map((item) => <button key={item.id} onClick={() => go(item.id)}><Icon name={item.icon} size={17}/><span>{item.label}</span><Icon name="arrow-right" size={14}/></button>) : <div className="command-no-results">No matching destination.</div>}</div><div className="command-foot"><span>Navigate SHAP</span><span><kbd>↑</kbd> <kbd>↓</kbd> Select <kbd>↵</kbd> Open</span></div></div></div>}
      <div className="toast-stack" aria-live="polite">{toasts.map((toast) => <div className={`toast ${toast.kind || "info"}`} key={toast.id}><span className="toast-symbol"><Icon name={toast.kind === "success" ? "check-circle" : toast.kind === "error" ? "close" : "info"}/></span><div><strong>{toast.title}</strong>{toast.detail && <p>{toast.detail}</p>}</div><button onClick={() => setToasts((current) => current.filter((item) => item.id !== toast.id))} aria-label="Dismiss notification"><Icon name="close" size={14}/></button></div>)}</div>
    </div>
  );
}
