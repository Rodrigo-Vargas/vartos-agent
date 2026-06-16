import { readFile } from "fs/promises";
import { join } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { boardManager } from "../board/manager.js";
import { runAgent, AgentMaxStepsError } from "../agent/orchestrator.js";
import { getExecutorTools, getPlannerTools } from "../agent/tools.js";
import type { ToolContext } from "../agent/tools.js";
import { loadSettings } from "../api/settings.js";
import { wsHub } from "../ws/hub.js";
import { listSkillMeta } from "../api/skills.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROMPTS_DIR = join(__dirname, "..", "..", "config", "agents");

const SCHEDULER_ID = "scheduler";

class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private stopped = false;

  start(): void {
    console.log(`[scheduler] Starting scheduler`);
    this.tick();
  }

  stop(): void {
    console.log(`[scheduler] Stopping scheduler`);
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async tick(): Promise<void> {
    if (this.stopped) return;

    const settings = await loadSettings();

    if (!this.running) {
      try {
        // Recover stale locks on every tick
        await boardManager.recoverStaleLocks();

        const tasks = await boardManager.listTasks();
        const actionable = tasks.find(
          (t) => (t.status === "backlog" || t.status === "approved") && !t.needs_retry
        );

        if (actionable) {
          console.log(`[scheduler] Found actionable task: ${actionable.id} (${actionable.status})`);
          this.running = true;
          wsHub.broadcast({ type: "scheduler_status", busy: true, taskId: actionable.id });
          await this.runPhase(actionable.id, actionable.status === "backlog" ? "planning" : "executing");
          wsHub.broadcast({ type: "scheduler_status", busy: false });
          this.running = false;
          console.log(`[scheduler] Completed processing task ${actionable.id}`);
        }
      } catch (err) {
        console.error("[scheduler] Error during tick:", err);
        this.running = false;
        wsHub.broadcast({ type: "scheduler_status", busy: false, error: String(err) });
      }
    }

    if (!this.stopped) {
      this.timer = setTimeout(() => this.tick(), settings.schedulerIntervalMs);
    }
  }

  private async runPhase(taskId: string, phase: "planning" | "executing"): Promise<void> {
    console.log(`[scheduler] Running ${phase} phase for task ${taskId}`);
    const targetStatus = phase === "planning" ? "planning" : "executing";
    await boardManager.lockTask(taskId, SCHEDULER_ID, targetStatus);

    const task = await boardManager.getTask(taskId);
    if (!task) {
      console.error(`[scheduler] Task ${taskId} not found after locking`);
      throw new Error(`Task ${taskId} not found after locking`);
    }

    const settings = await loadSettings();

    let systemPrompt = phase === "planning"
      ? "You are a planning agent. Use only the provided tool names, never invent tool names, and respond with exactly one action: a single tool call, ask_user, or submit_plan, with no surrounding prose."
      : "You are an executor agent. Follow the plan and use tools to complete the task. Call mark_task_done when finished.";

    try {
      const promptFile = join(PROMPTS_DIR, `${phase === "planning" ? "planner" : "executor"}.md`);
      systemPrompt = await readFile(promptFile, "utf8");
    } catch { /* use default */ }

    // Inject skills into the system prompt if the task has enabled skills
    if (task.frontmatter.enabled_skills.length > 0) {
      const allSkills = await listSkillMeta();
      const enabledSlugs = new Set(task.frontmatter.enabled_skills);
      const taskSkills = allSkills.filter((s) => enabledSlugs.has(s.slug));
      if (taskSkills.length > 0) {
        const skillsList = taskSkills
          .map((s) => `- **${s.name}** (file: \`skills/${s.slug}.md\`): ${s.description}`)
          .join("\n");
        systemPrompt += `\n\n## Available Skills\n\nThe following skills are available for this task. Use the \`read_file\` tool with the given path to load the full content of a skill when you need it.\n\n${skillsList}`;
      }
    }

    const conversationContext = task.sections.conversationContext
      ? `\n\n## Conversation Context\n${task.sections.conversationContext}`
      : "";
    const priorErrors = task.frontmatter.errors.length > 0
      ? `\n\n## Previous Errors\n${task.frontmatter.errors
          .map((entry) => `- [${entry.phase}] ${entry.at}: ${entry.message}`)
          .join("\n")}`
      : "";
    const userContent = phase === "planning"
      ? `## Request\n${task.sections.request}${conversationContext}${task.sections.userComments ? `\n\n## Previous Plan\n${task.sections.plan}\n\n## User Feedback\n${task.sections.userComments}` : ""}${priorErrors}`
      : `## Request\n${task.sections.request}${conversationContext}\n\n## Plan\n${task.sections.plan}${priorErrors}`;

    let planSubmitted = false;
    let taskDone = false;
    let askUserCalled = false;
    const stopRequested = { value: false };

    const ctx: ToolContext = {
      settings,
      taskId,
      phase,
      stopRequested,
      onSubmitPlan: async (markdown) => {
        await boardManager.submitPlan(taskId, markdown);
        planSubmitted = true;
      },
      onAppendLog: (entry) => boardManager.appendExecutionLog(taskId, entry),
      onTaskDone: async () => {
        await boardManager.markTaskDone(taskId);
        taskDone = true;
      },
      onTaskFailed: async (reason) => {
        await boardManager.markTaskRetryNeeded(taskId, phase, reason);
        taskDone = true;
      },
      onAskUser: async (question) => {
        await boardManager.askUserClarification(taskId, question);
        askUserCalled = true;
      },
    };

    try {
      console.log(`[scheduler] Starting agent for ${phase} phase`);
      await runAgent({
        systemPrompt,
        messages: [{ role: "user", content: userContent }],
        tools:
          phase === "planning"
            ? getPlannerTools(task.frontmatter.planner_tools)
            : getExecutorTools(task.frontmatter.executor_tools),
        settings,
        toolContext: ctx,
        stage: phase,
        onLlmCall: (entry) => boardManager.appendLlmHistoryEntry(taskId, entry).catch((err) => {
          console.error(`[scheduler] Failed to save LLM history entry for ${taskId}:`, err);
        }),
        onEvent: (e) => wsHub.broadcast({ ...e, taskId }),
      });

      // If agent asked the user for clarification, the task is already paused — don't retry
      if (askUserCalled) {
        console.log(`[scheduler] Task ${taskId} paused waiting for user clarification`);
        return;
      }

      // If agent returned without calling terminal tool, handle gracefully
      if (phase === "planning" && !planSubmitted) {
        console.warn(`[scheduler] Planning agent did not submit plan for ${taskId}`);
        await boardManager.markTaskRetryNeeded(taskId, phase, "Agent did not call submit_plan");
      } else if (phase === "executing" && !taskDone) {
        console.warn(`[scheduler] Executor agent did not complete task ${taskId}`);
        await boardManager.markTaskRetryNeeded(taskId, phase, "Agent did not call mark_task_done or mark_task_failed");
      }
    } catch (err) {
      console.error(`[scheduler] Agent execution failed for ${taskId}:`, err);
      if (err instanceof AgentMaxStepsError) {
        await boardManager.markTaskRetryNeeded(taskId, phase, "Agent exceeded maximum steps");
      } else {
        await boardManager.markTaskRetryNeeded(taskId, phase, String(err));
      }
    }
  }
}

export const scheduler = new Scheduler();
