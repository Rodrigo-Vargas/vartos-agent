import express from "express";
import { createServer } from "http";
import cors from "cors";
import { fileURLToPath } from "url";
import { join, dirname } from "path";
import { existsSync } from "fs";
import { wsHub } from "./ws/hub.js";
import { tasksRouter } from "./api/tasks.js";
import { chatRouter } from "./api/chat.js";
import { promptsRouter } from "./api/prompts.js";
import { settingsRouter } from "./api/settings.js";
import { skillsRouter } from "./api/skills.js";
import { scheduler } from "./scheduler/index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

const app = express();
const server = createServer(app);

app.use(cors());
app.use(express.json());

// API routes
app.use("/api/tasks", tasksRouter);
app.use("/api/chat", chatRouter);
app.use("/api/prompts", promptsRouter);
app.use("/api/settings", settingsRouter);
app.use("/api/skills", skillsRouter);

// Serve built React app (if it exists)
const webDist = join(__dirname, "..", "web", "dist");
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => {
    res.sendFile(join(webDist, "index.html"));
  });
} else {
  // Development mode — serve a simple API info page
  app.get("*", (_req, res) => {
    res.type("text/html").send(`
      <!DOCTYPE html>
      <html>
      <head><title>Vartos Agent API</title></head>
      <body style="font-family: system-ui; padding: 20px;">
        <h1>Vartos Agent</h1>
        <p>API running at http://localhost:3000</p>
        <p>To build and serve the web frontend:</p>
        <pre>cd web && npm install && npm run build && cd ..</pre>
        <h2>API Endpoints</h2>
        <ul>
          <li><code>GET /api/tasks</code> — list all tasks</li>
          <li><code>POST /api/tasks</code> — create task</li>
          <li><code>GET /api/tasks/:id</code> — get task</li>
          <li><code>POST /api/tasks/:id/approve</code> — approve plan</li>
          <li><code>POST /api/tasks/:id/request-changes</code> — request changes</li>
          <li><code>GET /api/settings</code> — get settings</li>
          <li><code>PUT /api/settings</code> — update settings</li>
          <li><code>POST /api/chat/sessions</code> — create session</li>
          <li><code>POST /api/chat/sessions/:id/messages</code> — send message (streams over WS)</li>
        </ul>
        <h2>WebSocket</h2>
        <p><code>WS /ws</code> — real-time agent events and board updates</p>
      </body>
      </html>
    `);
  });
}

// WebSocket upgrade
wsHub.attach(server);

// Start scheduler
scheduler.start();

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
console.log(`[server] Starting server on port ${PORT}...`);
server.listen(PORT, () => {
  console.log(`[server] vartos-agent running on http://localhost:${PORT}`);
  console.log(`[server] WebSocket available at ws://localhost:${PORT}/ws`);
});

server.on("error", (err) => {
  console.error(`[server] Failed to start server:`, err);
  process.exit(1);
});

// Graceful shutdown
function shutdown() {
  console.log("[server] Shutting down...");
  scheduler.stop();
  server.close(() => {
    console.log("[server] Server closed");
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
