import { randomUUID } from "crypto";
import type { Settings, TagConfig } from "../api/settings.js";

export interface AdapterMessage {
  role: string;
  content: string;
  tool_calls?: unknown;
  tool_call_id?: string;
  name?: string;
}

export interface AdapterToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

interface RawToolCall {
  index?: number;
  id?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface RawChatCompletionMessage {
  content?: string | null;
  reasoning_content?: string | null;
  tool_calls?: RawToolCall[];
}

export interface RawChatCompletion {
  choices?: Array<{
    message?: RawChatCompletionMessage;
    finish_reason?: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface NormalizedResponse {
  content: string;
  reasoning: string | null;
  toolCalls: Array<{
    id: string;
    name: string;
    arguments: Record<string, unknown>;
  }>;
}

export interface ToolCallAdapter {
  name: string;
  buildRequest(params: {
    messages: AdapterMessage[];
    tools: AdapterToolDefinition[];
    toolChoice: string;
    baseRequest: Record<string, unknown>;
  }): Record<string, unknown>;
  parseResponse(raw: RawChatCompletion): NormalizedResponse;
}

const THINK_TAG_REGEX = /<think>([\s\S]*?)<\/think>/gi;
const FENCED_BLOCK_REGEX = /```([a-zA-Z0-9_-]+)?\s*\n?([\s\S]*?)```/g;

type ReasoningFormat = Settings["reasoningFormat"];
type ToolCallFormat = Settings["toolCallFormat"];

type ToolCallAdapterFactory = ToolCallAdapter | ((settings: Pick<Settings, "reasoningFormat" | "tagConfig">) => ToolCallAdapter);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripFence(value: string): string {
  const match = value.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : value.trim();
}

function parseLooseJson(value: string): unknown {
  const trimmed = stripFence(value);
  const candidates = [
    trimmed,
    trimmed.replace(/,(\s*[}\]])/g, "$1"),
  ];

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next relaxed variant.
    }
  }

  return null;
}

function normalizeArguments(value: unknown): Record<string, unknown> {
  if (isRecord(value)) return value;

  if (typeof value === "string" && value.trim()) {
    const parsed = parseLooseJson(value);
    if (isRecord(parsed)) return parsed;
  }

  return {};
}

function parseToolArguments(value?: string): Record<string, unknown> {
  if (!value?.trim()) return {};
  return normalizeArguments(value);
}

function flattenParamType(schema: unknown): string {
  if (!isRecord(schema)) return "unknown";

  const typeValue = schema.type;
  if (Array.isArray(typeValue)) {
    return typeValue.filter((entry): entry is string => typeof entry === "string").join(" | ") || "unknown";
  }

  if (typeof typeValue === "string") {
    return typeValue;
  }

  const enumValue = schema.enum;
  if (Array.isArray(enumValue) && enumValue.length > 0) {
    return enumValue.map((entry) => JSON.stringify(entry)).join(" | ");
  }

  return "unknown";
}

function flattenToolParameters(tool: AdapterToolDefinition): string {
  const properties = isRecord(tool.parameters.properties) ? tool.parameters.properties : {};
  const required = new Set(
    Array.isArray(tool.parameters.required)
      ? tool.parameters.required.filter((entry): entry is string => typeof entry === "string")
      : []
  );

  const parts = Object.entries(properties).map(([name, schema]) => {
    const suffix = required.has(name) ? "" : "?";
    return `${name}${suffix}: ${flattenParamType(schema)}`;
  });

  return `(${parts.join(", ")})`;
}

function renderToolCatalog(tools: AdapterToolDefinition[]): string {
  if (tools.length === 0) return "- No tools available";

  return tools
    .map((tool) => `- ${tool.name}${flattenToolParameters(tool)} - ${tool.description}`)
    .join("\n");
}

function appendSystemInstruction(messages: AdapterMessage[], instruction: string): AdapterMessage[] {
  if (!instruction.trim()) return messages.map((message) => ({ ...message }));

  const cloned = messages.map((message) => ({ ...message }));
  const systemIndex = cloned.findIndex((message) => message.role === "system");

  if (systemIndex >= 0) {
    const current = cloned[systemIndex];
    cloned[systemIndex] = {
      ...current,
      content: `${current.content.trim()}\n\n${instruction}`.trim(),
    };
    return cloned;
  }

  return [{ role: "system", content: instruction }, ...cloned];
}

function buildFencedJsonInstruction(tools: AdapterToolDefinition[]): string {
  return [
    "## Available Tools",
    "",
    "To call a tool, respond with a single fenced JSON code block:",
    "",
    "```json",
    '{"tool": "", "arguments": {}}',
    "```",
    "",
    "If no tool call is needed, respond normally with no JSON block.",
    "",
    renderToolCatalog(tools),
  ].join("\n");
}

function buildTagInstruction(tools: AdapterToolDefinition[], tagConfig: TagConfig): string {
  const argsPayload = tagConfig.argsAreFencedJson
    ? `"${tagConfig.argsField}": ` + JSON.stringify("```json\n{ ... }\n```")
    : `"${tagConfig.argsField}": {}`;

  return [
    "## Available Tools",
    "",
    "To call a tool, respond with a single tagged block:",
    "",
    tagConfig.callStart,
    `{\n  "${tagConfig.nameField}": "",\n  ${argsPayload}\n}`,
    tagConfig.callEnd,
    "",
    "If no tool call is needed, respond normally with no tagged block.",
    "",
    renderToolCatalog(tools),
  ].join("\n");
}

function resolveReasoning(message: RawChatCompletionMessage | undefined, reasoningFormat: ReasoningFormat): {
  reasoning: string | null;
  content: string;
} {
  const rawContent = message?.content ?? "";

  if (reasoningFormat === "field") {
    const reasoning = typeof message?.reasoning_content === "string" && message.reasoning_content.trim()
      ? message.reasoning_content
      : null;
    return { reasoning, content: rawContent.trim() };
  }

  if (reasoningFormat === "think-tag") {
    const fragments: string[] = [];
    let match: RegExpExecArray | null;
    THINK_TAG_REGEX.lastIndex = 0;
    while ((match = THINK_TAG_REGEX.exec(rawContent)) !== null) {
      const fragment = match[1].trim();
      if (fragment) fragments.push(fragment);
    }

    const content = rawContent.replace(THINK_TAG_REGEX, "").trim();
    return { reasoning: fragments.length > 0 ? fragments.join("\n\n") : null, content };
  }

  return { reasoning: null, content: rawContent.trim() };
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\n{3,}/g, "\n\n").trim();
}

function buildNativeToolPayload(tools: AdapterToolDefinition[]): Array<Record<string, unknown>> {
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function extractDelimitedSegments(content: string, start: string, end: string, multiple: boolean): Array<{
  fullMatch: string;
  inner: string;
  startIndex: number;
  endIndex: number;
}> {
  if (!start || !end) return [];

  const regex = new RegExp(`${escapeRegExp(start)}([\\s\\S]*?)${escapeRegExp(end)}`, "g");
  const segments: Array<{ fullMatch: string; inner: string; startIndex: number; endIndex: number }> = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    segments.push({
      fullMatch: match[0],
      inner: match[1].trim(),
      startIndex: match.index,
      endIndex: match.index + match[0].length,
    });
    if (!multiple) break;
  }

  return segments;
}

function removeRanges(content: string, ranges: Array<{ startIndex: number; endIndex: number }>): string {
  const sorted = [...ranges].sort((left, right) => right.startIndex - left.startIndex);
  let next = content;
  for (const range of sorted) {
    next = `${next.slice(0, range.startIndex)}${next.slice(range.endIndex)}`;
  }
  return normalizeWhitespace(next);
}

function createNativeAdapter(reasoningFormat: ReasoningFormat): ToolCallAdapter {
  return {
    name: "native",
    buildRequest({ messages, tools, toolChoice, baseRequest }) {
      return {
        ...baseRequest,
        messages,
        tools: buildNativeToolPayload(tools),
        tool_choice: tools.length > 0 ? toolChoice : undefined,
      };
    },
    parseResponse(raw) {
      const message = raw.choices?.[0]?.message;
      const { reasoning, content } = resolveReasoning(message, reasoningFormat);

      return {
        content,
        reasoning,
        toolCalls: (message?.tool_calls ?? []).map((toolCall, index) => ({
          id: toolCall.id ?? `call-${index}`,
          name: toolCall.function?.name ?? "",
          arguments: parseToolArguments(toolCall.function?.arguments),
        })).filter((toolCall) => Boolean(toolCall.name)),
      };
    },
  };
}

function createFencedJsonAdapter(reasoningFormat: ReasoningFormat): ToolCallAdapter {
  let knownToolNames = new Set<string>();

  return {
    name: "fenced-json",
    buildRequest({ messages, tools, baseRequest }) {
      knownToolNames = new Set(tools.map((tool) => tool.name));
      return {
        ...baseRequest,
        messages: appendSystemInstruction(messages, buildFencedJsonInstruction(tools)),
        tools: undefined,
        tool_choice: undefined,
      };
    },
    parseResponse(raw) {
      const message = raw.choices?.[0]?.message;
      const { reasoning, content } = resolveReasoning(message, reasoningFormat);

      const matches: Array<{ fullMatch: string; block: string; index: number; isJsonFence: boolean }> = [];
      let match: RegExpExecArray | null;
      FENCED_BLOCK_REGEX.lastIndex = 0;
      while ((match = FENCED_BLOCK_REGEX.exec(content)) !== null) {
        matches.push({
          fullMatch: match[0],
          block: match[2].trim(),
          index: match.index,
          isJsonFence: (match[1] ?? "").toLowerCase() === "json",
        });
      }

      const orderedMatches = [...matches].sort((left, right) => {
        if (left.isJsonFence === right.isJsonFence) return left.index - right.index;
        return left.isJsonFence ? -1 : 1;
      });

      for (const candidate of orderedMatches) {
        const parsed = parseLooseJson(candidate.block);
        if (!isRecord(parsed)) continue;

        const toolName = parsed.tool;
        if (typeof toolName !== "string" || !knownToolNames.has(toolName)) continue;

        return {
          content: removeRanges(content, [{ startIndex: candidate.index, endIndex: candidate.index + candidate.fullMatch.length }]),
          reasoning,
          toolCalls: [{
            id: randomUUID(),
            name: toolName,
            arguments: normalizeArguments(parsed.arguments),
          }],
        };
      }

      return { content: normalizeWhitespace(content), reasoning, toolCalls: [] };
    },
  };
}

function createTagBasedAdapter(reasoningFormat: ReasoningFormat, configuredTagConfig: TagConfig | null): ToolCallAdapter {
  const tagConfig = { ...LEGACY_TOOL_CALL_TAG_CONFIG, ...(configuredTagConfig ?? {}) };
  let knownToolNames = new Set<string>();

  return {
    name: "tag-based",
    buildRequest({ messages, tools, baseRequest }) {
      knownToolNames = new Set(tools.map((tool) => tool.name));
      return {
        ...baseRequest,
        messages: appendSystemInstruction(messages, buildTagInstruction(tools, tagConfig)),
        tools: undefined,
        tool_choice: undefined,
      };
    },
    parseResponse(raw) {
      const message = raw.choices?.[0]?.message;
      const { reasoning, content } = resolveReasoning(message, reasoningFormat);
      const outerSegments = extractDelimitedSegments(content, tagConfig.callStart, tagConfig.callEnd, tagConfig.multiplePerMessage);
      const toolCalls: NormalizedResponse["toolCalls"] = [];
      const rangesToRemove: Array<{ startIndex: number; endIndex: number }> = [];

      for (const outerSegment of outerSegments) {
        const callCountBefore = toolCalls.length;
        const perCallSegments = tagConfig.perCallStart && tagConfig.perCallEnd
          ? extractDelimitedSegments(outerSegment.inner, tagConfig.perCallStart, tagConfig.perCallEnd, true)
          : [{ fullMatch: outerSegment.fullMatch, inner: outerSegment.inner, startIndex: outerSegment.startIndex, endIndex: outerSegment.endIndex }];

        for (const segment of perCallSegments) {
          const parsed = parseLooseJson(segment.inner);
          if (!isRecord(parsed)) continue;

          const toolName = parsed[tagConfig.nameField];
          if (typeof toolName !== "string" || !knownToolNames.has(toolName)) continue;

          const rawArgs = parsed[tagConfig.argsField];
          const argumentsValue = tagConfig.argsAreFencedJson && typeof rawArgs === "string"
            ? normalizeArguments(stripFence(rawArgs))
            : normalizeArguments(rawArgs);

          toolCalls.push({
            id: randomUUID(),
            name: toolName,
            arguments: argumentsValue,
          });
        }

        if (toolCalls.length > callCountBefore) {
          rangesToRemove.push({ startIndex: outerSegment.startIndex, endIndex: outerSegment.endIndex });
        }
      }

      return {
        content: removeRanges(content, rangesToRemove),
        reasoning,
        toolCalls,
      };
    },
  };
}

const adapters: Record<ToolCallFormat, ToolCallAdapterFactory> = {
  native: ({ reasoningFormat }) => createNativeAdapter(reasoningFormat),
  "fenced-json": ({ reasoningFormat }) => createFencedJsonAdapter(reasoningFormat),
  "tag-based": ({ reasoningFormat, tagConfig }) => createTagBasedAdapter(reasoningFormat, tagConfig),
};

export function getAdapter(settings: Pick<Settings, "toolCallFormat" | "reasoningFormat" | "tagConfig">): ToolCallAdapter {
  const format = settings.toolCallFormat ?? "native";
  const factory = adapters[format] ?? adapters.native;
  if (typeof factory === "function") {
    return factory({
      reasoningFormat: settings.reasoningFormat ?? "field",
      tagConfig: settings.tagConfig ?? null,
    });
  }
  return factory;
}

export const LEGACY_TOOL_CALL_TAG_CONFIG: TagConfig = {
  callStart: "<tool_call>",
  callEnd: "</tool_call>",
  nameField: "name",
  argsField: "arguments",
  multiplePerMessage: true,
  argsAreFencedJson: false,
};