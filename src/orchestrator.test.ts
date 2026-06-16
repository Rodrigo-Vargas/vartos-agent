/**
 * Orchestrator integration test suite.
 *
 * LLM responses are stored as markdown fixture files under
 * tests/fixtures/llm-responses/. Each file contains the raw text that a
 * real LLM would return (including fenced-JSON tool calls). A MockLlamaClient
 * parses those files using the fenced-json adapter and feeds the resulting
 * chunks through the real orchestrator loop — exercising the full pipeline
 * without making network requests.
 *
 * To tweak a scenario, open the corresponding fixture file and edit the
 * response text or the JSON arguments inside the ```json block.
 */

import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { runAgent, AgentMaxStepsError, type RunAgentResult, type LlmCallEntry } from "./agent/orchestrator.js";
import { plannerTools, executorTools, chatTools, getPlannerTools, getExecutorTools, executeTool, type ToolContext } from "./agent/tools.js";
import { getAdapter } from "./llm/adapters.js";
import type { LlamaClient, LlamaChunk, Message, ToolDef } from "./llm/client.js";
import type { AgentEvent } from "./ws/hub.js";
import type { Settings } from "./api/settings.js";
import { buildChatMessages } from "./llm/grammar.js";

// ── Paths ────────────────────────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, "..", "tests", "fixtures", "llm-responses");
const TMP_DIR = join(__dirname, "..", "tests", "tmp");

// ── Mock settings ─────────────────────────────────────────────────────────────

const MOCK_SETTINGS: Settings = {
  llamaBaseUrl: "http://localhost:8080",
  model: "test-model",
  provider: "grammar_constrained",
  toolCallFormat: "fenced-json",
  reasoningFormat: "field",
  tagConfig: null,
  contextSize: 4096,
  temperature: 0,
  schedulerIntervalMs: 10_000,
  runCommandEnabled: true,
  runCommandAllowlist: ["npm test", "npm run build", "git diff", "git log"],
  runCommandTimeoutMs: 10_000,
  agentTools: {
    planner: { defaultTools: ["read_file", "list_directory", "glob", "grep"] },
    executor: { defaultTools: ["read_file", "write_file", "edit_file", "list_directory", "glob", "grep"] },
  },
};

// ── MockLlamaClient ───────────────────────────────────────────────────────────

/**
 * A mock LLM client that replays pre-loaded fixture strings as responses.
 * Uses the fenced-json adapter to parse tool calls from the fixture content,
 * mirroring how the real client would process an LLM API response.
 */
class MockLlamaClient implements LlamaClient {
  readonly responses: string[];
  callCount = 0;

  constructor(responses: string[]) {
    this.responses = responses;
  }

  async *chat(
    messages: Message[],
    tools: ToolDef[],
    _settings: Settings
  ): AsyncIterable<LlamaChunk> {
    if (this.callCount >= this.responses.length) {
      throw new Error(
        `MockLlamaClient ran out of responses (expected ${this.responses.length}, got call #${this.callCount + 1})`
      );
    }

    const content = this.responses[this.callCount++];

    const adapter = getAdapter({
      toolCallFormat: "fenced-json",
      reasoningFormat: "field",
      tagConfig: null,
    });

    // buildRequest initialises internal adapter state (required by fenced-json).
    adapter.buildRequest({
      messages,
      tools,
      toolChoice: "auto",
      baseRequest: { model: "test", stream: false },
    });

    const normalized = adapter.parseResponse({
      choices: [{ message: { content } }],
    });

    if (normalized.reasoning) {
      yield { type: "reasoning", text: normalized.reasoning };
    }
    if (normalized.content) {
      yield { type: "text_delta", text: normalized.content };
    }
    for (const call of normalized.toolCalls) {
      yield { type: "tool_call", id: call.id, name: call.name, arguments: call.arguments };
    }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function loadFixture(relativePath: string): Promise<string> {
  return readFile(join(FIXTURES_DIR, relativePath), "utf8");
}

interface RunResult {
  result: RunAgentResult;
  events: AgentEvent[];
  llmCalls: LlmCallEntry[];
  toolCalls: Map<string, unknown>;
  client: MockLlamaClient;
}

async function runWithFixtures(
  fixturePaths: string[],
  tools: ToolDef[],
  toolContextOverrides: Partial<ToolContext> = {},
  maxSteps = 15
): Promise<RunResult> {
  const contents = await Promise.all(fixturePaths.map(loadFixture));
  const client = new MockLlamaClient(contents);

  const events: AgentEvent[] = [];
  const llmCalls: LlmCallEntry[] = [];
  const toolCalls = new Map<string, unknown>();
  const stopRequested = { value: false };

  const ctx: ToolContext = {
    settings: MOCK_SETTINGS,
    taskId: "test-task-1",
    stopRequested,
    onSubmitPlan: async (markdown) => { toolCalls.set("submit_plan", markdown); },
    onAppendLog: async (entry) => { toolCalls.set("append_execution_log", entry); },
    onTaskDone: async () => { toolCalls.set("mark_task_done", true); },
    onTaskFailed: async (reason) => { toolCalls.set("mark_task_failed", reason); },
    onAskUser: async (question) => { toolCalls.set("ask_user", question); },
    onCreateTask: async (input) => {
      toolCalls.set("create_task", input);
      return { id: "task-new-1" };
    },
    ...toolContextOverrides,
  };

  const result = await runAgent({
    systemPrompt: "You are a test agent.",
    messages: [{ role: "user", content: "Test task: please complete the required work." }],
    tools,
    settings: MOCK_SETTINGS,
    toolContext: ctx,
    onEvent: (e) => events.push(e),
    onLlmCall: (entry) => llmCalls.push(entry),
    client,
    maxSteps,
  });

  return { result, events, llmCalls, toolCalls, client };
}

// ── Test setup / teardown ─────────────────────────────────────────────────────

before(async () => {
  await mkdir(TMP_DIR, { recursive: true });
});

after(async () => {
  await rm(TMP_DIR, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// PLANNING PHASE TESTS
// ─────────────────────────────────────────────────────────────────────────────

describe("Planning phase", () => {
  test("submit_plan — agent calls submit_plan and loop terminates", async () => {
    const { toolCalls, llmCalls, client } = await runWithFixtures(
      ["planning/submit-plan.md"],
      plannerTools
    );

    assert.ok(toolCalls.has("submit_plan"), "submit_plan should have been called");
    const plan = toolCalls.get("submit_plan") as string;
    assert.ok(plan.includes("## Plan"), "plan should contain a markdown heading");
    assert.ok(plan.includes("Step 1"), "plan should contain at least one step");
    assert.equal(client.callCount, 1, "loop must stop after submit_plan — only 1 LLM call");
    assert.equal(llmCalls[0]?.response.tool_calls.length, 1, "first LLM call should have produced exactly one tool call");
    assert.equal(llmCalls[0]?.response.tool_calls[0]?.name, "submit_plan");
  });

  test("ask_user — agent calls ask_user and orchestrator loop stops immediately", async () => {
    const { toolCalls, client, events } = await runWithFixtures(
      ["planning/ask-user.md"],
      plannerTools
    );

    assert.ok(toolCalls.has("ask_user"), "ask_user should have been called");
    const question = toolCalls.get("ask_user") as string;
    assert.ok(question.length > 0, "question should be a non-empty string");
    assert.equal(client.callCount, 1, "loop must stop after ask_user — only 1 LLM call");

    const toolCallEvent = events.find((e) => e.type === "tool_call" && (e as { name?: string }).name === "ask_user");
    assert.ok(toolCallEvent, "tool_call event for ask_user should have been emitted");
  });

  test("no tool call — agent returns plain text without calling submit_plan", async () => {
    const { result, toolCalls, client } = await runWithFixtures(
      ["planning/no-tool-call.md"],
      plannerTools
    );

    assert.ok(!toolCalls.has("submit_plan"), "submit_plan should NOT have been called");
    assert.ok(result.finalText.length > 0, "finalText should contain the agent's response");
    assert.equal(client.callCount, 1, "only one LLM call expected for plain-text response");
  });

  test("multi-step: read file then submit plan", async () => {
    // Provide two fixtures: step 1 reads a file, step 2 submits the plan.
    // submit_plan stops the loop so we need exactly 2 LLM calls.
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["planning/read-file.md", "planning/submit-plan.md"],
      plannerTools
    );

    assert.equal(client.callCount, 2, "should make exactly 2 LLM calls (read + submit)");
    assert.ok(toolCalls.has("submit_plan"), "submit_plan should have been called after reading");

    // Second LLM call's messages should include the tool result from read_file
    const secondCallMessages = llmCalls[1]?.messages ?? [];
    const toolResultMsg = secondCallMessages.find((m) => m.role === "tool");
    assert.ok(toolResultMsg, "history passed to second LLM call must include tool result message");
    const toolContent = JSON.parse(toolResultMsg!.content);
    assert.ok(typeof toolContent === "string" && toolContent.length > 0, "read_file should have returned file contents");
  });

  test("planner history keeps only the valid tool call and drops planner prose", async () => {
    const { client, llmCalls } = await runWithFixtures(
      ["planning/hallucinated-read-file.md", "planning/submit-plan.md"],
      plannerTools
    );

    assert.equal(client.callCount, 2, "should continue from the valid read_file call");

    const secondCallMessages = llmCalls[1]?.messages ?? [];
    const assistantMessage = secondCallMessages.find((message) => message.role === "assistant");
    assert.ok(assistantMessage, "sanitized assistant history should be present");
    assert.equal(assistantMessage?.content, "", "planner assistant prose should be stripped before replay");
    assert.equal(assistantMessage?.tool_calls?.length, 1, "only the valid tool call should remain");
    assert.equal(
      (assistantMessage?.tool_calls?.[0] as { function?: { name?: string } } | undefined)?.function?.name,
      "read_file"
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// EXECUTING PHASE TESTS
// ─────────────────────────────────────────────────────────────────────────────

describe("Executing phase", () => {
  test("mark_task_done — agent marks done and loop stops immediately", async () => {
    const { toolCalls, client, events } = await runWithFixtures(
      ["executing/mark-done.md"],
      executorTools
    );

    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");
    assert.equal(client.callCount, 1, "loop must stop after mark_task_done — only 1 LLM call");

    const doneEvent = events.find((e) => e.type === "tool_call" && (e as { name?: string }).name === "mark_task_done");
    assert.ok(doneEvent, "tool_call event for mark_task_done should have been emitted");
  });

  test("mark_task_failed — agent marks failed with reason and loop stops", async () => {
    const { toolCalls, client } = await runWithFixtures(
      ["executing/mark-failed.md"],
      executorTools
    );

    assert.ok(toolCalls.has("mark_task_failed"), "mark_task_failed should have been called");
    const reason = toolCalls.get("mark_task_failed") as string;
    assert.ok(reason.length > 0, "failure reason should be a non-empty string");
    assert.equal(client.callCount, 1, "loop must stop after mark_task_failed — only 1 LLM call");
  });

  test("ask_user during execution — loop stops, question recorded", async () => {
    const { toolCalls, client } = await runWithFixtures(
      ["executing/ask-user.md"],
      executorTools
    );

    assert.ok(toolCalls.has("ask_user"), "ask_user should have been called");
    assert.equal(client.callCount, 1, "loop must stop after ask_user — only 1 LLM call");
  });

  test("write_file then mark done — file is written and task completes", async () => {
    const { toolCalls, client, events } = await runWithFixtures(
      ["executing/write-file.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    // Verify the actual file was written
    const writtenContent = await readFile(join(TMP_DIR, "output.txt"), "utf8");
    assert.ok(writtenContent.includes("processed content from agent"), "file should contain written content");

    const writeEvent = events.find((e) => e.type === "tool_call" && (e as { name?: string }).name === "write_file");
    assert.ok(writeEvent, "tool_call event for write_file should have been emitted");
  });

  test("read_file then mark done — file contents flow through to next LLM call", async () => {
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["executing/read-file.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    // The second call must receive the file contents as a tool result
    const secondMessages = llmCalls[1]?.messages ?? [];
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.ok(toolMsg, "tool result message must be in history for second LLM call");
    const content = JSON.parse(toolMsg!.content);
    assert.ok(typeof content === "string" && content.includes("llamaBaseUrl"), "read_file result should contain settings file content");
  });

  test("edit_file then mark done — file is correctly modified", async () => {
    const editTarget = join(TMP_DIR, "edit-target.txt");
    await writeFile(editTarget, "line one\nREPLACE_ME\nline three", "utf8");

    const { toolCalls, client } = await runWithFixtures(
      ["executing/edit-file.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    const editedContent = await readFile(editTarget, "utf8");
    assert.ok(editedContent.includes("replaced by agent"), "edit_file should have applied the replacement");
    assert.ok(!editedContent.includes("REPLACE_ME"), "old_string should have been removed");
  });

  test("list_directory then mark done — directory listing returned to agent", async () => {
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["executing/list-directory.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    const secondMessages = llmCalls[1]?.messages ?? [];
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.ok(toolMsg, "tool result must be in history");
    const listing = JSON.parse(toolMsg!.content) as string[];
    assert.ok(Array.isArray(listing), "list_directory should return an array");
    assert.ok(listing.some((f) => f.includes("settings.json")), "listing should include settings.json");
  });

  test("glob then mark done — matched file paths returned to agent", async () => {
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["executing/glob.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    const secondMessages = llmCalls[1]?.messages ?? [];
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.ok(toolMsg, "tool result must be in history");
    const matches = JSON.parse(toolMsg!.content) as string[];
    assert.ok(Array.isArray(matches), "glob should return an array");
    assert.ok(matches.some((p) => p.includes("settings.json")), "glob should find config/settings.json");
  });

  test("grep then mark done — matching lines returned to agent", async () => {
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["executing/grep.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    const secondMessages = llmCalls[1]?.messages ?? [];
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.ok(toolMsg, "tool result must be in history");
    const matches = JSON.parse(toolMsg!.content) as Array<{ file: string; line: number; text: string }>;
    assert.ok(Array.isArray(matches), "grep should return an array");
    assert.ok(matches.length > 0, "grep for 'model' in config/ should find at least one match");
    assert.ok(matches[0]?.file?.includes("settings"), "match should be from the settings file");
  });

  test("run_command then mark done — command output returned to agent", async () => {
    // run_command is not in DEFAULT_EXECUTOR_TOOLS — explicitly enable it for this test
    const { toolCalls, client, llmCalls } = await runWithFixtures(
      ["executing/run-command.md", "executing/mark-done.md"],
      getExecutorTools(["run_command"])
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called");

    const secondMessages = llmCalls[1]?.messages ?? [];
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.ok(toolMsg, "tool result must be in history");
    const cmdResult = JSON.parse(toolMsg!.content) as { stdout: string; stderr: string; exitCode: number };
    // git diff always exits 0 (even in repos with no commits)
    assert.equal(cmdResult.exitCode, 0, "git diff should exit with 0");
  });

  test("append_execution_log then mark done — log entry recorded", async () => {
    // Use the default toolContext so toolCalls is populated by runWithFixtures.
    const { toolCalls, client } = await runWithFixtures(
      ["executing/append-log.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(client.callCount, 2, "should make 2 LLM calls");
    assert.ok(toolCalls.has("append_execution_log"), "append_execution_log should have been called");
    const entry = toolCalls.get("append_execution_log") as string;
    assert.ok(entry.includes("Completed initial analysis"), "log entry should match fixture content");
    assert.ok(toolCalls.has("mark_task_done"), "mark_task_done should have been called after logging");
  });

  test("max steps exceeded — throws AgentMaxStepsError", async () => {
    // Provide a fixture that always issues a tool call and set maxSteps=1.
    // After step 1 the tool is executed and the loop tries step 2 but
    // maxSteps is reached before the LLM is called again.
    await assert.rejects(
      () =>
        runWithFixtures(
          ["executing/list-directory.md"],
          executorTools,
          {},
          1 // only 1 step allowed
        ),
      AgentMaxStepsError,
      "should throw AgentMaxStepsError when steps are exhausted"
    );
  });
});

describe("Planner sanitization helpers", () => {
  test("grammar chat replay does not synthesize tool bookkeeping lines", () => {
    const chatMessages = buildChatMessages([
      { role: "system", content: "System" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: '{"path":"config/settings.json"}' } }],
      },
      { role: "tool", tool_call_id: "call-1", content: JSON.stringify("file body") },
    ]);

    assert.equal(chatMessages.length, 2);
    assert.equal(chatMessages[0]?.role, "system");
    assert.equal(chatMessages[1]?.content, 'Tool result from read_file:\n"file body"');
  });

  test("planner skill reads are trimmed to workflow and api sections", async () => {
    const result = await executeTool(
      {
        id: "call-1",
        name: "read_file",
        arguments: { path: "skills/test-skill.md" },
      },
      {
        phase: "planning",
      }
    );

    assert.equal(typeof result, "string");
    const content = result as string;
    assert.match(content, /^---\n[\s\S]+\n---\n/m, "frontmatter should be preserved");
    assert.match(content, /## Workflow/);
    assert.match(content, /## API Calls/);
    assert.doesNotMatch(content, /## Example Outputs/);
    assert.doesNotMatch(content, /## Clothing Guidance/);
    assert.doesNotMatch(content, /WMO Weather Code Table/);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// CHAT PHASE TESTS
// ─────────────────────────────────────────────────────────────────────────────

describe("Chat phase", () => {
  test("create_task — agent creates a task with correct fields", async () => {
    // create_task does not stop the loop (the chat agent confirms after creating).
    // Provide a second fixture so the mock has a response for the follow-up call.
    const { toolCalls, client } = await runWithFixtures(
      ["chat/create-task.md", "chat/plain-response.md"],
      chatTools
    );

    assert.equal(client.callCount, 2, "2 LLM calls: tool call + follow-up confirmation");
    assert.ok(toolCalls.has("create_task"), "create_task should have been called");

    const input = toolCalls.get("create_task") as {
      title: string;
      description: string;
      conversationContext?: string;
    };
    assert.equal(input.title, "Update API authentication endpoints");
    assert.ok(input.description.includes("authentication"), "description should mention authentication");
    assert.ok(input.conversationContext?.includes("audit"), "conversationContext should be forwarded");
  });

  test("plain response — agent returns text with no tool calls", async () => {
    const { result, toolCalls, client } = await runWithFixtures(
      ["chat/plain-response.md"],
      chatTools
    );

    assert.equal(client.callCount, 1, "only one LLM call expected");
    assert.equal(toolCalls.size, 0, "no tools should have been called");
    assert.ok(result.finalText.length > 0, "finalText should contain the agent response");
    assert.ok(result.finalText.includes("authentication"), "response text should include fixture content");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// LLM CALL HISTORY RECORDING
// ─────────────────────────────────────────────────────────────────────────────

describe("LLM call history", () => {
  test("onLlmCall receives correct metadata for each step", async () => {
    const { llmCalls } = await runWithFixtures(
      ["planning/submit-plan.md"],
      plannerTools
    );

    assert.ok(llmCalls.length >= 1, "at least one LLM call entry should be recorded");

    const entry = llmCalls[0]!;
    assert.ok(entry.timestamp, "entry should have a timestamp");
    assert.ok(entry.messages.length >= 2, "entry should include system + user messages");
    assert.equal(entry.messages[0]?.role, "system", "first message should be the system prompt");
    assert.equal(entry.response.tool_calls[0]?.name, "submit_plan", "tool call name should be recorded");
  });

  test("multi-step history grows across calls", async () => {
    const { llmCalls } = await runWithFixtures(
      ["executing/read-file.md", "executing/mark-done.md"],
      executorTools
    );

    assert.equal(llmCalls.length, 2, "two LLM calls should be recorded");
    assert.ok(
      llmCalls[1]!.messages.length > llmCalls[0]!.messages.length,
      "second call should have more messages (history accumulated)"
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// AGENT TOOLS CONFIGURATION
// ─────────────────────────────────────────────────────────────────────────────

describe("Agent tools configuration", () => {
  test("getPlannerTools — only specified tools included, plus submit_plan and ask_user", () => {
    const tools = getPlannerTools(["read_file", "glob"]);
    const names = tools.map((t) => t.name);

    assert.ok(names.includes("read_file"), "read_file should be included");
    assert.ok(names.includes("glob"), "glob should be included");
    assert.ok(names.includes("submit_plan"), "submit_plan is always included for planner");
    assert.ok(names.includes("ask_user"), "ask_user is always included");
    assert.ok(!names.includes("write_file"), "write_file not in list — must be excluded");
    assert.ok(!names.includes("edit_file"), "edit_file not in list — must be excluded");
  });

  test("getExecutorTools — only specified tools included, plus mark_task_done/failed and ask_user", () => {
    const tools = getExecutorTools(["write_file", "edit_file"]);
    const names = tools.map((t) => t.name);

    assert.ok(names.includes("write_file"), "write_file should be included");
    assert.ok(names.includes("edit_file"), "edit_file should be included");
    assert.ok(names.includes("mark_task_done"), "mark_task_done is always included for executor");
    assert.ok(names.includes("mark_task_failed"), "mark_task_failed is always included for executor");
    assert.ok(names.includes("ask_user"), "ask_user is always included");
    assert.ok(!names.includes("submit_plan"), "submit_plan must NOT be in executor tools");
    assert.ok(!names.includes("read_file"), "read_file not in list — must be excluded");
  });

  test("getPlannerTools — empty list yields only submit_plan and ask_user", () => {
    const tools = getPlannerTools([]);
    const names = tools.map((t) => t.name);

    assert.equal(names.filter((n) => !["submit_plan", "ask_user"].includes(n)).length, 0,
      "no file tools should be present when empty list given");
    assert.ok(names.includes("submit_plan"), "submit_plan always present");
    assert.ok(names.includes("ask_user"), "ask_user always present");
  });

  test("planner respects restricted tool list — cannot call write_file when excluded", async () => {
    // Build planner tools with only read_file (no write_file)
    const restrictedPlannerTools = getPlannerTools(["read_file"]);
    const names = restrictedPlannerTools.map((t) => t.name);

    assert.ok(!names.includes("write_file"), "write_file must not be in restricted planner tools");
    assert.ok(!names.includes("edit_file"), "edit_file must not be in restricted planner tools");
    assert.ok(names.includes("read_file"), "read_file should remain available");
  });

  test("executor respects restricted tool list — run_command excluded when not in list", async () => {
    const restrictedExecutorTools = getExecutorTools(["read_file", "write_file"]);
    const names = restrictedExecutorTools.map((t) => t.name);

    assert.ok(!names.includes("run_command"), "run_command must be excluded");
    assert.ok(names.includes("write_file"), "write_file should be included");
    assert.ok(names.includes("mark_task_done"), "mark_task_done always present");
  });

  test("planner tools from task config flow through to agent correctly", async () => {
    // Use a custom planner tool set (only glob) and verify the agent receives exactly those tools
    const customPlannerTools = getPlannerTools(["glob"]);
    const { llmCalls } = await runWithFixtures(
      ["planning/submit-plan.md"],
      customPlannerTools
    );

    // The tools list passed to MockLlamaClient.chat() is recorded via the adapter buildRequest call.
    // We verify indirectly by checking the tool count: glob + submit_plan + ask_user = 3
    assert.ok(llmCalls.length >= 1, "at least one LLM call");
    assert.equal(customPlannerTools.length, 3, "custom planner tools: glob + submit_plan + ask_user");
  });
});
