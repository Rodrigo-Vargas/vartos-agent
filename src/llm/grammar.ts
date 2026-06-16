import type { Message, ToolDef, LlamaChunk, LlamaClient } from "./client.js";
import type { Settings } from "../api/settings.js";
import { getAdapter, type RawChatCompletion } from "./adapters.js";

// Grammar-constrained provider — works with /v1/chat/completions endpoint.
// It sends tool definitions through the native tools array, but normalizes prior
// tool exchanges into plain chat turns for templates that reject raw tool roles.

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

function pushChatMessage(chatMessages: ChatMessage[], role: ChatMessage["role"], content: string): void {
  const normalized = content.trim();
  if (!normalized) return;

  const last = chatMessages[chatMessages.length - 1];
  if (last?.role === role) {
    last.content = `${last.content}\n\n${normalized}`;
    return;
  }

  chatMessages.push({ role, content: normalized });
}

function summarizeToolCalls(message: Message): string {
  return (message.content ?? "").trim();
}

function resolveToolName(messages: Message[], toolCallId?: string): string {
  if (!toolCallId) return "unknown_tool";

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const matchingToolCall = message.tool_calls?.find((toolCall) => toolCall.id === toolCallId);
    if (matchingToolCall) return matchingToolCall.function.name;
  }

  return "unknown_tool";
}

export function buildChatMessages(messages: Message[]): ChatMessage[] {
  const chatMessages: ChatMessage[] = [];

  for (const message of messages) {
    if (message.role === "system" || message.role === "user") {
      pushChatMessage(chatMessages, message.role, message.content ?? "");
      continue;
    }

    if (message.role === "assistant") {
      pushChatMessage(chatMessages, "assistant", summarizeToolCalls(message));
      continue;
    }

    const toolName = resolveToolName(messages, message.tool_call_id);
    const toolResult = `Tool result from ${toolName}:\n${message.content ?? ""}`;
    pushChatMessage(chatMessages, "user", toolResult);
  }

  return chatMessages;
}

export class GrammarConstrainedClient implements LlamaClient {
  async *chat(
    messages: Message[],
    tools: ToolDef[],
    settings: Settings
  ): AsyncIterable<LlamaChunk> {
    const chatMessages = buildChatMessages(messages);
    const adapter = getAdapter(settings);
    const body = adapter.buildRequest({
      messages: chatMessages,
      tools,
      toolChoice: "auto",
      baseRequest: {
      model: settings.model,
      stream: false,
      temperature: settings.temperature,
      max_tokens: settings.contextSize,
      },
    });

    console.log(`[llm-grammar] Making completion request to ${settings.llamaBaseUrl}/v1/chat/completions`);
    console.log(`[llm-grammar] Tools: ${tools.length}, Messages: ${messages.length}`);

    let res: Response;
    try {
      res = await fetch(`${settings.llamaBaseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      console.error(`[llm-grammar] Fetch failed:`, err);
      throw new Error(`LLM request fetch failed: ${err}`);
    }

    if (!res.ok) {
      const errorText = await res.text().catch(() => "(unable to read error)");
      console.error(`[llm-grammar] Request failed with status ${res.status}: ${errorText}`);
      throw new Error(`LLM request failed: ${res.status} ${errorText}`);
    }

    console.log(`[llm-grammar] Request successful, parsing response`);

    const responseText = await res.text();
    const data = JSON.parse(responseText) as RawChatCompletion;
    const normalized = adapter.parseResponse(data);

    console.log(`[llm-grammar] Response parsed, extracting tool calls from response`);

    if (normalized.reasoning) {
      yield { type: "reasoning", text: normalized.reasoning };
    }

    if (normalized.content) {
      yield { type: "text_delta", text: normalized.content };
    }

    for (const toolCall of normalized.toolCalls) {
      console.log(`[llm-grammar] Tool call extracted: ${toolCall.name}`);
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
