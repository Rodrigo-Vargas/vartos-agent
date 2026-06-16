<!--
Scenario: Executing - Grep Search (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent searches file
             contents with a regex pattern. Used together with mark-done.md.
             Searching for "model" in config/ should match config/settings.json.
Tweak: Change pattern/path to test different grep scenarios.
-->
Let me search for model configuration references across the config directory.

```json
{"tool": "grep", "arguments": {"pattern": "model", "path": "config"}}
```
