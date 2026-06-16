<!--
Scenario: Executing - Edit File (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent edits an existing
             file using str_replace style. Used together with mark-done.md.
             Requires tests/tmp/edit-target.txt to contain "REPLACE_ME" (created
             by test setup before running this fixture).
Tweak: Change old_string/new_string to test different edit operations.
-->
I'll update the target file with the required changes.

```json
{"tool": "edit_file", "arguments": {"path": "tests/tmp/edit-target.txt", "old_string": "REPLACE_ME", "new_string": "replaced by agent"}}
```
