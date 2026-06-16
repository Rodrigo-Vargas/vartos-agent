<!--
Scenario: Planning - Ask User (verifying no premature advancement to approved)
Description: During planning phase, the LLM calls ask_user. The task should
             transition to needs_clarification status, NOT to approved. This
             tests for the bug where the task might incorrectly skip to approved.
Tweak: Change the question to test different clarification prompts.
-->
I need clarification before I can proceed with the plan.

```json
{"tool": "ask_user", "arguments": {"question": "Should this be implemented as a background job or synchronously? This decision affects the architecture."}}
```
