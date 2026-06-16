import { useStore } from "./store";
import { useWebSocket } from "./hooks/useWebSocket";
import { Chat } from "./components/Chat";
import { Kanban } from "./components/Kanban";
import { SettingsPanel } from "./components/Settings";

export default function App() {
  const { activeTab, setActiveTab } = useStore((s) => ({
    activeTab: s.activeTab,
    setActiveTab: s.setActiveTab,
  }));

  useWebSocket();

  const tabStyle = (tab: typeof activeTab) => ({
    padding: "8px 20px",
    border: "none",
    borderBottom: activeTab === tab ? "2px solid #0078d4" : "2px solid transparent",
    background: "transparent",
    cursor: "pointer",
    fontWeight: activeTab === tab ? 600 : 400,
    color: activeTab === tab ? "#0078d4" : "#555",
    fontSize: 14,
  });

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", fontFamily: "system-ui, sans-serif" }}>
      <header style={{ borderBottom: "1px solid #e0e0e0", padding: "0 16px", display: "flex", alignItems: "center", gap: 4 }}>
        <span style={{ fontWeight: 700, marginRight: 16, fontSize: 16 }}>Vartos Agent</span>
        <button style={tabStyle("kanban")} onClick={() => setActiveTab("kanban")}>Board</button>
        <button style={tabStyle("chat")} onClick={() => setActiveTab("chat")}>Chat</button>
        <button style={tabStyle("settings")} onClick={() => setActiveTab("settings")}>Settings</button>
      </header>

      <main style={{ flex: 1, overflow: "hidden", padding: 16 }}>
        {activeTab === "kanban" && <Kanban />}
        {activeTab === "chat" && <Chat />}
        {activeTab === "settings" && <SettingsPanel />}
      </main>
    </div>
  );
}
