import test from "node:test";
import assert from "node:assert/strict";
import { getAdapter, LEGACY_TOOL_CALL_TAG_CONFIG, type RawChatCompletion } from "./adapters.js";

const TOOLS = [
  {
    name: "ask_user",
    description: "Ask the user for clarification",
    parameters: {
      type: "object",
      properties: {
        question: { type: "string" },
      },
      required: ["question"],
    },
  },
  {
    name: "submit_plan",
    description: "Submit the completed plan markdown",
    parameters: {
      type: "object",
      properties: {
        markdown: { type: "string" },
      },
      required: ["markdown"],
    },
  },
];

test("native adapter passes through native tool calls", () => {
  const adapter = getAdapter({ toolCallFormat: "native", reasoningFormat: "field", tagConfig: null });
  const raw: RawChatCompletion = {
    choices: [{
      message: {
        content: "Working on it.",
        reasoning_content: "Need to ask a follow-up.",
        tool_calls: [{
          id: "call-1",
          function: {
            name: "ask_user",
            arguments: '{"question":"Which file should I update?"}',
          },
        }],
      },
    }],
  };

  const normalized = adapter.parseResponse(raw);
  assert.equal(normalized.content, "Working on it.");
  assert.equal(normalized.reasoning, "Need to ask a follow-up.");
  assert.deepEqual(normalized.toolCalls, [{
    id: "call-1",
    name: "ask_user",
    arguments: { question: "Which file should I update?" },
  }]);
});

test("fenced-json adapter ignores native tool_calls when content has no fenced call", () => {
  const adapter = getAdapter({ toolCallFormat: "fenced-json", reasoningFormat: "field", tagConfig: null });
  adapter.buildRequest({
    messages: [{ role: "system", content: "You are helpful." }],
    tools: TOOLS,
    toolChoice: "auto",
    baseRequest: { model: "local", stream: false },
  });

  const raw: RawChatCompletion = {
    choices: [{
      message: {
        content: "Plain text only.",
        tool_calls: [{
          id: "call-1",
          function: { name: "ask_user", arguments: '{"question":"ignored"}' },
        }],
      },
    }],
  };

  const normalized = adapter.parseResponse(raw);
  assert.equal(normalized.content, "Plain text only.");
  assert.equal(normalized.reasoning, null);
  assert.deepEqual(normalized.toolCalls, []);
});

test("fenced-json adapter injects tool catalog and extracts fenced JSON calls", () => {
  const adapter = getAdapter({ toolCallFormat: "fenced-json", reasoningFormat: "field", tagConfig: null });
  const request = adapter.buildRequest({
    messages: [{ role: "system", content: "You are helpful." }],
    tools: TOOLS,
    toolChoice: "auto",
    baseRequest: { model: "local", stream: false, tools: ["ignored"], tool_choice: "auto" },
  });

  assert.equal(request.tools, undefined);
  assert.equal(request.tool_choice, undefined);
  const injectedMessages = request.messages as Array<{ role: string; content: string }>;
  assert.match(injectedMessages[0].content, /Available Tools/);
  assert.match(injectedMessages[0].content, /ask_user\(question: string\)/);

  const raw: RawChatCompletion = {
    choices: [{
      message: {
        content: [
          "Plan:",
          "1. Ask the user a clarifying question.",
          "",
          "```json",
          '{"tool":"ask_user","arguments":{"question":"Should I patch the backend or the UI?"}}',
          "```",
        ].join("\n"),
        reasoning_content: "Clarification is required before editing.",
      },
    }],
  };

  const normalized = adapter.parseResponse(raw);
  assert.equal(normalized.reasoning, "Clarification is required before editing.");
  assert.equal(normalized.content, "Plan:\n1. Ask the user a clarifying question.");
  assert.equal(normalized.toolCalls.length, 1);
  assert.equal(normalized.toolCalls[0]?.name, "ask_user");
  assert.deepEqual(normalized.toolCalls[0]?.arguments, {
    question: "Should I patch the backend or the UI?",
  });
});

test("think-tag reasoning is stripped before tool parsing", () => {
  const adapter = getAdapter({ toolCallFormat: "fenced-json", reasoningFormat: "think-tag", tagConfig: null });
  adapter.buildRequest({
    messages: [{ role: "system", content: "You are helpful." }],
    tools: TOOLS,
    toolChoice: "auto",
    baseRequest: { model: "local", stream: false },
  });

  const raw: RawChatCompletion = {
    choices: [{
      message: {
        content: [
          "<think>",
          "```json",
          '{"tool":"ask_user","arguments":{"question":"internal only"}}',
          "```",
          "</think>",
          "Visible answer.",
        ].join("\n"),
      },
    }],
  };

  const normalized = adapter.parseResponse(raw);
  assert.match(normalized.reasoning ?? "", /internal only/);
  assert.equal(normalized.content, "Visible answer.");
  assert.deepEqual(normalized.toolCalls, []);
});

test("tag-based adapter parses the legacy tool_call wrapper", () => {
  const adapter = getAdapter({
    toolCallFormat: "tag-based",
    reasoningFormat: "field",
    tagConfig: LEGACY_TOOL_CALL_TAG_CONFIG,
  });
  adapter.buildRequest({
    messages: [{ role: "system", content: "You are helpful." }],
    tools: TOOLS,
    toolChoice: "auto",
    baseRequest: { model: "local", stream: false },
  });

  const raw: RawChatCompletion = {
    choices: [{
      message: {
        content: [
          "Plan first.",
          "<tool_call>",
          '{"name":"submit_plan","arguments":{"markdown":"# Plan"}}',
          "</tool_call>",
        ].join("\n"),
      },
    }],
  };

  const normalized = adapter.parseResponse(raw);
  assert.equal(normalized.content, "Plan first.");
  assert.equal(normalized.toolCalls.length, 1);
  assert.equal(normalized.toolCalls[0]?.name, "submit_plan");
  assert.deepEqual(normalized.toolCalls[0]?.arguments, { markdown: "# Plan" });
});