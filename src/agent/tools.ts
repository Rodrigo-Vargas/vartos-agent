import { readFile, writeFile, readdir } from "fs/promises";
import { join, resolve, relative } from "path";
import { existsSync } from "fs";
import { exec } from "child_process";
import { promisify } from "util";
import type { ToolDef, ToolCall } from "../llm/client.js";
import type { Settings } from "../api/settings.js";
import {
  DEFAULT_PLANNER_TOOLS,
  DEFAULT_EXECUTOR_TOOLS,
  SELECTABLE_TOOL_NAMES,
  type TaskPhase,
  type SelectableToolName,
} from "../board/parser.js";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const WORKSPACE_ROOT = resolve(join(__dirname, "..", ".."));

const execAsync = promisify(exec);

export interface ToolContext {
  settings?: Settings;
  taskId?: string;
  phase?: TaskPhase | "chat";
  onSubmitPlan?: (markdown: string) => Promise<void>;
  onAppendLog?: (entry: string) => Promise<void>;
  onTaskDone?: () => Promise<void>;
  onTaskFailed?: (reason: string) => Promise<void>;
  onAskUser?: (question: string) => Promise<void>;
  stopRequested?: { value: boolean };
  onCreateTask?: (input: {
    title: string;
    description: string;
    conversationContext?: string;
    plannerTools?: SelectableToolName[];
    executorTools?: SelectableToolName[];
  }) => Promise<{ id: string }>;
}

// Path traversal guard — ensure path stays within workspace root
function safePath(inputPath: string): string {
  const resolved = resolve(join(WORKSPACE_ROOT, inputPath));
  if (!resolved.startsWith(WORKSPACE_ROOT)) {
    console.error(`[tools] Path traversal attempt denied: ${inputPath}`);
    throw new Error(`Path traversal denied: ${inputPath}`);
  }
  return resolved;
}

function trimPlannerSkillSection(content: string): string {
  const lines = content.split("\n");
  const output: string[] = [];
  let currentRoot: "workflow" | "api" | null = null;
  let skipNestedAtLevel: number | null = null;

  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line.trim());
    if (headingMatch) {
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim().toLowerCase();

      if (skipNestedAtLevel !== null && level <= skipNestedAtLevel) {
        skipNestedAtLevel = null;
      }

      if (level <= 2) {
        currentRoot = title === "workflow"
          ? "workflow"
          : /^api\b/.test(title) || /\bparams?\b/.test(title)
            ? "api"
            : null;
        skipNestedAtLevel = null;
      }

      if (currentRoot && /example|examples|table|clothing|wear|warnings?|how to interpret|error handling/.test(title)) {
        skipNestedAtLevel = level;
        continue;
      }

      if (currentRoot && skipNestedAtLevel === null) {
        output.push(line);
      }

      continue;
    }

    if (currentRoot && skipNestedAtLevel === null) {
      output.push(line);
    }
  }

  return output
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function trimSkillForPlanner(raw: string): string {
  if (!raw.startsWith("---\n")) {
    return trimPlannerSkillSection(raw);
  }

  const frontmatterEnd = raw.indexOf("\n---\n", 4);
  if (frontmatterEnd === -1) {
    return trimPlannerSkillSection(raw);
  }

  const frontmatter = raw.slice(0, frontmatterEnd + 5).trimEnd();
  const body = raw.slice(frontmatterEnd + 5);
  const trimmedBody = trimPlannerSkillSection(body);
  return trimmedBody ? `${frontmatter}\n\n${trimmedBody}\n` : `${frontmatter}\n`;
}

// ── Tool implementations ─────────────────────────────────────────────────────

async function readFileTool(args: { path: string }, ctx: ToolContext): Promise<string> {
  const p = safePath(args.path);
  console.log(`[tools] Reading file: ${args.path}`);
  try {
    const content = await readFile(p, "utf8");
    if (ctx.phase === "planning" && /^skills\/[^/]+\.md$/.test(args.path)) {
      return trimSkillForPlanner(content);
    }
    return content;
  } catch (err) {
    console.error(`[tools] Failed to read file ${args.path}:`, err);
    throw err;
  }
}

async function writeFileTool(args: { path: string; content: string }): Promise<{ ok: boolean }> {
  const p = safePath(args.path);
  console.log(`[tools] Writing file: ${args.path} (${args.content.length} bytes)`);
  try {
    await writeFile(p, args.content, "utf8");
    console.log(`[tools] File written successfully: ${args.path}`);
    return { ok: true };
  } catch (err) {
    console.error(`[tools] Failed to write file ${args.path}:`, err);
    throw err;
  }
}

async function editFileTool(args: {
  path: string;
  old_string: string;
  new_string: string;
}): Promise<{ ok: boolean }> {
  const p = safePath(args.path);
  console.log(`[tools] Editing file: ${args.path}`);
  try {
    const content = await readFile(p, "utf8");
    if (!content.includes(args.old_string)) {
      console.error(`[tools] Edit failed: old_string not found in ${args.path}`);
      throw new Error("old_string not found in file");
    }
    await writeFile(p, content.replace(args.old_string, args.new_string), "utf8");
    console.log(`[tools] File edited successfully: ${args.path}`);
    return { ok: true };
  } catch (err) {
    console.error(`[tools] Failed to edit file ${args.path}:`, err);
    throw err;
  }
}

async function listDirectoryTool(args: { path: string }): Promise<string[]> {
  const entries = await readdir(safePath(args.path), { withFileTypes: true });
  return entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
}

async function globTool(args: { pattern: string }): Promise<string[]> {
  // Simple recursive search using readdir
  const results: string[] = [];
  const patternParts = args.pattern.split("/");
  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = relative(WORKSPACE_ROOT, full);
      if (entry.isDirectory() && depth < 8) await walk(full, depth + 1);
      else if (entry.isFile() && matchGlob(rel, args.pattern)) results.push(rel);
    }
  };
  await walk(WORKSPACE_ROOT, 0);
  return results;
}

function matchGlob(path: string, pattern: string): boolean {
  // Basic glob: ** matches anything, * matches within segment
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, "[^/]*");
  return new RegExp(`^${escaped}$`).test(path);
}

async function grepTool(args: { pattern: string; path?: string }): Promise<Array<{ file: string; line: number; text: string }>> {
  const results: Array<{ file: string; line: number; text: string }> = [];
  const startDir = args.path ? safePath(args.path) : WORKSPACE_ROOT;
  const regex = new RegExp(args.pattern);

  const walk = async (dir: string, depth: number) => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory() && depth < 8) {
        await walk(full, depth + 1);
      } else if (entry.isFile()) {
        const content = await readFile(full, "utf8").catch(() => "");
        content.split("\n").forEach((line, idx) => {
          if (regex.test(line)) {
            results.push({ file: relative(WORKSPACE_ROOT, full), line: idx + 1, text: line.trim() });
          }
        });
      }
    }
  };
  await walk(startDir, 0);
  return results.slice(0, 100);
}

async function runCommandTool(
  args: { command: string },
  ctx: ToolContext
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const settings = ctx.settings;
  if (!settings?.runCommandEnabled) {
    console.warn(`[tools] run_command called but is disabled`);
    throw new Error("run_command is disabled. Enable it in settings.");
  }
  const allowed = settings.runCommandAllowlist.some((prefix) =>
    args.command.startsWith(prefix)
  );
  if (!allowed) {
    console.error(`[tools] Command not in allowlist: ${args.command}`);
    throw new Error(`Command not in allowlist: ${args.command}`);
  }
  console.log(`[tools] Executing command: ${args.command}`);
  const timeout = settings.runCommandTimeoutMs ?? 30_000;
  try {
    const { stdout, stderr } = await execAsync(args.command, {
      cwd: WORKSPACE_ROOT,
      timeout,
    });
    console.log(`[tools] Command completed successfully: ${args.command}`);
    return { stdout, stderr, exitCode: 0 };
  } catch (err: unknown) {
    console.error(`[tools] Command failed: ${args.command}`, err);
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return {
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? String(err),
      exitCode: e.code ?? 1,
    };
  }
}

// ── Tool definitions ─────────────────────────────────────────────────────────

export const fileTools: ToolDef[] = [
  {
    name: "read_file",
    description: "Read a file from the workspace",
    parameters: {
      type: "object",
      properties: { path: { type: "string", description: "Relative path from workspace root" } },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description: "Write content to a file (creates or overwrites)",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        content: { type: "string" },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "edit_file",
    description: "Replace exact text in a file (str_replace style)",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
      },
      required: ["path", "old_string", "new_string"],
    },
  },
  {
    name: "list_directory",
    description: "List contents of a directory",
    parameters: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
    },
  },
  {
    name: "glob",
    description: "Find files matching a glob pattern",
    parameters: {
      type: "object",
      properties: { pattern: { type: "string", description: "Glob pattern e.g. src/**/*.ts" } },
      required: ["pattern"],
    },
  },
  {
    name: "grep",
    description: "Search file contents with a regex pattern",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string" },
        path: { type: "string", description: "Optional starting directory" },
      },
      required: ["pattern"],
    },
  },
  {
    name: "run_command",
    description: "Run a shell command (must be enabled and allowlisted in settings)",
    parameters: {
      type: "object",
      properties: { command: { type: "string" } },
      required: ["command"],
    },
  },
];

export const boardTools: ToolDef[] = [
  {
    name: "submit_plan",
    description: "Submit the completed plan markdown for the current task (planner phase)",
    parameters: {
      type: "object",
      properties: { markdown: { type: "string", description: "The full plan as markdown" } },
      required: ["markdown"],
    },
  },
  {
    name: "append_execution_log",
    description: "Append an entry to the task execution log",
    parameters: {
      type: "object",
      properties: { entry: { type: "string" } },
      required: ["entry"],
    },
  },
  {
    name: "mark_task_done",
    description: "Mark the current task as done (executor phase)",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "mark_task_failed",
    description: "Mark the current task as failed",
    parameters: {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    },
  },
];

export const askUserTool: ToolDef = {
  name: "ask_user",
  description: "Ask the user for clarification or additional information needed to proceed. Use this when the task requirements are unclear, required information is missing, or you need the user to make a decision. The task will be paused until the user responds.",
  parameters: {
    type: "object",
    properties: {
      question: {
        type: "string",
        description: "The question to ask the user. Be specific and explain what information you need and why.",
      },
    },
    required: ["question"],
  },
};

export const createTaskTool: ToolDef = {
  name: "create_task",
  description: "Create a new kanban task and hand it off to the board",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      description: { type: "string" },
      conversation_context: { type: "string" },
      planner_tools: {
        type: "array",
        description: "Tools available to the planning agent for this task",
        items: { type: "string", enum: [...SELECTABLE_TOOL_NAMES] },
      },
      executor_tools: {
        type: "array",
        description: "Tools available to the executor agent for this task",
        items: { type: "string", enum: [...SELECTABLE_TOOL_NAMES] },
      },
    },
    required: ["title", "description"],
  },
};

export const chatTools: ToolDef[] = [...fileTools, createTaskTool];

function filterSelectedFileTools(enabledTools: SelectableToolName[]): ToolDef[] {
  const enabled = new Set<string>(enabledTools);
  return fileTools.filter((tool) => enabled.has(tool.name));
}

export function getPlannerTools(plannerTools: SelectableToolName[] = DEFAULT_PLANNER_TOOLS): ToolDef[] {
  return [
    ...filterSelectedFileTools(plannerTools),
    ...boardTools.filter((tool) => tool.name === "submit_plan"),
    askUserTool,
  ];
}

export function getExecutorTools(executorTools: SelectableToolName[] = DEFAULT_EXECUTOR_TOOLS): ToolDef[] {
  return [
    ...filterSelectedFileTools(executorTools),
    ...boardTools.filter((tool) => tool.name !== "submit_plan"),
    askUserTool,
  ];
}

export const plannerTools: ToolDef[] = getPlannerTools();
export const executorTools: ToolDef[] = getExecutorTools();

// ── Tool dispatcher ──────────────────────────────────────────────────────────

export async function executeTool(call: ToolCall, ctx: ToolContext): Promise<unknown> {
  const args = call.arguments as Record<string, unknown>;
  switch (call.name) {
    case "read_file":
      return readFileTool(args as { path: string }, ctx);
    case "write_file":
      return writeFileTool(args as { path: string; content: string });
    case "edit_file":
      return editFileTool(args as { path: string; old_string: string; new_string: string });
    case "list_directory":
      return listDirectoryTool(args as { path: string });
    case "glob":
      return globTool(args as { pattern: string });
    case "grep":
      return grepTool(args as { pattern: string; path?: string });
    case "run_command":
      return runCommandTool(args as { command: string }, ctx);
    case "submit_plan":
      if (ctx.onSubmitPlan) await ctx.onSubmitPlan(args.markdown as string);
      if (ctx.stopRequested) ctx.stopRequested.value = true;
      return { ok: true };
    case "append_execution_log":
      if (ctx.onAppendLog) await ctx.onAppendLog(args.entry as string);
      return { ok: true };
    case "mark_task_done":
      if (ctx.onTaskDone) await ctx.onTaskDone();
      if (ctx.stopRequested) ctx.stopRequested.value = true;
      return { ok: true };
    case "mark_task_failed":
      if (ctx.onTaskFailed) await ctx.onTaskFailed(args.reason as string);
      if (ctx.stopRequested) ctx.stopRequested.value = true;
      return { ok: true };
    case "create_task":
      if (ctx.onCreateTask) {
        return ctx.onCreateTask({
          title: args.title as string,
          description: args.description as string,
          conversationContext: args.conversation_context as string | undefined,
          plannerTools: Array.isArray(args.planner_tools) ? (args.planner_tools as SelectableToolName[]) : undefined,
          executorTools: Array.isArray(args.executor_tools) ? (args.executor_tools as SelectableToolName[]) : undefined,
        });
      }
      return { error: "create_task not available in this context" };
    case "ask_user": {
      const question = args.question as string;
      console.log(`[tools] ask_user: ${question}`);
      if (ctx.onAskUser) await ctx.onAskUser(question);
      if (ctx.stopRequested) ctx.stopRequested.value = true;
      return { ok: true, message: "Question submitted to user. The task is now paused awaiting their response. Do not take any further actions." };
    }
    default:
      return { error: `Unknown tool: ${call.name}` };
  }
}
