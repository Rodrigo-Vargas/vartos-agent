import { Router } from "express";
import { SELECTABLE_TOOL_NAMES, type SelectableToolName } from "../board/parser.js";
import { boardManager } from "../board/manager.js";
import { loadSettings } from "./settings.js";

export const tasksRouter = Router();

function parseToolList(value: unknown): SelectableToolName[] | null {
  if (value === undefined) {
    return null;
  }

  if (!Array.isArray(value)) {
    return null;
  }

  const toolSet = new Set<string>(SELECTABLE_TOOL_NAMES);
  if (!value.every((tool) => typeof tool === "string" && toolSet.has(tool))) {
    return null;
  }

  return value as SelectableToolName[];
}

// List all tasks (parsed frontmatter only)
tasksRouter.get("/", async (_req, res) => {
  console.log(`[api-tasks] GET /api/tasks`);
  try {
    const tasks = await boardManager.listTasks();
    res.json(tasks);
  } catch (err) {
    console.error(`[api-tasks] Failed to list tasks:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Create a new task
tasksRouter.post("/", async (req, res) => {
  console.log(`[api-tasks] POST /api/tasks`);
  try {
    const { title, description, conversationContext } = req.body as {
      title: string;
      description: string;
      conversationContext?: string;
    };
    const body = req.body as {
      plannerTools?: unknown;
      executorTools?: unknown;
      enabledSkills?: unknown;
    };
    const plannerTools = parseToolList(body.plannerTools);
    const executorTools = parseToolList(body.executorTools);
    const enabledSkills = body.enabledSkills;

    if (!title || !description) {
      console.warn(`[api-tasks] Missing title or description in request`);
      res.status(400).json({ error: "title and description are required" });
      return;
    }
    if (plannerTools === null && body.plannerTools !== undefined) {
      res.status(400).json({ error: `plannerTools must be an array of: ${SELECTABLE_TOOL_NAMES.join(", ")}` });
      return;
    }
    if (executorTools === null && body.executorTools !== undefined) {
      res.status(400).json({ error: `executorTools must be an array of: ${SELECTABLE_TOOL_NAMES.join(", ")}` });
      return;
    }
    if (enabledSkills !== undefined && !Array.isArray(enabledSkills)) {
      res.status(400).json({ error: "enabledSkills must be an array of skill slugs" });
      return;
    }
    if (conversationContext !== undefined && typeof conversationContext !== "string") {
      res.status(400).json({ error: "conversationContext must be a string" });
      return;
    }

    // Use settings defaults when tools not explicitly provided
    const settings = await loadSettings();
    const task = await boardManager.createTask({
      title,
      description,
      conversationContext,
      plannerTools: plannerTools ?? settings.agentTools.planner.defaultTools,
      executorTools: executorTools ?? settings.agentTools.executor.defaultTools,
      enabledSkills: Array.isArray(enabledSkills) ? (enabledSkills as string[]) : undefined,
    });
    res.status(201).json(task);
  } catch (err) {
    console.error(`[api-tasks] Failed to create task:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Get full task (frontmatter + body sections)
tasksRouter.get("/:id", async (req, res) => {
  console.log(`[api-tasks] GET /api/tasks/${req.params.id}`);
  try {
    const task = await boardManager.getTask(req.params.id);
    if (!task) {
      console.warn(`[api-tasks] Task ${req.params.id} not found`);
      res.status(404).json({ error: "Task not found" });
      return;
    }
    res.json({ ...task.frontmatter, sections: task.sections });
  } catch (err) {
    console.error(`[api-tasks] Failed to get task ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Approve a task plan
tasksRouter.post("/:id/approve", async (req, res) => {
  console.log(`[api-tasks] POST /api/tasks/${req.params.id}/approve`);
  try {
    await boardManager.approveTask(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-tasks] Failed to approve task ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Request changes (adds <user_comments> and resets to planning)
tasksRouter.post("/:id/request-changes", async (req, res) => {
  console.log(`[api-tasks] POST /api/tasks/${req.params.id}/request-changes`);
  try {
    const { comment } = req.body as { comment: string };
    if (!comment) {
      console.warn(`[api-tasks] Missing comment in request-changes`);
      res.status(400).json({ error: "comment is required" });
      return;
    }
    await boardManager.requestChanges(req.params.id, comment);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-tasks] Failed to request changes for ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

tasksRouter.post("/:id/retry", async (req, res) => {
  console.log(`[api-tasks] POST /api/tasks/${req.params.id}/retry`);
  try {
    await boardManager.retryTask(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-tasks] Failed to retry task ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Answer a clarification request
tasksRouter.post("/:id/clarification", async (req, res) => {
  console.log(`[api-tasks] POST /api/tasks/${req.params.id}/clarification`);
  try {
    const { answer } = req.body as { answer: string };
    if (!answer) {
      res.status(400).json({ error: "answer is required" });
      return;
    }
    await boardManager.answerClarification(req.params.id, answer);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-tasks] Failed to answer clarification for ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Delete a task
tasksRouter.delete("/:id", async (req, res) => {
  console.log(`[api-tasks] DELETE /api/tasks/${req.params.id}`);
  try {
    await boardManager.deleteTask(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[api-tasks] Failed to delete task ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Get LLM call history for a task
tasksRouter.get("/:id/history", async (req, res) => {
  console.log(`[api-tasks] GET /api/tasks/${req.params.id}/history`);
  try {
    const history = await boardManager.getLlmHistory(req.params.id);
    res.json(history);
  } catch (err) {
    console.error(`[api-tasks] Failed to get history for ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});
