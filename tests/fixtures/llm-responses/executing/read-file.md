<!--
Scenario: Executing - Read File (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent reads an existing
             file to gather information, then proceeds. Used together with
             mark-done.md as the second response.
             The file config/settings.json must exist (it does in this repo).
Tweak: Change the path to test reading different files.
-->
Let me read the current settings before making any changes.

```json
{"tool": "read_file", "arguments": {"path": "config/settings.json"}}
```
