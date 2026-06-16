import { Router } from "express";
import { readFile, writeFile } from "fs/promises";
import { join } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import type { SelectableToolName } from "../board/parser.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SETTINGS_PATH = join(__dirname, "..", "..", "config", "settings.json");

export interface AgentPhaseConfig {
  defaultTools: SelectableToolName[];
}

export interface AgentToolsConfig {
  planner: AgentPhaseConfig;
  executor: AgentPhaseConfig;
}

export interface Settings {
  llamaBaseUrl: string;
  model: string;
  provider: "openai_tools" | "grammar_constrained";
  toolCallFormat: "native" | "fenced-json" | "tag-based";
  reasoningFormat: "field" | "think-tag" | "none";
  tagConfig: TagConfig | null;
  contextSize: number;
  temperature: number;
  schedulerIntervalMs: number;
  runCommandEnabled: boolean;
  runCommandAllowlist: string[];
  runCommandTimeoutMs: number;
  agentTools: AgentToolsConfig;
}

export interface TagConfig {
  callStart: string;
  callEnd: string;
  perCallStart?: string;
  perCallEnd?: string;
  nameField: string;
  argsField: string;
  multiplePerMessage: boolean;
  argsAreFencedJson: boolean;
}

const DEFAULT_TAG_CONFIG: TagConfig = {
  callStart: "<tool_call>",
  callEnd: "</tool_call>",
  nameField: "name",
  argsField: "arguments",
  multiplePerMessage: true,
  argsAreFencedJson: false,
};

const DEFAULTS: Settings = {
  llamaBaseUrl: "http://localhost:8080",
  model: "local",
  provider: "grammar_constrained",
  toolCallFormat: "native",
  reasoningFormat: "field",
  tagConfig: null,
  contextSize: 4096,
  temperature: 0.2,
  schedulerIntervalMs: 10_000,
  runCommandEnabled: false,
  runCommandAllowlist: ["npm test", "npm run build", "git diff", "git log"],
  runCommandTimeoutMs: 30_000,
  agentTools: {
    planner: { defaultTools: ["read_file", "list_directory", "glob", "grep"] },
    executor: { defaultTools: ["read_file", "write_file", "edit_file", "list_directory", "glob", "grep"] },
  },
};

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await readFile(SETTINGS_PATH, "utf8");
    const parsed = { ...DEFAULTS, ...JSON.parse(raw) } as Settings;
    return {
      ...parsed,
      tagConfig: parsed.tagConfig ? { ...DEFAULT_TAG_CONFIG, ...parsed.tagConfig } : null,
    };
  } catch (err) {
    console.log(`[settings] Using default settings (config file not found or invalid)`);
    return { ...DEFAULTS };
  }
}

export const settingsRouter = Router();

settingsRouter.get("/", async (_req, res) => {
  console.log(`[api-settings] GET /api/settings`);
  const settings = await loadSettings();
  res.json(settings);
});

settingsRouter.put("/", async (req, res) => {
  console.log(`[api-settings] PUT /api/settings`);
  try {
    const current = await loadSettings();
    const updated = { ...current, ...req.body } as Settings;
    await writeFile(SETTINGS_PATH, JSON.stringify(updated, null, 2), "utf8");
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});
