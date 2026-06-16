<!--
Scenario: Executing - Mark Task Done
Description: The executor agent completes all work and immediately calls
             mark_task_done. The orchestrator loop must stop after this call.
             This is the successful happy-path for the executing phase.
Tweak: Change the summary text to test different completion messages.
-->
All changes have been applied successfully. The implementation matches the plan.

```json
{"tool": "mark_task_done", "arguments": {}}
```
