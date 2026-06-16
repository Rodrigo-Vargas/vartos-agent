import type { Message, ToolDef, ToolCall, LlamaChunk } from "../llm/client.js";
import type { AgentEvent } from "../ws/hub.js";
import type { Settings } from "../api/settings.js";
import { OpenAIToolsClient } from "../llm/client.js";
import { GrammarConstrainedClient } from "../llm/grammar.js";
import { executeTool, type ToolContext } from "./tools.js";

export interface LlmCallEntry {
  timestamp: string;
  stage: string;
  step: number;
  messages: Message[];
  response: {
    reasoning: string;
    text: string;
    tool_calls: Array<{ id: string; name: string; arguments: unknown }>;
  };
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  } | null;
}

export class AgentMaxStepsError extends Error {
  constructor() {
    super("Agent exceeded maximum steps");
    this.name = "AgentMaxStepsError";
  }
}

export interface RunAgentOptions {
  systemPrompt: string;
  messages: Message[];
  tools: ToolDef[];
  settings: Settings;
  toolContext?: ToolContext;
  onEvent: (e: AgentEvent) => void;
  onLlmCall?: (entry: LlmCallEntry) => void;
  stage?: string;
  maxSteps?: number;
  /** Optional LLM client override — used in tests to inject mock clients. */
  client?: LlamaClient;
}

export interface RunAgentResult {
  finalText: string;
  history: Message[];
}

// Shared semaphore so chat and scheduler don't overlap llama.cpp
let llmBusy = false;

async function acquireLlm(): Promise<void> {
  while (llmBusy) {
    await new Promise((r) => setTimeout(r, 200));
  }
  console.log(`[orchestrator] Acquired LLM lock`);
  llmBusy = true;
}

function releaseLlm(): void {
  console.log(`[orchestrator] Released LLM lock`);
  llmBusy = false;
}

function removePlannerBookkeeping(content: string): string {
  return content
    .replace(/(?:^|\n)Tool calls requested:\s*(?:\n- .*)*/gi, "")
    .replace(/```json\s*[\s\S]*?```/gi, "")
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function sanitizeAssistantTurn(
  stage: string,
  assistantText: string,
  calls: ToolCall[],
  tools: ToolDef[]
): Message {
  const allowedToolNames = new Set(tools.map((tool) => tool.name));
  const validCalls = calls.filter((call) => allowedToolNames.has(call.name));
  const filteredCalls = stage === "planning" ? validCalls.slice(0, 1) : validCalls;
  const sanitizedContent = stage === "planning"
    ? filteredCalls.length > 0
      ? ""
      : (() => {
          const cleaned = removePlannerBookkeeping(assistantText);
          return /^##?\s+plan\b/i.test(cleaned) ? "" : cleaned;
        })()
    : filteredCalls.length > 0
      ? ""
      : assistantText;

  return {
    role: "assistant",
    content: sanitizedContent,
    tool_calls:
      filteredCalls.length > 0
        ? filteredCalls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          }))
        : undefined,
  };
}

export async function runAgent(opts: RunAgentOptions): Promise<RunAgentResult> {
  const { systemPrompt, tools, settings, onEvent, onLlmCall, stage = "unknown", maxSteps = 25 } = opts;
  console.log(`[orchestrator] Starting agent with ${tools.length} tools, max steps: ${maxSteps}`);
  const history: Message[] = [...opts.messages];
  const sysMsg: Message = { role: "system", content: systemPrompt };

  const client =
    opts.client ??
    (settings.provider === "openai_tools"
      ? new OpenAIToolsClient()
      : new GrammarConstrainedClient());

  console.log(`[orchestrator] Using provider: ${settings.provider}`);

  for (let step = 0; step < maxSteps; step++) {
    console.log(`[orchestrator] Step ${step + 1}/${maxSteps}`);
    await acquireLlm();

    let assistantText = "";
    let assistantReasoning = "";
    const calls: ToolCall[] = [];
    let stepUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;
    const messagesForThisStep: Message[] = [sysMsg, ...history];

    try {
      const stream: AsyncIterable<LlamaChunk> = client.chat(
        messagesForThisStep,
        tools,
        settings
      );

      for await (const chunk of stream) {
        if (chunk.type === "reasoning") {
          assistantReasoning += chunk.text;
        } else if (chunk.type === "text_delta") {
          assistantText += chunk.text;
          onEvent({ type: "token", text: chunk.text });
        } else if (chunk.type === "tool_call") {
          calls.push({ id: chunk.id, name: chunk.name, arguments: chunk.arguments });
        } else if (chunk.type === "usage") {
          stepUsage = {
            prompt_tokens: chunk.prompt_tokens,
            completion_tokens: chunk.completion_tokens,
            total_tokens: chunk.total_tokens,
          };
          onEvent({ type: "token_usage", prompt_tokens: chunk.prompt_tokens, completion_tokens: chunk.completion_tokens, total_tokens: chunk.total_tokens });
        }
      }
    } finally {
      releaseLlm();
    }

    if (onLlmCall) {
      onLlmCall({
        timestamp: new Date().toISOString(),
        stage,
        step,
        messages: messagesForThisStep,
        response: {
          reasoning: assistantReasoning,
          text: assistantText,
          tool_calls: calls.map((c) => ({ id: c.id, name: c.name, arguments: c.arguments })),
        },
        usage: stepUsage,
      });
    }

    const assistantMessage = sanitizeAssistantTurn(stage, assistantText, calls, tools);
    history.push(assistantMessage);

    const validToolCallIds = new Set(assistantMessage.tool_calls?.map((call) => call.id) ?? []);
    const executableCalls = calls.filter((call) => validToolCallIds.has(call.id));

    if (executableCalls.length === 0) {
      console.log(`[orchestrator] Agent finished without tool calls`);
      return { finalText: assistantText, history };
    }

    console.log(`[orchestrator] Processing ${executableCalls.length} tool call(s)`);
    for (const call of executableCalls) {
      console.log(`[orchestrator] Executing tool: ${call.name}`);
      onEvent({ type: "tool_call", name: call.name, arguments: call.arguments });
      try {
        const result = await executeTool(call, opts.toolContext ?? {});
        console.log(`[orchestrator] Tool ${call.name} completed successfully`);
        onEvent({ type: "tool_result", name: call.name, result });
        history.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(result),
        });
      } catch (err) {
        console.error(`[orchestrator] Tool ${call.name} failed:`, err);
        history.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify({ error: String(err) }),
        });
      }
      if (opts.toolContext?.stopRequested?.value) {
        console.log(`[orchestrator] Stop requested by tool, ending agent loop`);
        return { finalText: assistantText, history };
      }
    }
  }

  console.error(`[orchestrator] Agent exceeded maximum steps (${maxSteps})`);
  throw new AgentMaxStepsError();
}
