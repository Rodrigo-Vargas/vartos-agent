export type SelectableToolName =
  | "read_file"
  | "write_file"
  | "edit_file"
  | "list_directory"
  | "glob"
  | "grep"
  | "run_command";

export interface TaskError {
  at: string;
  phase: "planning" | "executing";
  message: string;
}

export interface TaskFrontmatter {
  id: string;
  title: string;
  status:
    | "backlog"
    | "planning"
    | "plan_review"
    | "approved"
    | "executing"
    | "needs_clarification"
    | "done";
  revision: number;
  created_at: string;
  updated_at: string;
  priority: "low" | "medium" | "high";
  lock: { held_by: string | null; since: string | null };
  planner_tools: SelectableToolName[];
  executor_tools: SelectableToolName[];
  enabled_skills: string[];
  errors: TaskError[];
  needs_retry: boolean;
  retry_phase: "planning" | "executing" | null;
  retry_count: number;
  source_session_id: string | null;
  clarification_request: string | null;
}

export interface TaskDetail extends TaskFrontmatter {
  sections: {
    request: string;
    plan: string;
    userComments: string;
    conversationContext: string;
    executionLog: string;
  };
}

export interface LlmCallEntry {
  timestamp: string;
  stage: string;
  step: number;
  messages: Array<{ role: string; content: string; tool_calls?: unknown[]; tool_call_id?: string; name?: string }>;
  response: {
    reasoning: string;
    text: string;
    tool_calls: Array<{ id: string; name: string; arguments: unknown }>;
  };
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  } | null;
}

export interface Skill {
  slug: string;
  name: string;
  description: string;
  content?: string;
}

export interface SelectableToolOption {
  name: SelectableToolName;
  label: string;
  description: string;
}

export const SELECTABLE_TOOL_OPTIONS: SelectableToolOption[] = [
  { name: "read_file", label: "Read files", description: "Inspect files before planning or editing." },
  { name: "write_file", label: "Write files", description: "Create or overwrite files." },
  { name: "edit_file", label: "Edit files", description: "Make targeted replacements in existing files." },
  { name: "list_directory", label: "List directories", description: "Browse folders in the workspace." },
  { name: "glob", label: "Glob search", description: "Find files by path pattern." },
  { name: "grep", label: "Text search", description: "Search file contents by regex." },
  { name: "run_command", label: "Run commands", description: "Execute allowlisted shell commands." },
];

export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
}

export interface AgentEvent {
  type: string;
  [key: string]: unknown;
}

export interface AgentPhaseConfig {
  defaultTools: SelectableToolName[];
}

export interface AgentToolsConfig {
  planner: AgentPhaseConfig;
  executor: AgentPhaseConfig;
}

export interface Settings {
  llamaBaseUrl: string;
  model: string;
  provider: "openai_tools" | "grammar_constrained";
  toolCallFormat: "native" | "fenced-json" | "tag-based";
  reasoningFormat: "field" | "think-tag" | "none";
  tagConfig: TagConfig | null;
  contextSize: number;
  temperature: number;
  schedulerIntervalMs: number;
  runCommandEnabled: boolean;
  runCommandAllowlist: string[];
  runCommandTimeoutMs: number;
  agentTools: AgentToolsConfig;
}

export interface TagConfig {
  callStart: string;
  callEnd: string;
  perCallStart?: string;
  perCallEnd?: string;
  nameField: string;
  argsField: string;
  multiplePerMessage: boolean;
  argsAreFencedJson: boolean;
}
