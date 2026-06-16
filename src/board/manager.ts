import { readFile, writeFile, readdir, unlink, appendFile, mkdir } from "fs/promises";
import { join } from "path";
import { existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { parseTaskFile, serializeTaskFile } from "./parser.js";
import {
  DEFAULT_PLANNER_TOOLS,
  DEFAULT_EXECUTOR_TOOLS,
  type ParsedTask,
  type SelectableToolName,
  type TaskFrontmatter,
  type TaskPhase,
  type TaskSections,
  type TaskStatus,
} from "./parser.js";
import { wsHub } from "../ws/hub.js";
import type { LlmCallEntry } from "../agent/orchestrator.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const BOARD_DIR = join(__dirname, "..", "..", "board", "tasks");
const HISTORY_DIR = join(__dirname, "..", "..", "board", "history");

// Valid state transitions
const TRANSITIONS: Partial<Record<TaskStatus, TaskStatus[]>> = {
  backlog: ["planning"],
  planning: ["plan_review"],
  plan_review: ["approved", "planning"],
  approved: ["executing"],
  executing: ["done"],
};

function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!TRANSITIONS[from]?.includes(to)) {
    throw new Error(`Invalid transition: ${from} → ${to}`);
  }
}

class BoardManager {
  private hasPlanContent(plan: string): boolean {
    return Boolean(plan && plan !== "_No plan yet._");
  }

  private inferRetryPhase(task: ParsedTask): TaskPhase {
    return task.frontmatter.retry_phase ?? (this.hasPlanContent(task.sections.plan) ? "executing" : "planning");
  }

  private getRetryStatus(phase: TaskPhase): TaskStatus {
    return phase === "executing" ? "approved" : "backlog";
  }

  private buildExecutionLog(currentLog: string, entry: string): string {
    const timestamp = new Date().toISOString();
    return currentLog
      ? `${currentLog}\n\n### ${timestamp}\n${entry}`
      : `### ${timestamp}\n${entry}`;
  }

  private taskPath(id: string): string {
    return join(BOARD_DIR, `${id}.md`);
  }

  async listTasks(): Promise<TaskFrontmatter[]> {
    console.log(`[board] Listing tasks from ${BOARD_DIR}`);
    const files = await readdir(BOARD_DIR).catch((err) => {
      console.error(`[board] Failed to read board directory:`, err);
      return [] as string[];
    });
    const tasks: TaskFrontmatter[] = [];
    for (const file of files.filter((f) => f.endsWith(".md"))) {
      const raw = await readFile(join(BOARD_DIR, file), "utf8").catch((err) => {
        console.error(`[board] Failed to read task file ${file}:`, err);
        return "";
      });
      if (raw) tasks.push(parseTaskFile(raw).frontmatter);
    }
    console.log(`[board] Found ${tasks.length} tasks`);
    return tasks;
  }

  async getTask(id: string): Promise<ParsedTask | null> {
    const path = this.taskPath(id);
    if (!existsSync(path)) {
      console.warn(`[board] Task ${id} not found at ${path}`);
      return null;
    }
    console.log(`[board] Reading task ${id}`);
    try {
      const raw = await readFile(path, "utf8");
      return parseTaskFile(raw);
    } catch (err) {
      console.error(`[board] Failed to read task ${id}:`, err);
      throw err;
    }
  }

  async createTask(input: {
    title: string;
    description: string;
    conversationContext?: string;
    plannerTools?: SelectableToolName[];
    executorTools?: SelectableToolName[];
    enabledSkills?: string[];
    sourceSessionId?: string | null;
  }): Promise<TaskFrontmatter> {
    const id = `task-${Date.now()}`;
    console.log(`[board] Creating task ${id}: ${input.title}`);
    const now = new Date().toISOString();
    const fm: TaskFrontmatter = {
      id,
      title: input.title,
      status: "backlog",
      revision: 0,
      created_at: now,
      updated_at: now,
      priority: "medium",
      lock: { held_by: null, since: null },
      planner_tools: input.plannerTools ? [...input.plannerTools] : [...DEFAULT_PLANNER_TOOLS],
      executor_tools: input.executorTools ? [...input.executorTools] : [...DEFAULT_EXECUTOR_TOOLS],
      enabled_skills: input.enabledSkills ? [...input.enabledSkills] : [],
      errors: [],
      needs_retry: false,
      retry_phase: null,
      retry_count: 0,
      source_session_id: input.sourceSessionId ?? null,
      clarification_request: null,
    };
    const sections: TaskSections = {
      request: input.description,
      plan: "",
      userComments: "",
      conversationContext: input.conversationContext?.trim() ?? "",
      executionLog: "",
    };
    try {
      await writeFile(this.taskPath(id), serializeTaskFile(fm, sections), "utf8");
      console.log(`[board] Task ${id} created successfully`);
      wsHub.broadcast({ type: "task_updated", task: fm });
      return fm;
    } catch (err) {
      console.error(`[board] Failed to create task ${id}:`, err);
      throw err;
    }
  }

  async updateTask(id: string, fm: Partial<TaskFrontmatter>, sections?: Partial<TaskSections>): Promise<ParsedTask> {
    console.log(`[board] Updating task ${id}`);
    const current = await this.getTask(id);
    if (!current) {
      console.error(`[board] Cannot update task ${id}: not found`);
      throw new Error(`Task not found: ${id}`);
    }
    const newFm: TaskFrontmatter = {
      ...current.frontmatter,
      ...fm,
      updated_at: new Date().toISOString(),
    };
    const newSections: TaskSections = { ...current.sections, ...sections };
    const serialized = serializeTaskFile(newFm, newSections);
    try {
      await writeFile(this.taskPath(id), serialized, "utf8");
      console.log(`[board] Task ${id} updated successfully`);
      wsHub.broadcast({ type: "task_updated", task: newFm });
      return { frontmatter: newFm, sections: newSections, raw: serialized };
    } catch (err) {
      console.error(`[board] Failed to write task ${id}:`, err);
      throw err;
    }
  }

  async lockTask(id: string, heldBy: string, targetStatus: TaskStatus): Promise<void> {
    console.log(`[board] Locking task ${id} for ${heldBy}, transitioning to ${targetStatus}`);
    const task = await this.getTask(id);
    if (!task) {
      console.error(`[board] Cannot lock task ${id}: not found`);
      throw new Error(`Task not found: ${id}`);
    }
    try {
      assertTransition(task.frontmatter.status, targetStatus);
      await this.updateTask(id, {
        status: targetStatus,
        lock: { held_by: heldBy, since: new Date().toISOString() },
      });
      console.log(`[board] Task ${id} locked successfully`);
    } catch (err) {
      console.error(`[board] Failed to lock task ${id}:`, err);
      throw err;
    }
  }

  async unlockTask(id: string, newStatus: TaskStatus): Promise<void> {
    await this.updateTask(id, {
      status: newStatus,
      lock: { held_by: null, since: null },
    });
  }

  async approveTask(id: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    if (task.frontmatter.status !== "plan_review") {
      throw new Error(`Task ${id} is not in plan_review`);
    }
    await this.updateTask(id, { status: "approved", needs_retry: false, retry_phase: null });
  }

  async requestChanges(id: string, comment: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    await this.updateTask(
      id,
      { status: "backlog", lock: { held_by: null, since: null }, needs_retry: false, retry_phase: null },
      { userComments: comment }
    );
  }

  async submitPlan(id: string, planMarkdown: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    await this.updateTask(
      id,
      {
        status: "plan_review",
        revision: task.frontmatter.revision + 1,
        lock: { held_by: null, since: null },
        needs_retry: false,
        retry_phase: null,
      },
      { plan: planMarkdown, userComments: "" }
    );
  }

  async appendExecutionLog(id: string, entry: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    const newEntry = this.buildExecutionLog(task.sections.executionLog, entry);
    await this.updateTask(id, {}, { executionLog: newEntry });
  }

  async markTaskDone(id: string): Promise<void> {
    await this.updateTask(id, {
      status: "done",
      lock: { held_by: null, since: null },
      needs_retry: false,
      retry_phase: null,
    });
  }

  async markTaskRetryNeeded(id: string, phase: TaskPhase, reason: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);

    const errorEntry = {
      at: new Date().toISOString(),
      phase,
      message: reason,
    };

    await this.updateTask(
      id,
      {
        status: this.getRetryStatus(phase),
        lock: { held_by: null, since: null },
        needs_retry: true,
        retry_phase: phase,
        errors: [...task.frontmatter.errors, errorEntry],
      },
      { executionLog: this.buildExecutionLog(task.sections.executionLog, `**ERROR** (${phase}): ${reason}`) }
    );
  }

  async retryTask(id: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);

    const retryPhase = this.inferRetryPhase(task);
    await this.updateTask(id, {
      status: this.getRetryStatus(retryPhase),
      lock: { held_by: null, since: null },
      needs_retry: false,
      retry_phase: null,
      retry_count: task.frontmatter.retry_count + 1,
      errors: [],
    });
    await this.appendExecutionLog(id, `**RETRY REQUESTED** (${retryPhase})`);
  }

  async askUserClarification(id: string, question: string): Promise<void> {
    await this.updateTask(id, {
      status: "needs_clarification",
      lock: { held_by: null, since: null },
      clarification_request: question,
    });
    wsHub.broadcast({ type: "task_needs_clarification", taskId: id, question });
  }

  async answerClarification(id: string, answer: string): Promise<void> {
    const task = await this.getTask(id);
    if (!task) throw new Error(`Task not found: ${id}`);
    if (task.frontmatter.status !== "needs_clarification") {
      throw new Error(`Task ${id} is not waiting for clarification`);
    }
    const question = task.frontmatter.clarification_request ?? "(unknown question)";
    const newContext = task.sections.conversationContext
      ? `${task.sections.conversationContext}\n\n### Clarification Request\n${question}\n\n### User Answer\n${answer}`
      : `### Clarification Request\n${question}\n\n### User Answer\n${answer}`;
    await this.updateTask(
      id,
      {
        status: "backlog",
        clarification_request: null,
        needs_retry: false,
        retry_phase: null,
      },
      { conversationContext: newContext }
    );
  }

  async appendLlmHistoryEntry(taskId: string, entry: LlmCallEntry): Promise<void> {
    await mkdir(HISTORY_DIR, { recursive: true });
    const path = join(HISTORY_DIR, `${taskId}.jsonl`);
    await appendFile(path, JSON.stringify(entry) + "\n", "utf8");
  }

  async getLlmHistory(taskId: string): Promise<LlmCallEntry[]> {
    const path = join(HISTORY_DIR, `${taskId}.jsonl`);
    if (!existsSync(path)) return [];
    const raw = await readFile(path, "utf8");
    return raw
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as LlmCallEntry);
  }

  async deleteTask(id: string): Promise<void> {
    console.log(`[board] Deleting task ${id}`);
    const path = this.taskPath(id);
    if (!existsSync(path)) {
      console.error(`[board] Cannot delete task ${id}: not found`);
      throw new Error(`Task not found: ${id}`);
    }
    try {
      await unlink(path);
      console.log(`[board] Task ${id} deleted successfully`);
      wsHub.broadcast({ type: "task_deleted", id });
    } catch (err) {
      console.error(`[board] Failed to delete task ${id}:`, err);
      throw err;
    }
  }

  /** Recover tasks stuck in planning/executing due to crash */
  async recoverStaleLocks(timeoutMs = 10 * 60_000): Promise<void> {
    console.log(`[board] Checking for stale locks (timeout: ${timeoutMs}ms)`);
    const tasks = await this.listTasks();
    const now = Date.now();
    let recoveredCount = 0;
    for (const t of tasks) {
      if (
        (t.status === "planning" || t.status === "executing") &&
        t.lock.since &&
        now - new Date(t.lock.since).getTime() > timeoutMs
      ) {
        const resetStatus: TaskStatus = t.status === "planning" ? "backlog" : "approved";
        await this.updateTask(t.id, {
          status: resetStatus,
          lock: { held_by: null, since: null },
        });
        console.warn(`[board] Recovered stale lock on ${t.id} → ${resetStatus}`);
        recoveredCount++;
      }
    }
    if (recoveredCount === 0) {
      console.log(`[board] No stale locks found`);
    }
  }
}

export const boardManager = new BoardManager();
