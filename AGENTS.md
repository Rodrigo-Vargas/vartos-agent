# AGENTS.md — vartos-agent Development Guidelines

## Mandatory: Run Tests Before Building

**Every modification to the codebase must pass the full test suite before running
`npm run build`.** This applies to changes in any file under `src/`, `config/`, or
test fixtures.

```sh
npm test
```

All tests must pass (exit code 0) before proceeding to the build step.

---

## Test Suite Overview

The test suite covers two areas:

### 1. Adapter unit tests (`src/llm/adapters.test.ts`)
Tests the LLM response adapters (`native`, `fenced-json`, `tag-based`) in isolation.
Run whenever you modify `src/llm/adapters.ts`.

### 2. Orchestrator integration tests (`src/orchestrator.test.ts`)
Tests the full agent loop — from receiving an LLM response to executing tools and
terminating correctly. Uses a `MockLlamaClient` that replays fixture files without
making real network requests.

Run whenever you modify any of:
- `src/agent/orchestrator.ts`
- `src/agent/tools.ts`
- `src/board/manager.ts`
- `src/board/parser.ts`
- `src/scheduler/index.ts`

---

## LLM Response Fixtures

Fixture files live under `tests/fixtures/llm-responses/` and are organized by phase:

```
tests/fixtures/llm-responses/
  planning/
    submit-plan.md        — LLM calls submit_plan (happy path)
    ask-user.md           — LLM calls ask_user (pauses task)
    no-tool-call.md       — LLM returns plain text (no submit_plan)
    read-file.md          — Step 1 of multi-step: reads a file
  executing/
    mark-done.md          — LLM calls mark_task_done (happy path)
    mark-failed.md        — LLM calls mark_task_failed (error path)
    ask-user.md           — LLM calls ask_user mid-execution
    write-file.md         — Step 1: writes a file
    read-file.md          — Step 1: reads a file
    edit-file.md          — Step 1: edits a file (requires tests/tmp/edit-target.txt)
    list-directory.md     — Step 1: lists a directory
    glob.md               — Step 1: glob file search
    grep.md               — Step 1: grep content search
    run-command.md        — Step 1: runs a shell command
    append-log.md         — Step 1: appends to execution log
  chat/
    create-task.md        — LLM calls create_task
    plain-response.md     — LLM returns plain text with no tool calls
```

Each file **is** the raw text the LLM would return. Tool calls use fenced JSON blocks:

````markdown
I'll read the config file first.

```json
{"tool": "read_file", "arguments": {"path": "config/settings.json"}}
```
````

**To add a new scenario:**
1. Create a new `.md` file in the appropriate subdirectory.
2. Add a `<!--` comment block describing the scenario (see existing files for format).
3. Write the LLM response text, including fenced JSON tool calls as needed.
4. Add a test case in `src/orchestrator.test.ts` that references the new fixture.

---

## Running the Tests

```sh
# Run the full test suite
npm test

# Run a specific test file
node --import tsx/esm --test src/llm/adapters.test.ts
node --import tsx/esm --test src/orchestrator.test.ts
```

---

## Build Workflow

```sh
# Always in this order:
npm test          # Must pass — all tests green
npm run build     # Only after tests pass
```

Do not skip `npm test`. If you encounter test failures unrelated to your change,
investigate and fix them before proceeding — do not assume they are pre-existing.

---

## Key Architectural Notes for Agents

- **Task statuses** follow strict transitions: `backlog → planning → plan_review → approved → executing → done`
- **Terminal tool calls** (`mark_task_done`, `mark_task_failed`, `ask_user`) all set `stopRequested.value = true`, which stops the orchestrator loop immediately after that tool executes. Do not remove this behavior.
- **`submit_plan`** does **not** stop the orchestrator loop — the LLM is expected to return a plain text response after submitting the plan.
- The `client` field on `RunAgentOptions` is for testing only — production code never sets it.
