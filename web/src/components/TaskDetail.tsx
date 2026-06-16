import { useState, useEffect } from "react";
import Markdown from "react-markdown";
import { SELECTABLE_TOOL_OPTIONS, type TaskDetail, type LlmCallEntry } from "../types";

interface TaskDetailPanelProps {
  taskId: string;
  onApprove: () => void;
  onRequestChanges: (comment: string) => void;
  onRetry: () => void;
  onAnswerClarification: (answer: string) => void;
  onClose: () => void;
}

type ActiveTab = "details" | "history";

function formatTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function TokenBadge({ usage }: { usage: LlmCallEntry["usage"] }) {
  if (!usage) return null;
  const pct = usage.total_tokens > 0 ? Math.round((usage.prompt_tokens / usage.total_tokens) * 100) : 0;
  return (
    <span style={{ display: "inline-flex", gap: 6, fontSize: 11, color: "#555", background: "#f0f0f0", borderRadius: 4, padding: "2px 6px" }}>
      <span title="Prompt tokens">↑{formatTokens(usage.prompt_tokens)}</span>
      <span title="Completion tokens">↓{formatTokens(usage.completion_tokens)}</span>
      <span title="Total tokens" style={{ color: "#1d39c4", fontWeight: 600 }}>Σ{formatTokens(usage.total_tokens)}</span>
      <span title="Prompt ratio" style={{ color: "#888" }}>{pct}% ctx</span>
    </span>
  );
}

function HistoryPanel({ taskId }: { taskId: string }) {
  const [entries, setEntries] = useState<LlmCallEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setLoading(true);
    fetch(`/api/tasks/${taskId}/history`)
      .then((r) => r.json())
      .then((d: LlmCallEntry[]) => {
        setEntries(d);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [taskId]);

  if (loading) return <div style={{ padding: 16, color: "#888" }}>Loading history...</div>;
  if (entries.length === 0) return <div style={{ padding: 16, color: "#888" }}>No LLM calls recorded yet.</div>;

  const totalUsage = entries.reduce(
    (acc, e) => ({
      prompt_tokens: acc.prompt_tokens + (e.usage?.prompt_tokens ?? 0),
      completion_tokens: acc.completion_tokens + (e.usage?.completion_tokens ?? 0),
      total_tokens: acc.total_tokens + (e.usage?.total_tokens ?? 0),
    }),
    { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
  );

  return (
    <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ background: "#f0f5ff", borderRadius: 6, padding: "8px 12px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>Total usage across {entries.length} call(s)</span>
        <TokenBadge usage={totalUsage} />
      </div>

      {entries.map((entry, idx) => {
        const isOpen = expanded[idx] ?? false;
        return (
          <div key={idx} style={{ border: "1px solid #e0e0e0", borderRadius: 6, overflow: "hidden" }}>
            <button
              onClick={() => setExpanded((prev) => ({ ...prev, [idx]: !isOpen }))}
              style={{ width: "100%", textAlign: "left", padding: "8px 12px", background: "#fafafa", border: "none", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}
            >
              <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ fontWeight: 600, fontSize: 12, textTransform: "uppercase", color: "#1d39c4" }}>{entry.stage}</span>
                <span style={{ fontSize: 12, color: "#666" }}>step {entry.step + 1}</span>
                <span style={{ fontSize: 11, color: "#aaa" }}>{new Date(entry.timestamp).toLocaleString()}</span>
                {entry.response.tool_calls.length > 0 && (
                  <span style={{ fontSize: 11, background: "#fff7e6", color: "#d46b08", borderRadius: 4, padding: "1px 5px" }}>
                    {entry.response.tool_calls.length} tool call(s)
                  </span>
                )}
              </span>
              <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <TokenBadge usage={entry.usage} />
                <span style={{ color: "#aaa", fontSize: 12 }}>{isOpen ? "▲" : "▼"}</span>
              </span>
            </button>

            {isOpen && (
              <div style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid #e0e0e0" }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: "#888", marginBottom: 6, textTransform: "uppercase" }}>Messages sent ({entry.messages.length})</div>
                  {entry.messages.map((msg, mi) => (
                    <div key={mi} style={{ marginBottom: 6, borderLeft: "3px solid " + (msg.role === "system" ? "#722ed1" : msg.role === "user" ? "#1d39c4" : msg.role === "assistant" ? "#389e0d" : "#d46b08"), paddingLeft: 8 }}>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#888", textTransform: "uppercase", marginBottom: 2 }}>{msg.role}</div>
                      <pre style={{ margin: 0, fontSize: 11, whiteSpace: "pre-wrap", fontFamily: "monospace", color: "#222", maxHeight: 200, overflowY: "auto" }}>
                        {typeof msg.content === "string" ? msg.content : JSON.stringify(msg.content, null, 2)}
                      </pre>
                    </div>
                  ))}
                </div>

                {entry.response.text && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: "#888", marginBottom: 6, textTransform: "uppercase" }}>Response text</div>
                    <pre style={{ margin: 0, fontSize: 11, whiteSpace: "pre-wrap", fontFamily: "monospace", background: "#f6ffed", padding: 8, borderRadius: 4, maxHeight: 200, overflowY: "auto" }}>
                      {entry.response.text}
                    </pre>
                  </div>
                )}

                {entry.response.reasoning && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: "#888", marginBottom: 6, textTransform: "uppercase" }}>Reasoning</div>
                    <pre style={{ margin: 0, fontSize: 11, whiteSpace: "pre-wrap", fontFamily: "monospace", background: "#f9f0ff", padding: 8, borderRadius: 4, maxHeight: 200, overflowY: "auto", color: "#531dab" }}>
                      {entry.response.reasoning}
                    </pre>
                  </div>
                )}

                {entry.response.tool_calls.length > 0 && (
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 600, color: "#888", marginBottom: 6, textTransform: "uppercase" }}>Tool calls</div>
                    {entry.response.tool_calls.map((tc, ti) => (
                      <div key={ti} style={{ marginBottom: 4, background: "#fff7e6", borderRadius: 4, padding: "6px 8px" }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: "#d46b08" }}>{tc.name}</div>
                        <pre style={{ margin: "4px 0 0", fontSize: 11, whiteSpace: "pre-wrap", fontFamily: "monospace", color: "#555" }}>
                          {JSON.stringify(tc.arguments, null, 2)}
                        </pre>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TaskDetailPanel({ taskId, onApprove, onRequestChanges, onRetry, onAnswerClarification, onClose }: TaskDetailPanelProps) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [comment, setComment] = useState("");
  const [clarificationAnswer, setClarificationAnswer] = useState("");
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<ActiveTab>("details");

  useEffect(() => {
    setLoading(true);
    fetch(`/api/tasks/${taskId}`)
      .then((r) => r.json())
      .then((d: TaskDetail) => {
        setTask(d);
        setLoading(false);
      });
  }, [taskId]);

  if (loading || !task) {
    return (
      <div style={{ padding: 20, color: "#888" }}>Loading...</div>
    );
  }

  const canApprove = task.status === "plan_review";
  const plannerToolLabels = SELECTABLE_TOOL_OPTIONS.filter((option) =>
    task.planner_tools?.includes(option.name)
  );
  const executorToolLabels = SELECTABLE_TOOL_OPTIONS.filter((option) =>
    task.executor_tools?.includes(option.name)
  );

  const tabStyle = (tab: ActiveTab): React.CSSProperties => ({
    padding: "6px 14px",
    cursor: "pointer",
    border: "none",
    borderBottom: activeTab === tab ? "2px solid #1d39c4" : "2px solid transparent",
    background: "none",
    color: activeTab === tab ? "#1d39c4" : "#555",
    fontWeight: activeTab === tab ? 600 : 400,
    fontSize: 13,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", borderBottom: "1px solid #e0e0e0" }}>
        <div>
          <div style={{ fontWeight: 600 }}>{task.title}</div>
          <div style={{ fontSize: 12, color: "#888", marginTop: 2 }}>
            {task.id} · {task.status} · rev {task.revision}
          </div>
        </div>
        <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#888" }}>✕</button>
      </div>

      <div style={{ display: "flex", borderBottom: "1px solid #e0e0e0", paddingLeft: 8 }}>
        <button style={tabStyle("details")} onClick={() => setActiveTab("details")}>Details</button>
        <button style={tabStyle("history")} onClick={() => setActiveTab("history")}>History</button>
      </div>

      <div style={{ flex: 1, overflowY: "auto" }}>
        {activeTab === "history" ? (
          <HistoryPanel taskId={taskId} />
        ) : (
          <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 16 }}>
            <section>
              <h4 style={{ margin: "0 0 8px" }}>Request</h4>
              <div style={{ background: "#f9f9f9", borderRadius: 4, padding: 12, fontSize: 13 }}>
                <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit" }}>{task.sections.request}</pre>
              </div>
            </section>

            {task.sections.conversationContext && (
              <section>
                <h4 style={{ margin: "0 0 8px" }}>Conversation Context</h4>
                <div style={{ background: "#f9f9f9", borderRadius: 4, padding: 12, fontSize: 13 }}>
                  <Markdown>{task.sections.conversationContext}</Markdown>
                </div>
              </section>
            )}

            <section>
              <h4 style={{ margin: "0 0 8px" }}>Agent Tools</h4>
              {([["planner", plannerToolLabels], ["executor", executorToolLabels]] as const).map(([phase, labels]) => (
                <div key={phase} style={{ marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: "#555", textTransform: "capitalize", marginBottom: 4 }}>{phase}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {labels.length > 0 ? labels.map((tool) => (
                      <span
                        key={tool.name}
                        style={{ padding: "3px 8px", background: "#f0f5ff", color: "#1d39c4", borderRadius: 999, fontSize: 12 }}
                      >
                        {tool.label}
                      </span>
                    )) : (
                      <span style={{ color: "#888", fontSize: 12 }}>None</span>
                    )}
                  </div>
                </div>
              ))}
            </section>

            {task.enabled_skills.length > 0 && (
              <section>
                <h4 style={{ margin: "0 0 8px" }}>Enabled Skills</h4>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {task.enabled_skills.map((slug) => (
                    <span key={slug} style={{ padding: "4px 8px", background: "#fff7e6", color: "#d46b08", borderRadius: 999, fontSize: 12 }}>
                      {slug}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {task.errors.length > 0 && (
              <section>
                <h4 style={{ margin: "0 0 8px" }}>Errors</h4>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {task.errors.map((error, index) => (
                    <div
                      key={`${error.at}-${index}`}
                      style={{
                        background: "#fff2f0",
                        border: "1px solid #ffccc7",
                        borderRadius: 6,
                        padding: 12,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 600, color: "#cf1322", marginBottom: 4 }}>
                        {error.phase} · {new Date(error.at).toLocaleString()}
                      </div>
                      <div style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{error.message}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {task.sections.plan && (
              <section>
                <h4 style={{ margin: "0 0 8px" }}>Plan</h4>
                <div style={{ background: "#f9f9f9", borderRadius: 4, padding: 12, fontSize: 13 }}>
                  <Markdown>{task.sections.plan}</Markdown>
                </div>
              </section>
            )}

            {task.sections.executionLog && task.sections.executionLog !== "_No entries yet._" && (
              <section>
                <h4 style={{ margin: "0 0 8px" }}>Execution Log</h4>
                <div style={{ background: "#f9f9f9", borderRadius: 4, padding: 12, fontSize: 12, fontFamily: "monospace", whiteSpace: "pre-wrap", maxHeight: 200, overflowY: "auto" }}>
                  {task.sections.executionLog}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {task.needs_retry && (
        <div style={{ padding: "0 16px 16px" }}>
          <button
            onClick={onRetry}
            style={{ padding: "8px 16px", background: "#d46b08", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", fontWeight: 500 }}
          >
            Retry {task.retry_phase ?? "task"}
          </button>
        </div>
      )}

      {task.status === "needs_clarification" && task.clarification_request && (
        <div style={{ padding: 16, borderTop: "1px solid #e0e0e0", display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ background: "#fff7e6", border: "1px solid #ffd591", borderRadius: 6, padding: 12 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "#d46b08", marginBottom: 4 }}>Agent is asking:</div>
            <div style={{ fontSize: 13 }}>{task.clarification_request}</div>
          </div>
          <textarea
            value={clarificationAnswer}
            onChange={(e) => setClarificationAnswer(e.target.value)}
            placeholder="Your answer..."
            rows={3}
            style={{ padding: 8, border: "1px solid #ddd", borderRadius: 4, fontSize: 13, resize: "vertical" }}
          />
          <button
            onClick={() => {
              if (clarificationAnswer.trim()) {
                onAnswerClarification(clarificationAnswer.trim());
                setClarificationAnswer("");
              }
            }}
            disabled={!clarificationAnswer.trim()}
            style={{ padding: "8px 16px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", fontWeight: 500 }}
          >
            Send Answer
          </button>
        </div>
      )}

      {canApprove && (
        <div style={{ padding: 16, borderTop: "1px solid #e0e0e0", display: "flex", flexDirection: "column", gap: 8 }}>
          <button
            onClick={onApprove}
            style={{ padding: "8px 16px", background: "#52c41a", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", fontWeight: 500 }}
          >
            Approve Plan
          </button>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Request changes (optional)..."
            rows={3}
            style={{ padding: 8, border: "1px solid #ddd", borderRadius: 4, fontSize: 13, resize: "vertical" }}
          />
          <button
            onClick={() => { if (comment.trim()) { onRequestChanges(comment.trim()); setComment(""); } }}
            disabled={!comment.trim()}
            style={{ padding: "8px 16px", background: "#faad14", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}
          >
            Request Changes
          </button>
        </div>
      )}
    </div>
  );
}
