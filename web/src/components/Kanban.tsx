import { useState, useEffect } from "react";
import { useStore } from "../store";
import { useTasks } from "../hooks/useTasks";
import { TaskCard, STATUS_LABEL } from "./TaskCard";
import { TaskDetailPanel } from "./TaskDetail";
import { DEFAULT_AGENT_TOOLS } from "./Settings";
import {
  SELECTABLE_TOOL_OPTIONS,
  type AgentToolsConfig,
  type ChatMessage,
  type SelectableToolName,
  type TaskFrontmatter,
  type Skill,
} from "../types";

const COLUMNS: TaskFrontmatter["status"][] = [
  "backlog",
  "planning",
  "plan_review",
  "approved",
  "executing",
  "needs_clarification",
  "done",
];

const DEFAULT_ENABLED_TOOLS = SELECTABLE_TOOL_OPTIONS.map((tool) => tool.name);

function serializeConversationContext(messages: ChatMessage[]): string {
  return messages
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

export function Kanban() {
  const { tasks, createTask, approveTask, requestChanges, retryTask, answerClarification } = useTasks();
  const { schedulerBusy, schedulerTaskId, activeChatSession } = useStore((s) => ({
    schedulerBusy: s.schedulerBusy,
    schedulerTaskId: s.schedulerTaskId,
    activeChatSession: s.activeChatSession,
  }));

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newConversationContext, setNewConversationContext] = useState("");
  const [selectedPlannerTools, setSelectedPlannerTools] = useState<SelectableToolName[]>(DEFAULT_AGENT_TOOLS.planner.defaultTools);
  const [selectedExecutorTools, setSelectedExecutorTools] = useState<SelectableToolName[]>(DEFAULT_AGENT_TOOLS.executor.defaultTools);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [availableSkills, setAvailableSkills] = useState<Skill[]>([]);
  const [importingContext, setImportingContext] = useState(false);

  useEffect(() => {
    if (showCreate) {
      fetch("/api/settings")
        .then((r) => r.json())
        .then((s: { agentTools?: AgentToolsConfig }) => {
          const at = s.agentTools ?? DEFAULT_AGENT_TOOLS;
          setSelectedPlannerTools([...at.planner.defaultTools]);
          setSelectedExecutorTools([...at.executor.defaultTools]);
        })
        .catch(() => {});
      fetch("/api/skills")
        .then((r) => r.json())
        .then((d: Skill[]) => setAvailableSkills(d))
        .catch(() => setAvailableSkills([]));
    }
  }, [showCreate]);

  const handleCreate = async () => {
    if (!newTitle.trim() || !newDesc.trim()) return;
    await createTask(newTitle.trim(), newDesc.trim(), {
      conversationContext: newConversationContext.trim() || undefined,
      plannerTools: selectedPlannerTools,
      executorTools: selectedExecutorTools,
      enabledSkills: selectedSkills,
    });
    setNewTitle("");
    setNewDesc("");
    setNewConversationContext("");
    setSelectedPlannerTools([...DEFAULT_AGENT_TOOLS.planner.defaultTools]);
    setSelectedExecutorTools([...DEFAULT_AGENT_TOOLS.executor.defaultTools]);
    setSelectedSkills([]);
    setShowCreate(false);
  };

  const handleImportConversation = async () => {
    if (!activeChatSession || importingContext) return;
    setImportingContext(true);
    const res = await fetch(`/api/chat/sessions/${activeChatSession}`);
    const data = await res.json() as { messages: ChatMessage[] };
    setNewConversationContext(serializeConversationContext(data.messages));
    setImportingContext(false);
  };

  const handleApprove = async () => {
    if (!selectedTaskId) return;
    await approveTask(selectedTaskId);
    setSelectedTaskId(null);
  };

  const handleRequestChanges = async (comment: string) => {
    if (!selectedTaskId) return;
    await requestChanges(selectedTaskId, comment);
    setSelectedTaskId(null);
  };

  const handleRetry = async () => {
    if (!selectedTaskId) return;
    await retryTask(selectedTaskId);
    setSelectedTaskId(null);
  };

  const handleAnswerClarification = async (answer: string) => {
    if (!selectedTaskId) return;
    await answerClarification(selectedTaskId, answer);
    setSelectedTaskId(null);
  };

  const togglePlannerTool = (toolName: SelectableToolName) => {
    setSelectedPlannerTools((tools) =>
      tools.includes(toolName) ? tools.filter((t) => t !== toolName) : [...tools, toolName]
    );
  };

  const toggleExecutorTool = (toolName: SelectableToolName) => {
    setSelectedExecutorTools((tools) =>
      tools.includes(toolName) ? tools.filter((t) => t !== toolName) : [...tools, toolName]
    );
  };

  const toggleSkill = (slug: string) => {
    setSelectedSkills((skills) =>
      skills.includes(slug)
        ? skills.filter((s) => s !== slug)
        : [...skills, slug]
    );
  };

  const tasksByStatus = (status: TaskFrontmatter["status"]) =>
    tasks.filter((t) => t.status === status);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 13, color: "#888" }}>
          {schedulerBusy ? `⚙ Working on ${schedulerTaskId ?? "task"}...` : "Scheduler idle"}
        </div>
        <button
          onClick={() => setShowCreate(true)}
          style={{ padding: "6px 14px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}
        >
          + New Task
        </button>
      </div>

      {showCreate && (
        <div style={{ background: "#fff", border: "1px solid #ddd", borderRadius: 6, padding: 16, marginBottom: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Task title"
            style={{ padding: "6px 10px", border: "1px solid #ddd", borderRadius: 4 }}
          />
          <textarea
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Describe what needs to be done..."
            rows={4}
            style={{ padding: "6px 10px", border: "1px solid #ddd", borderRadius: 4, resize: "vertical" }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1, fontSize: 13 }}>
              Conversation context
              <textarea
                value={newConversationContext}
                onChange={(e) => setNewConversationContext(e.target.value)}
                placeholder="Optional transcript or notes that explain the task context..."
                rows={5}
                style={{ padding: "6px 10px", border: "1px solid #ddd", borderRadius: 4, resize: "vertical" }}
              />
            </label>
            <button
              onClick={handleImportConversation}
              disabled={!activeChatSession || importingContext}
              style={{ padding: "6px 12px", border: "1px solid #ddd", borderRadius: 4, cursor: activeChatSession ? "pointer" : "not-allowed", alignSelf: "flex-start" }}
            >
              {importingContext ? "Importing..." : "Import active chat"}
            </button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {(["planner", "executor"] as const).map((phase) => (
              <div key={phase}>
                <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, textTransform: "capitalize" }}>{phase} tools</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                  {SELECTABLE_TOOL_OPTIONS.map((tool) => {
                    const selected = phase === "planner" ? selectedPlannerTools : selectedExecutorTools;
                    const toggle = phase === "planner" ? togglePlannerTool : toggleExecutorTool;
                    return (
                      <label
                        key={tool.name}
                        style={{ display: "flex", gap: 8, alignItems: "flex-start", border: "1px solid #eee", borderRadius: 6, padding: 10, background: selected.includes(tool.name) ? "#f0f5ff" : "#fff" }}
                      >
                        <input
                          type="checkbox"
                          checked={selected.includes(tool.name)}
                          onChange={() => toggle(tool.name)}
                        />
                        <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontSize: 13, fontWeight: 500 }}>{tool.label}</span>
                          <span style={{ fontSize: 12, color: "#666" }}>{tool.description}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          {availableSkills.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Enabled skills</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
                {availableSkills.map((skill) => (
                  <label
                    key={skill.slug}
                    style={{ display: "flex", gap: 8, alignItems: "flex-start", border: "1px solid #eee", borderRadius: 6, padding: 10, background: selectedSkills.includes(skill.slug) ? "#fff7e6" : "#fff" }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedSkills.includes(skill.slug)}
                      onChange={() => toggleSkill(skill.slug)}
                    />
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span style={{ fontSize: 13, fontWeight: 500 }}>{skill.name}</span>
                      <span style={{ fontSize: 12, color: "#666" }}>{skill.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={handleCreate} style={{ padding: "6px 14px", background: "#52c41a", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}>
              Create
            </button>
            <button
              onClick={() => {
                setShowCreate(false);
                setNewConversationContext("");
                setSelectedPlannerTools([...DEFAULT_AGENT_TOOLS.planner.defaultTools]);
                setSelectedExecutorTools([...DEFAULT_AGENT_TOOLS.executor.defaultTools]);
                setSelectedSkills([]);
              }}
              style={{ padding: "6px 14px", border: "1px solid #ddd", borderRadius: 4, cursor: "pointer" }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div style={{ flex: 1, display: "flex", gap: 12, overflowX: "auto", overflowY: "hidden" }}>
        {COLUMNS.map((status) => (
          <div
            key={status}
            style={{
              minWidth: 220,
              flex: "0 0 220px",
              display: "flex",
              flexDirection: "column",
              background: "#f5f5f5",
              borderRadius: 6,
              padding: "10px 8px",
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 12, color: "#555", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 8 }}>
              {STATUS_LABEL[status]} ({tasksByStatus(status).length})
            </div>
            <div style={{ flex: 1, overflowY: "auto" }}>
              {tasksByStatus(status).map((task) => (
                <TaskCard key={task.id} task={task} onClick={() => setSelectedTaskId(task.id)} />
              ))}
            </div>
          </div>
        ))}
      </div>

      {selectedTaskId && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.3)",
            display: "flex",
            justifyContent: "flex-end",
            zIndex: 100,
          }}
          onClick={(e) => e.target === e.currentTarget && setSelectedTaskId(null)}
        >
          <div style={{ width: 480, background: "#fff", boxShadow: "-4px 0 16px rgba(0,0,0,0.1)", display: "flex", flexDirection: "column" }}>
            <TaskDetailPanel
              taskId={selectedTaskId}
              onApprove={handleApprove}
              onRequestChanges={handleRequestChanges}
              onRetry={handleRetry}
              onAnswerClarification={handleAnswerClarification}
              onClose={() => setSelectedTaskId(null)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
