import { useState, useRef, useEffect } from "react";
import { useStore } from "../store";
import type { ChatMessage, AgentEvent } from "../types";

interface TokenEvent extends AgentEvent {
  type: "token";
  text: string;
  sessionId: string;
}

interface ToolCallEvent extends AgentEvent {
  type: "tool_call";
  name: string;
  arguments: unknown;
  sessionId: string;
}

export function Chat() {
  const { activeChatSession, setActiveChatSession, events } = useStore((s) => ({
    activeChatSession: s.activeChatSession,
    setActiveChatSession: s.setActiveChatSession,
    events: s.events,
  }));

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [streamBuffer, setStreamBuffer] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Start a new session on mount if none exists
  useEffect(() => {
    if (!activeChatSession) {
      fetch("/api/chat/sessions", { method: "POST" })
        .then((r) => r.json())
        .then((d: { id: string }) => setActiveChatSession(d.id));
    }
  }, [activeChatSession, setActiveChatSession]);

  // Load session history when session changes
  useEffect(() => {
    if (!activeChatSession) return;
    fetch(`/api/chat/sessions/${activeChatSession}`)
      .then((r) => r.json())
      .then((d: { messages: ChatMessage[] }) => setMessages(d.messages));
  }, [activeChatSession]);

  // Handle streaming events from WS
  useEffect(() => {
    const last = events[events.length - 1];
    if (!last || (last as { sessionId?: string }).sessionId !== activeChatSession) return;

    if (last.type === "token") {
      setStreamBuffer((b) => b + (last as TokenEvent).text);
      setStreaming(true);
    } else if (last.type === "chat_done") {
      const finalText = last.finalText as string;
      setMessages((m) => [...m, { role: "assistant", content: finalText }]);
      setStreamBuffer("");
      setStreaming(false);
    } else if (last.type === "chat_error") {
      setStreamBuffer("");
      setStreaming(false);
    }
  }, [events, activeChatSession]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamBuffer]);

  const sendMessage = async () => {
    if (!input.trim() || !activeChatSession || streaming) return;
    const content = input.trim();
    setInput("");
    setMessages((m) => [...m, { role: "user", content }]);

    await fetch(`/api/chat/sessions/${activeChatSession}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
  };

  const newSession = async () => {
    const res = await fetch("/api/chat/sessions", { method: "POST" });
    const d = await res.json() as { id: string };
    setActiveChatSession(d.id);
    setMessages([]);
    setStreamBuffer("");
  };

  // Find tool call events for this session
  const recentToolCalls = events
    .filter((e): e is ToolCallEvent => e.type === "tool_call" && (e as ToolCallEvent).sessionId === activeChatSession)
    .slice(-5);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 12, color: "#666" }}>
          Session: {activeChatSession ?? "none"}
        </span>
        <button onClick={newSession} style={{ fontSize: 12 }}>New session</button>
      </div>

      <div style={{ flex: 1, overflowY: "auto", border: "1px solid #ddd", borderRadius: 4, padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
        {messages.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "80%", background: m.role === "user" ? "#0078d4" : "#f3f3f3", color: m.role === "user" ? "#fff" : "#000", borderRadius: 8, padding: "8px 12px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {m.content}
          </div>
        ))}
        {streaming && streamBuffer && (
          <div style={{ alignSelf: "flex-start", maxWidth: "80%", background: "#f3f3f3", borderRadius: 8, padding: "8px 12px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {streamBuffer}
            <span style={{ opacity: 0.5 }}>▌</span>
          </div>
        )}
        {recentToolCalls.length > 0 && streaming && (
          <div style={{ alignSelf: "flex-start", maxWidth: "80%", background: "#fffbe6", border: "1px solid #ffe58f", borderRadius: 4, padding: "4px 8px", fontSize: 12 }}>
            {recentToolCalls.map((e, i) => (
              <div key={i}>⚙ {e.name}({JSON.stringify(e.arguments).slice(0, 60)}...)</div>
            ))}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <input
          style={{ flex: 1, padding: "8px 12px", border: "1px solid #ddd", borderRadius: 4, fontSize: 14 }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && sendMessage()}
          placeholder="Message..."
          disabled={streaming}
        />
        <button onClick={sendMessage} disabled={streaming || !input.trim()} style={{ padding: "8px 16px", borderRadius: 4 }}>
          Send
        </button>
      </div>
    </div>
  );
}
