<!--
Scenario: Executing - Run Command (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent runs a shell
             command from the allowlist. Used together with mark-done.md.
             "git diff" is in the default allowlist and always exits with 0,
             even in repos with no commits.
Tweak: Change the command to any command that starts with an allowlisted prefix.
-->
I'll check for any pending uncommitted changes.

```json
{"tool": "run_command", "arguments": {"command": "git diff"}}
```
