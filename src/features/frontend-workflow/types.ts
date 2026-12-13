export type WorkflowStage = "plan" | "design" | "preview" | "implementation" | "handoff";
export type WorkflowPreviewStage = Extract<WorkflowStage, "design" | "preview">;
export type WorkflowAgentId = "layout" | "interaction" | "review" | WorkflowStage;
export type WorkflowAgentStatus = "pending" | "running" | "completed" | "failed";
export type WorkflowRunStatus =
  | "running"
  | "awaiting_approval"
  | "awaiting_change"
  | "completed"
  | "failed"
  | "interrupted";

type WorkflowUsage = {
  totalTokens: number | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  reasoningOutputTokens: number | null;
  contextWindow: number | null;
  contextTokens: number | null;
  contextFreePercent: number | null;
};

export type WorkflowAgent = {
  id: WorkflowAgentId;
  name: string;
  stage: string;
  status: WorkflowAgentStatus;
  step: string;
  output: string;
  artifact: string | null;
  canAdjust: boolean;
  attempt: number | null;
  sessionRevision: number;
  plan: { step: string; status: "pending" | "inProgress" | "completed" }[];
  planExplanation: string;
  startedAt: string | null;
  completedAt: string | null;
  activeTools: string[];
  usage: WorkflowUsage | null;
  version?: number | null;
  preview?: { version: number; url: string } | null;
};

export type WorkflowChangeAnalysis = {
  rules: { oldRule: string; newRule: string }[];
  pages: string[];
  interfaces: string[];
  recommendedStage: WorkflowStage;
  reason: string;
};

export type WorkflowLocalEdit = {
  id: string;
  baseVersion: number;
  targetId: string;
  targetLabel: string;
  maxWidth: number;
  status: "awaiting_confirmation" | "applied";
};

export type WorkflowLocalEditOptions = {
  baseVersion: number;
  targets: { id: string; label: string }[];
  maxWidth: number;
};

export type WorkflowChange = {
  id: string;
  feedback: string;
  status: "analyzing" | "awaiting_decision" | "accepted" | "failed";
  createdAt: string;
  decidedAt: string | null;
  revision: number | null;
  restartStage: WorkflowStage | null;
  restartOptions: WorkflowStage[];
  analysis: WorkflowChangeAnalysis | null;
  error: string | null;
  step?: string;
  localEditAvailable?: boolean;
  localEdit?: WorkflowLocalEdit | null;
};

export type WorkflowRun = {
  id: string;
  brief: string;
  status: WorkflowRunStatus;
  phase: "draft" | "review" | WorkflowStage;
  workflowVersion?: number;
  revision?: number;
  approvedStages?: WorkflowStage[];
  projectPath?: string | null;
  useUiUxProMax?: true;
  createdAt?: string;
  completedAt?: string | null;
  changes?: WorkflowChange[];
  agents: WorkflowAgent[];
  activity: {
    id: string;
    at: string;
    kind: "run" | "agent" | "tool" | "adjust" | "approval" | "artifact" | "error" | "change";
    agentId?: WorkflowAgentId | null;
    label: string;
    detail?: string | null;
  }[];
  gate: { id: "layout" | "design" | "preview" | "handoff"; token: string; title: string; description: string } | null;
  handoff: { output: string; artifact: string } | null;
  error: string | null;
};

export type WorkflowState = {
  connection: { status: "connecting" | "ready" | "error"; message: string };
  run: WorkflowRun | null;
};

export type WorkflowSession = {
  messages: {
    id: string;
    kind: "progress" | "final" | "instruction";
    text: string;
    at: string | null;
    attempt: number;
  }[];
  versions: {
    version: number;
    at: string | null;
    approvedAt?: string | null;
    text: string;
    artifact: string;
    preview?: { version: number; url: string } | null;
    source?: boolean;
  }[];
};

export type WorkflowHistoryEntry = {
  id: string;
  brief: string;
  status: WorkflowRunStatus;
  createdAt: string;
  completedAt: string | null;
  artifactCount: number;
};

export type WorkflowMutation =
  | { operation: "start"; brief: string; useUiUxProMax?: boolean }
  | { operation: "retryStage"; runId: string }
  | { operation: "steer"; runId: string; agentId: WorkflowAgentId; instruction: string }
  | { operation: "submitChange"; runId: string; feedback: string }
  | { operation: "decideChange"; runId: string; changeId: string; restartStage: WorkflowStage }
  | { operation: "prepareLocalEdit"; runId: string; changeId: string; targetId: string }
  | { operation: "clearLocalEdit"; runId: string; changeId: string; scopeId: string }
  | { operation: "approveLocalEdit"; runId: string; changeId: string; scopeId: string }
  | { operation: "approve"; runId: string; token: string };
export type WorkflowStateRequest = { operation: "state" } | WorkflowMutation;
export type WorkflowHistoryRequest = { operation: "history" };
export type WorkflowRunRequest = { operation: "run"; runId: string };
export type WorkflowLocalEditOptionsRequest = {
  operation: "localEditOptions";
  runId: string;
  changeId: string;
};
export type WorkflowVisualArchiveEntry = {
  runId: string;
  stage: WorkflowPreviewStage;
  version: number;
  title: string;
  note: string;
  revision: number | null;
  createdAt: string | null;
  archivedAt: string;
};
export type WorkflowVisualArchiveRequest = { operation: "visualArchive" };
export type WorkflowArchiveVisualVersionRequest = {
  operation: "archiveVisualVersion";
  runId: string;
  stage: WorkflowPreviewStage;
  version: number;
  title: string;
  note: string;
};
export type WorkflowPreviewRequest = {
  operation: "openPreview";
  runId: string;
  stage: WorkflowPreviewStage;
  version: number;
};
export type WorkflowSourceRequest = {
  operation: "openSource";
  runId: string;
  version: number;
};
export type WorkflowComparisonRequest = {
  operation: "openComparison";
  runId: string;
  stage: WorkflowPreviewStage;
  beforeVersion: number;
  afterVersion: number;
};
export type WorkflowReviewPackageRequest = {
  operation: "exportReviewPackage";
  runId: string;
} & (
  | { stage?: never; version?: never }
  | { stage: WorkflowPreviewStage; version: number }
);
export type WorkflowArtifactRequest =
  | WorkflowPreviewRequest
  | WorkflowSourceRequest
  | WorkflowComparisonRequest
  | WorkflowReviewPackageRequest;
export type WorkflowSessionRequest = {
  operation: "session";
  runId: string;
  agentId: WorkflowAgentId;
};
