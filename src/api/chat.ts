import { Router } from "express";
import { readFile, writeFile, readdir } from "fs/promises";
import { join, basename } from "path";
import { existsSync } from "fs";
import { wsHub } from "../ws/hub.js";
import { runAgent } from "../agent/orchestrator.js";
import { chatTools } from "../agent/tools.js";
import { boardManager } from "../board/manager.js";
import type { Message } from "../llm/client.js";
import { loadSettings } from "./settings.js";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SESSIONS_DIR = join(__dirname, "..", "..", "sessions");

export const chatRouter = Router();

async function getSessionPath(id: string): Promise<string> {
  return join(SESSIONS_DIR, `${id}.jsonl`);
}

async function loadSession(id: string): Promise<Message[]> {
  const path = await getSessionPath(id);
  if (!existsSync(path)) return [];
  const lines = (await readFile(path, "utf8")).split("\n").filter(Boolean);
  return lines.map((l) => JSON.parse(l) as Message);
}

async function appendToSession(id: string, msg: Message): Promise<void> {
  const path = await getSessionPath(id);
  await writeFile(path, JSON.stringify(msg) + "\n", { flag: "a" });
}

function serializeConversationContext(messages: Message[]): string {
  return messages
    .filter((message) => message.role !== "system")
    .map((message) => {
      const label = message.role === "assistant"
        ? "Assistant"
        : message.role === "tool"
          ? "Tool"
          : "User";
      return `### ${label}\n${message.content}`;
    })
    .join("\n\n")
    .trim();
}

// Create a new chat session
chatRouter.post("/sessions", async (_req, res) => {
  console.log(`[api-chat] POST /api/chat/sessions`);
  try {
    const id = `session-${Date.now()}`;
    const path = await getSessionPath(id);
    await writeFile(path, "");
    console.log(`[api-chat] Created session ${id}`);
    res.status(201).json({ id });
  } catch (err) {
    console.error(`[api-chat] Failed to create session:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// List sessions
chatRouter.get("/sessions", async (_req, res) => {
  console.log(`[api-chat] GET /api/chat/sessions`);
  try {
    const files = await readdir(SESSIONS_DIR).catch(() => [] as string[]);
    const sessions = files
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ id: basename(f, ".jsonl") }));
    res.json(sessions);
  } catch (err) {
    console.error(`[api-chat] Failed to list sessions:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Get session history
chatRouter.get("/sessions/:id", async (req, res) => {
  console.log(`[api-chat] GET /api/chat/sessions/${req.params.id}`);
  try {
    const messages = await loadSession(req.params.id);
    res.json({ id: req.params.id, messages });
  } catch (err) {
    console.error(`[api-chat] Failed to get session ${req.params.id}:`, err);
    res.status(500).json({ error: String(err) });
  }
});

// Send a message — streams via WebSocket, returns immediately
chatRouter.post("/sessions/:id/messages", async (req, res) => {
  const { id } = req.params;
  console.log(`[api-chat] POST /api/chat/sessions/${id}/messages`);
  const { content } = req.body as { content: string };
  if (!content) {
    console.warn(`[api-chat] Missing content in message`);
    res.status(400).json({ error: "content is required" });
    return;
  }

  res.json({ ok: true, sessionId: id });

  console.log(`[api-chat] Starting agent for session ${id}`);
  // Run agent asynchronously, stream events over WS
  const settings = await loadSettings();
  const messages = await loadSession(id);
  const userMsg: Message = { role: "user", content };
  messages.push(userMsg);
  await appendToSession(id, userMsg);

  const promptsDir = join(__dirname, "..", "..", "config", "agents");
  let systemPrompt = "You are a helpful coding assistant.";
  try {
    systemPrompt = await readFile(join(promptsDir, "chat-agent.md"), "utf8");
  } catch { /* use default */ }

  runAgent({
    systemPrompt,
    messages: messages.slice(),
    tools: chatTools,
    settings,
    toolContext: {
      onCreateTask: async (input) => {
        const task = await boardManager.createTask({
          title: input.title,
          description: input.description,
          conversationContext: input.conversationContext?.trim() || serializeConversationContext(messages),
          plannerTools: input.plannerTools ?? settings.agentTools.planner.defaultTools,
          executorTools: input.executorTools ?? settings.agentTools.executor.defaultTools,
          sourceSessionId: id,
        });
        return { id: task.id };
      },
    },
    onEvent: (e) => wsHub.broadcast({ ...e, sessionId: id }),
  }).then(async ({ finalText, history }) => {
    // Persist the new messages (assistant + tool results) that were added
    const newMsgs = history.slice(messages.length);
    for (const m of newMsgs) {
      await appendToSession(id, m as Message);
    }
    wsHub.broadcast({ type: "chat_done", sessionId: id, finalText });
  }).catch((err) => {
    wsHub.broadcast({ type: "chat_error", sessionId: id, error: String(err) });
  });
});
