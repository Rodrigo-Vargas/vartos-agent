import type { Settings } from "../api/settings.js";
import { getAdapter, type RawChatCompletion } from "./adapters.js";

export interface Message {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCallRaw[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

interface ToolCallRaw {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type LlamaChunk =
  | { type: "text_delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call"; id: string; name: string; arguments: unknown }
  | { type: "usage"; prompt_tokens: number; completion_tokens: number; total_tokens: number };

export interface LlamaClient {
  chat(
    messages: Message[],
    tools: ToolDef[],
    settings: Settings
  ): AsyncIterable<LlamaChunk>;
}

// ── OpenAI-compatible provider ───────────────────────────────────────────────

export class OpenAIToolsClient implements LlamaClient {
  async *chat(
    messages: Message[],
    tools: ToolDef[],
    settings: Settings
  ): AsyncIterable<LlamaChunk> {
    const adapter = getAdapter(settings);
    const body = adapter.buildRequest({
      messages,
      tools,
      toolChoice: "auto",
      baseRequest: {
      model: settings.model,
      stream: false,
      temperature: settings.temperature,
      },
    });

    console.log(`[llm-client] Making chat request to ${settings.llamaBaseUrl}/v1/chat/completions`);
    console.log(`[llm-client] Model: ${settings.model}, Tools: ${tools.length}, Messages: ${messages.length}`);

    let res: Response;
    try {
      res = await fetch(`${settings.llamaBaseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.error(`[llm-client] Fetch failed:`, err);
      throw new Error(`LLM request fetch failed: ${err}`);
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => "(unable to read error)");
      console.error(`[llm-client] Request failed with status ${res.status}: ${errorText}`);
      throw new Error(`LLM request failed: ${res.status} ${errorText}`);
    }

    console.log(`[llm-client] Request successful, parsing response`);

    const responseText = await res.text();
    const data = JSON.parse(responseText) as RawChatCompletion;
    const normalized = adapter.parseResponse(data);

    console.log(`[llm-client] Response parsed, processing tool calls`);

    if (normalized.reasoning) {
      yield { type: "reasoning", text: normalized.reasoning };
    }

    if (normalized.content) {
      yield { type: "text_delta", text: normalized.content };
    }

    for (const toolCall of normalized.toolCalls) {
      yield {
        type: "tool_call",
        id: toolCall.id,
        name: toolCall.name,
        arguments: toolCall.arguments,
      };
    }

    if (data.usage) {
      yield {
        type: "usage",
        prompt_tokens: data.usage.prompt_tokens,
        completion_tokens: data.usage.completion_tokens,
        total_tokens: data.usage.total_tokens,
      };
    }
  }
}
