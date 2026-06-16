import { useState, useEffect } from "react";
import { useStore } from "../store";
import type { Settings, Skill, TagConfig, SelectableToolName, AgentToolsConfig } from "../types";
import { SELECTABLE_TOOL_OPTIONS } from "../types";

const AGENTS = ["chat-agent", "planner", "executor"];
const TABS = ["Connection", "Agents", "Skills"] as const;
type SettingsTab = typeof TABS[number];

export const DEFAULT_AGENT_TOOLS: AgentToolsConfig = {
  planner: { defaultTools: ["read_file", "list_directory", "glob", "grep"] },
  executor: { defaultTools: ["read_file", "write_file", "edit_file", "list_directory", "glob", "grep"] },
};

const DEFAULT_TAG_CONFIG: TagConfig = {
  callStart: "<tool_call>",
  callEnd: "</tool_call>",
  nameField: "name",
  argsField: "arguments",
  multiplePerMessage: true,
  argsAreFencedJson: false,
};

export function SettingsPanel() {
  const { settings, setSettings } = useStore((s) => ({ settings: s.settings, setSettings: s.setSettings }));
  const [local, setLocal] = useState<Settings | null>(null);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [activePrompt, setActivePrompt] = useState<string | null>(null);
  const [activeAgentTab, setActiveAgentTab] = useState<"prompts" | "tools">("prompts");
  const [activeTab, setActiveTab] = useState<SettingsTab>("Connection");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Skills state
  const [skills, setSkills] = useState<Skill[]>([]);
  const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
  const [newSkillMode, setNewSkillMode] = useState(false);
  const [newSkill, setNewSkill] = useState({ slug: "", name: "", description: "", content: "" });
  const [skillSaving, setSkillSaving] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);

  useEffect(() => {
    if (settings) setLocal({ ...settings });
    else {
      fetch("/api/settings")
        .then((r) => r.json())
        .then((d: Settings) => {
          setSettings(d);
          setLocal({ ...d });
        });
    }
  }, [settings, setSettings]);

  useEffect(() => {
    if (activeTab === "Agents" && activePrompt && prompts[activePrompt] === undefined) {
      fetch(`/api/prompts/${activePrompt}`)
        .then((r) => r.json())
        .then((d: { content: string }) => {
          setPrompts((p) => ({ ...p, [activePrompt]: d.content }));
        });
    }
  }, [activeTab, activePrompt, prompts]);

  useEffect(() => {
    if (activeTab === "Skills") {
      fetch("/api/skills")
        .then((r) => r.json())
        .then((d: Skill[]) => setSkills(d))
        .catch(() => setSkills([]));
    }
  }, [activeTab]);

  const saveSettings = async () => {
    if (!local) return;
    setSaving(true);
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(local),
    });
    const updated = await res.json() as Settings;
    setSettings(updated);
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const toggleAgentTool = (phase: "planner" | "executor", tool: SelectableToolName) => {
    if (!local) return;
    const agentTools = local.agentTools ?? DEFAULT_AGENT_TOOLS;
    const current = agentTools[phase].defaultTools;
    const updated = current.includes(tool)
      ? current.filter((t) => t !== tool)
      : [...current, tool];
    setLocal({ ...local, agentTools: { ...agentTools, [phase]: { defaultTools: updated } } });
  };

  const savePrompt = async (name: string) => {
    await fetch(`/api/prompts/${name}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: prompts[name] }),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const createSkill = async () => {
    setSkillError(null);
    setSkillSaving(true);
    try {
      const res = await fetch("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newSkill),
      });
      if (!res.ok) {
        const err = await res.json() as { error: string };
        setSkillError(err.error);
        return;
      }
      const created = await res.json() as Skill;
      setSkills((s) => [...s, created]);
      setNewSkill({ slug: "", name: "", description: "", content: "" });
      setNewSkillMode(false);
    } finally {
      setSkillSaving(false);
    }
  };

  const saveSkill = async () => {
    if (!editingSkill) return;
    setSkillError(null);
    setSkillSaving(true);
    try {
      const res = await fetch(`/api/skills/${editingSkill.slug}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: editingSkill.name, description: editingSkill.description, content: editingSkill.content }),
      });
      if (!res.ok) {
        const err = await res.json() as { error: string };
        setSkillError(err.error);
        return;
      }
      const updated = await res.json() as Skill;
      setSkills((s) => s.map((sk) => sk.slug === updated.slug ? updated : sk));
      setEditingSkill(null);
    } finally {
      setSkillSaving(false);
    }
  };

  const deleteSkill = async (slug: string) => {
    if (!confirm(`Delete skill "${slug}"?`)) return;
    await fetch(`/api/skills/${slug}`, { method: "DELETE" });
    setSkills((s) => s.filter((sk) => sk.slug !== slug));
    if (editingSkill?.slug === slug) setEditingSkill(null);
  };

  const openEditSkill = async (skill: Skill) => {
    const res = await fetch(`/api/skills/${skill.slug}`);
    const full = await res.json() as Skill;
    setEditingSkill(full);
    setSkillError(null);
  };

  if (!local) return <div style={{ padding: 20, color: "#888" }}>Loading...</div>;

  const inputStyle = { padding: "6px 10px", border: "1px solid #ddd", borderRadius: 4, fontSize: 13 };
  const activeTagConfig = { ...DEFAULT_TAG_CONFIG, ...(local.tagConfig ?? {}) };
  const updateTagConfig = (patch: Partial<TagConfig>) => {
    setLocal({ ...local, tagConfig: { ...activeTagConfig, ...patch } });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 16 }}>
      <div style={{ display: "flex", gap: 8, borderBottom: "1px solid #e0e0e0", paddingBottom: 12 }}>
        {TABS.map((tab) => (
          <button
            key={tab}
            onClick={() => {
              setActiveTab(tab);
              if (tab === "Agents" && !activePrompt) setActivePrompt(AGENTS[0]);
            }}
            style={{ padding: "4px 12px", borderRadius: 4, border: "1px solid #ddd", background: activeTab === tab ? "#0078d4" : "transparent", color: activeTab === tab ? "#fff" : "inherit", cursor: "pointer" }}
          >
            {tab}
          </button>
        ))}
        {saved && <span style={{ marginLeft: "auto", color: "#52c41a", alignSelf: "center", fontSize: 13 }}>Saved ✓</span>}
      </div>

      {activeTab === "Connection" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 480 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            llama.cpp base URL
            <input value={local.llamaBaseUrl} onChange={(e) => setLocal({ ...local, llamaBaseUrl: e.target.value })} style={inputStyle} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Model name
            <input value={local.model} onChange={(e) => setLocal({ ...local, model: e.target.value })} style={inputStyle} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Provider mode
            <select value={local.provider} onChange={(e) => setLocal({ ...local, provider: e.target.value as Settings["provider"] })} style={inputStyle}>
              <option value="grammar_constrained">Grammar-constrained (recommended)</option>
              <option value="openai_tools">OpenAI tools (native)</option>
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Tool call format
            <select
              value={local.toolCallFormat}
              onChange={(e) => setLocal({
                ...local,
                toolCallFormat: e.target.value as Settings["toolCallFormat"],
                tagConfig: e.target.value === "tag-based" ? activeTagConfig : local.tagConfig,
              })}
              style={inputStyle}
            >
              <option value="native">Native</option>
              <option value="fenced-json">Fenced JSON</option>
              <option value="tag-based">Tag-based</option>
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Reasoning format
            <select
              value={local.reasoningFormat}
              onChange={(e) => setLocal({ ...local, reasoningFormat: e.target.value as Settings["reasoningFormat"] })}
              style={inputStyle}
            >
              <option value="field">Field</option>
              <option value="think-tag">Think-tag</option>
              <option value="none">None</option>
            </select>
          </label>
          {local.toolCallFormat === "tag-based" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 12, border: "1px solid #e6e6e6", borderRadius: 6, background: "#fafafa" }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#555" }}>Tag-based format</div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Call start
                <input value={activeTagConfig.callStart} onChange={(e) => updateTagConfig({ callStart: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Call end
                <input value={activeTagConfig.callEnd} onChange={(e) => updateTagConfig({ callEnd: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Name field
                <input value={activeTagConfig.nameField} onChange={(e) => updateTagConfig({ nameField: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Arguments field
                <input value={activeTagConfig.argsField} onChange={(e) => updateTagConfig({ argsField: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={activeTagConfig.multiplePerMessage} onChange={(e) => updateTagConfig({ multiplePerMessage: e.target.checked })} />
                Allow multiple tagged calls per message
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={activeTagConfig.argsAreFencedJson} onChange={(e) => updateTagConfig({ argsAreFencedJson: e.target.checked })} />
                Arguments are fenced JSON
              </label>
            </div>
          )}
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Temperature
            <input type="number" min={0} max={2} step={0.05} value={local.temperature} onChange={(e) => setLocal({ ...local, temperature: parseFloat(e.target.value) })} style={inputStyle} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Context size (max_tokens)
            <input type="number" value={local.contextSize} onChange={(e) => setLocal({ ...local, contextSize: parseInt(e.target.value) })} style={inputStyle} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            Scheduler interval (ms)
            <input type="number" value={local.schedulerIntervalMs} onChange={(e) => setLocal({ ...local, schedulerIntervalMs: parseInt(e.target.value) })} style={inputStyle} />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={local.runCommandEnabled} onChange={(e) => setLocal({ ...local, runCommandEnabled: e.target.checked })} />
            Enable run_command tool
          </label>
          <button onClick={saveSettings} disabled={saving} style={{ padding: "8px 20px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", alignSelf: "flex-start" }}>
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      )}

      {activeTab === "Agents" && (
        <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
          <div style={{ display: "flex", gap: 8, borderBottom: "1px solid #e0e0e0", paddingBottom: 8 }}>
            <button
              onClick={() => setActiveAgentTab("prompts")}
              style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid #ddd", background: activeAgentTab === "prompts" ? "#f0f5ff" : "transparent", color: activeAgentTab === "prompts" ? "#1d39c4" : "inherit", cursor: "pointer", fontSize: 13 }}
            >Prompts</button>
            <button
              onClick={() => setActiveAgentTab("tools")}
              style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid #ddd", background: activeAgentTab === "tools" ? "#f0f5ff" : "transparent", color: activeAgentTab === "tools" ? "#1d39c4" : "inherit", cursor: "pointer", fontSize: 13 }}
            >Default Tools</button>
          </div>

          {activeAgentTab === "prompts" && (
            <>
              <div style={{ display: "flex", gap: 8 }}>
                {AGENTS.map((p) => (
                  <button key={p} onClick={() => setActivePrompt(p)} style={{ padding: "4px 10px", borderRadius: 4, border: "1px solid #ddd", background: activePrompt === p ? "#f0f5ff" : "transparent", color: activePrompt === p ? "#1d39c4" : "inherit", cursor: "pointer", fontSize: 13 }}>
                    {p}
                  </button>
                ))}
              </div>
              {activePrompt && (
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
                  <textarea
                    value={prompts[activePrompt] ?? ""}
                    onChange={(e) => setPrompts((p) => ({ ...p, [activePrompt]: e.target.value }))}
                    style={{ flex: 1, padding: 12, border: "1px solid #ddd", borderRadius: 4, fontFamily: "monospace", fontSize: 13, resize: "none" }}
                  />
                  <button onClick={() => savePrompt(activePrompt)} style={{ padding: "8px 20px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", alignSelf: "flex-start" }}>
                    Save Prompt
                  </button>
                </div>
              )}
            </>
          )}

          {activeAgentTab === "tools" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 520 }}>
              <p style={{ margin: 0, fontSize: 13, color: "#555" }}>
                Default tools pre-selected for each agent when creating a new task. Users can modify per-task tool assignments before submitting.
              </p>
              {(["planner", "executor"] as const).map((phase) => (
                <div key={phase} style={{ border: "1px solid #e0e0e0", borderRadius: 6, padding: 12 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8, textTransform: "capitalize" }}>{phase} agent defaults</div>
                  {SELECTABLE_TOOL_OPTIONS.map((opt) => (
                    <label key={opt.name} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 6 }}>
                      <input
                        type="checkbox"
                        checked={(local.agentTools ?? DEFAULT_AGENT_TOOLS)[phase].defaultTools.includes(opt.name)}
                        onChange={() => toggleAgentTool(phase, opt.name)}
                      />
                      <span style={{ fontWeight: 500 }}>{opt.label}</span>
                      <span style={{ color: "#888", fontSize: 12 }}>{opt.description}</span>
                    </label>
                  ))}
                </div>
              ))}
              <button onClick={saveSettings} disabled={saving} style={{ padding: "8px 20px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", alignSelf: "flex-start" }}>
                {saving ? "Saving..." : "Save Defaults"}
              </button>
            </div>
          )}
        </div>
      )}

      {activeTab === "Skills" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, overflow: "auto" }}>
          {skillError && (
            <div style={{ background: "#fff2f0", border: "1px solid #ffccc7", borderRadius: 4, padding: "8px 12px", fontSize: 13, color: "#cf1322" }}>{skillError}</div>
          )}

          {!editingSkill && !newSkillMode && (
            <>
              <button onClick={() => { setNewSkillMode(true); setSkillError(null); }} style={{ padding: "6px 14px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer", alignSelf: "flex-start" }}>
                + New Skill
              </button>
              {skills.length === 0 && <p style={{ color: "#888", fontSize: 13 }}>No skills yet. Create one to make domain knowledge available to the agent.</p>}
              {skills.map((skill) => (
                <div key={skill.slug} style={{ border: "1px solid #e0e0e0", borderRadius: 6, padding: 12, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{skill.name}</div>
                    <div style={{ fontSize: 12, color: "#666", marginTop: 2 }}>{skill.description}</div>
                    <div style={{ fontSize: 11, color: "#aaa", marginTop: 4, fontFamily: "monospace" }}>skills/{skill.slug}.md</div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <button onClick={() => openEditSkill(skill)} style={{ padding: "4px 10px", border: "1px solid #ddd", borderRadius: 4, cursor: "pointer", fontSize: 13 }}>Edit</button>
                    <button onClick={() => deleteSkill(skill.slug)} style={{ padding: "4px 10px", border: "1px solid #ffccc7", borderRadius: 4, cursor: "pointer", color: "#cf1322", fontSize: 13 }}>Delete</button>
                  </div>
                </div>
              ))}
            </>
          )}

          {newSkillMode && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, border: "1px solid #e0e0e0", borderRadius: 6, padding: 16 }}>
              <h4 style={{ margin: 0 }}>New Skill</h4>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Slug (filename, alphanumeric + dashes)
                <input value={newSkill.slug} onChange={(e) => setNewSkill((s) => ({ ...s, slug: e.target.value }))} placeholder="my-skill" style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Name
                <input value={newSkill.name} onChange={(e) => setNewSkill((s) => ({ ...s, name: e.target.value }))} placeholder="My Skill" style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Description (shown to agent in task prompt)
                <input value={newSkill.description} onChange={(e) => setNewSkill((s) => ({ ...s, description: e.target.value }))} placeholder="Short description of what this skill does" style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Content (markdown)
                <textarea value={newSkill.content} onChange={(e) => setNewSkill((s) => ({ ...s, content: e.target.value }))} rows={8} placeholder="# My Skill&#10;&#10;Detailed instructions..." style={{ ...inputStyle, resize: "vertical", fontFamily: "monospace" }} />
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={createSkill} disabled={skillSaving || !newSkill.slug || !newSkill.name} style={{ padding: "6px 14px", background: "#52c41a", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}>
                  {skillSaving ? "Creating..." : "Create Skill"}
                </button>
                <button onClick={() => { setNewSkillMode(false); setSkillError(null); }} style={{ padding: "6px 14px", border: "1px solid #ddd", borderRadius: 4, cursor: "pointer" }}>Cancel</button>
              </div>
            </div>
          )}

          {editingSkill && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, border: "1px solid #e0e0e0", borderRadius: 6, padding: 16 }}>
              <h4 style={{ margin: 0 }}>Edit: {editingSkill.slug}</h4>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Name
                <input value={editingSkill.name} onChange={(e) => setEditingSkill({ ...editingSkill, name: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Description
                <input value={editingSkill.description} onChange={(e) => setEditingSkill({ ...editingSkill, description: e.target.value })} style={inputStyle} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
                Content (markdown)
                <textarea value={editingSkill.content ?? ""} onChange={(e) => setEditingSkill({ ...editingSkill, content: e.target.value })} rows={12} style={{ ...inputStyle, resize: "vertical", fontFamily: "monospace" }} />
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={saveSkill} disabled={skillSaving} style={{ padding: "6px 14px", background: "#0078d4", color: "#fff", border: "none", borderRadius: 4, cursor: "pointer" }}>
                  {skillSaving ? "Saving..." : "Save Skill"}
                </button>
                <button onClick={() => { setEditingSkill(null); setSkillError(null); }} style={{ padding: "6px 14px", border: "1px solid #ddd", borderRadius: 4, cursor: "pointer" }}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
