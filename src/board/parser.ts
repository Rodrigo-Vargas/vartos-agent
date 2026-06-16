import matter from "gray-matter";

export const SELECTABLE_TOOL_NAMES = [
  "read_file",
  "write_file",
  "edit_file",
  "list_directory",
  "glob",
  "grep",
  "run_command",
] as const;

export type SelectableToolName = (typeof SELECTABLE_TOOL_NAMES)[number];
export type TaskPhase = "planning" | "executing";
export type TaskStatus =
  | "backlog"
  | "planning"
  | "plan_review"
  | "approved"
  | "executing"
  | "needs_clarification"
  | "done";

export interface TaskError {
  at: string;
  phase: TaskPhase;
  message: string;
}

export const DEFAULT_ENABLED_TOOLS: SelectableToolName[] = [...SELECTABLE_TOOL_NAMES];
export const DEFAULT_PLANNER_TOOLS: SelectableToolName[] = ["read_file", "list_directory", "glob", "grep"];
export const DEFAULT_EXECUTOR_TOOLS: SelectableToolName[] = ["read_file", "write_file", "edit_file", "list_directory", "glob", "grep"];

export interface TaskFrontmatter {
  id: string;
  title: string;
  status: TaskStatus;
  revision: number;
  created_at: string;
  updated_at: string;
  priority: "low" | "medium" | "high";
  lock: {
    held_by: string | null;
    since: string | null;
  };
  planner_tools: SelectableToolName[];
  executor_tools: SelectableToolName[];
  enabled_skills: string[];
  errors: TaskError[];
  needs_retry: boolean;
  retry_phase: TaskPhase | null;
  retry_count: number;
  source_session_id: string | null;
  clarification_request: string | null;
}

export interface TaskSections {
  request: string;
  plan: string;
  userComments: string;
  conversationContext: string;
  executionLog: string;
}

export interface ParsedTask {
  frontmatter: TaskFrontmatter;
  sections: TaskSections;
  raw: string;
}

const SECTION_RE = {
  request: /## Request\n([\s\S]*?)(?=\n## |\n<user_comments>|$)/,
  plan: /## Plan\n([\s\S]*?)(?=\n## |\n<user_comments>|$)/,
  userComments: /<user_comments>\n?([\s\S]*?)<\/user_comments>/,
  conversationContext: /## Conversation Context\n([\s\S]*?)(?=\n## |$)/,
  executionLog: /## Execution Log\n([\s\S]*?)(?=\n## |$)/,
};

interface RawTaskFrontmatter {
  id?: unknown;
  title?: unknown;
  status?: TaskStatus | "failed" | unknown;
  revision?: unknown;
  created_at?: unknown;
  updated_at?: unknown;
  priority?: "low" | "medium" | "high" | unknown;
  lock?: {
    held_by?: unknown;
    since?: unknown;
  };
  planner_tools?: unknown;
  executor_tools?: unknown;
  /** @deprecated — kept for reading legacy task files */
  enabled_tools?: unknown;
  enabled_skills?: unknown;
  errors?: unknown;
  needs_retry?: unknown;
  retry_phase?: unknown;
  retry_count?: unknown;
  source_session_id?: unknown;
  clarification_request?: unknown;
}

const SELECTABLE_TOOL_NAME_SET = new Set<string>(SELECTABLE_TOOL_NAMES);

function normalizeEnabledTools(value: unknown): SelectableToolName[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_ENABLED_TOOLS];
  }

  return value.filter(
    (tool): tool is SelectableToolName =>
      typeof tool === "string" && SELECTABLE_TOOL_NAME_SET.has(tool)
  );
}

function normalizeErrors(value: unknown): TaskError[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object") {
      return [];
    }

    const at = "at" in entry && typeof entry.at === "string" ? entry.at : null;
    const phase =
      "phase" in entry && (entry.phase === "planning" || entry.phase === "executing")
        ? entry.phase
        : null;
    const message =
      "message" in entry && typeof entry.message === "string" ? entry.message : null;

    if (!at || !phase || !message) {
      return [];
    }

    return [{ at, phase, message }];
  });
}

function hasPlanContent(plan: string): boolean {
  return Boolean(plan && plan !== "_No plan yet._");
}

function inferLegacyRetryPhase(sections: TaskSections): TaskPhase {
  return hasPlanContent(sections.plan) ? "executing" : "planning";
}

function extractLegacyFailureReason(executionLog: string): string | null {
  const matches = [...executionLog.matchAll(/\*\*FAILED\*\*:\s*(.+)$/gm)];
  return matches.at(-1)?.[1]?.trim() ?? null;
}

function normalizeFrontmatter(rawFrontmatter: RawTaskFrontmatter, sections: TaskSections): TaskFrontmatter {
  const legacyFailed = rawFrontmatter.status === "failed";
  const retryPhase =
    rawFrontmatter.retry_phase === "planning" || rawFrontmatter.retry_phase === "executing"
      ? rawFrontmatter.retry_phase
      : legacyFailed
        ? inferLegacyRetryPhase(sections)
        : null;
  const errors = normalizeErrors(rawFrontmatter.errors);

  if (legacyFailed && errors.length === 0) {
    const reason = extractLegacyFailureReason(sections.executionLog);
    if (reason) {
      errors.push({
        at:
          typeof rawFrontmatter.updated_at === "string"
            ? rawFrontmatter.updated_at
            : new Date().toISOString(),
        phase: retryPhase ?? "planning",
        message: reason,
      });
    }
  }

  const status: TaskStatus =
    rawFrontmatter.status === "planning" ||
    rawFrontmatter.status === "plan_review" ||
    rawFrontmatter.status === "approved" ||
    rawFrontmatter.status === "executing" ||
    rawFrontmatter.status === "needs_clarification" ||
    rawFrontmatter.status === "done"
      ? rawFrontmatter.status
      : legacyFailed
        ? retryPhase === "executing"
          ? "approved"
          : "backlog"
        : "backlog";

  return {
    id: typeof rawFrontmatter.id === "string" ? rawFrontmatter.id : `task-${Date.now()}`,
    title: typeof rawFrontmatter.title === "string" ? rawFrontmatter.title : "Untitled Task",
    status,
    revision: typeof rawFrontmatter.revision === "number" ? rawFrontmatter.revision : 0,
    created_at:
      typeof rawFrontmatter.created_at === "string"
        ? rawFrontmatter.created_at
        : new Date().toISOString(),
    updated_at:
      typeof rawFrontmatter.updated_at === "string"
        ? rawFrontmatter.updated_at
        : new Date().toISOString(),
    priority:
      rawFrontmatter.priority === "low" ||
      rawFrontmatter.priority === "medium" ||
      rawFrontmatter.priority === "high"
        ? rawFrontmatter.priority
        : "medium",
    lock: {
      held_by:
        rawFrontmatter.lock && typeof rawFrontmatter.lock.held_by === "string"
          ? rawFrontmatter.lock.held_by
          : null,
      since:
        rawFrontmatter.lock && typeof rawFrontmatter.lock.since === "string"
          ? rawFrontmatter.lock.since
          : null,
    },
    planner_tools: rawFrontmatter.planner_tools !== undefined
      ? normalizeEnabledTools(rawFrontmatter.planner_tools)
      : rawFrontmatter.enabled_tools !== undefined
        ? normalizeEnabledTools(rawFrontmatter.enabled_tools).filter((t) =>
            (["read_file", "list_directory", "glob", "grep"] as string[]).includes(t)
          )
        : [...DEFAULT_PLANNER_TOOLS],
    executor_tools: rawFrontmatter.executor_tools !== undefined
      ? normalizeEnabledTools(rawFrontmatter.executor_tools)
      : rawFrontmatter.enabled_tools !== undefined
        ? normalizeEnabledTools(rawFrontmatter.enabled_tools)
        : [...DEFAULT_EXECUTOR_TOOLS],
    enabled_skills: Array.isArray(rawFrontmatter.enabled_skills)
      ? (rawFrontmatter.enabled_skills as unknown[]).filter((s): s is string => typeof s === "string")
      : [],
    errors,
    needs_retry:
      typeof rawFrontmatter.needs_retry === "boolean"
        ? rawFrontmatter.needs_retry
        : legacyFailed,
    retry_phase: retryPhase,
    retry_count: typeof rawFrontmatter.retry_count === "number" ? rawFrontmatter.retry_count : 0,
    source_session_id:
      typeof rawFrontmatter.source_session_id === "string"
        ? rawFrontmatter.source_session_id
        : null,
    clarification_request:
      typeof rawFrontmatter.clarification_request === "string"
        ? rawFrontmatter.clarification_request
        : null,
  };
}

export function parseTaskFile(raw: string): ParsedTask {
  const parsed = matter(raw);
  const body = parsed.content;
  const sections: TaskSections = {
    request: SECTION_RE.request.exec(body)?.[1]?.trim() ?? "",
    plan: SECTION_RE.plan.exec(body)?.[1]?.trim() ?? "",
    userComments: SECTION_RE.userComments.exec(body)?.[1]?.trim() ?? "",
    conversationContext: SECTION_RE.conversationContext.exec(body)?.[1]?.trim() ?? "",
    executionLog: SECTION_RE.executionLog.exec(body)?.[1]?.trim() ?? "",
  };
  const fm = normalizeFrontmatter(parsed.data as RawTaskFrontmatter, sections);

  return {
    frontmatter: fm,
    sections,
    raw,
  };
}

export function serializeTaskFile(fm: TaskFrontmatter, sections: TaskSections): string {
  const frontmatter = matter.stringify("", fm).trimEnd();

  const body = [
    "\n## Request\n",
    sections.request,
    "\n\n## Plan\n",
    sections.plan || "_No plan yet._",
    sections.userComments ? `\n\n<user_comments>\n${sections.userComments}\n</user_comments>` : "",
    sections.conversationContext
      ? `\n\n## Conversation Context\n${sections.conversationContext}`
      : "",
    "\n\n## Execution Log\n",
    sections.executionLog || "_No entries yet._",
  ].join("");

  return frontmatter + body + "\n";
}
