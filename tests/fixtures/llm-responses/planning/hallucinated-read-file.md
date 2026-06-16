<!--
Scenario: planner emits fake planning prose, bookkeeping, and an unknown tool before a valid read_file call.
Expected: orchestrator should keep only the valid read_file tool call in assistant history.
-->

## Plan

1. Read the config first.

Tool calls requested:
- magic_lookup({"path":"config/settings.json"})

```json
{"tool":"magic_lookup","arguments":{"path":"config/settings.json"}}
```

```json
{"tool":"read_file","arguments":{"path":"config/settings.json"}}
```