<!--
Scenario: Executing - Ask User for Clarification
Description: During execution the agent realizes it needs user input before
             it can safely proceed. Calls ask_user to pause the task.
             The orchestrator loop must stop after this call.
Tweak: Change the question to test different mid-execution clarification prompts.
-->
I need more information before I can safely proceed with the implementation.

```json
{"tool": "ask_user", "arguments": {"question": "Should I overwrite the existing configuration file or create a timestamped backup first? This decision affects data integrity."}}
```
