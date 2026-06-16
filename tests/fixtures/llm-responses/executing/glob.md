<!--
Scenario: Executing - Glob Search (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent uses glob to find
             files matching a pattern. Used together with mark-done.md.
             The pattern config/*.json should always match config/settings.json.
Tweak: Change the pattern to test different glob expressions.
-->
I'll search for all JSON configuration files in the project.

```json
{"tool": "glob", "arguments": {"pattern": "config/*.json"}}
```
