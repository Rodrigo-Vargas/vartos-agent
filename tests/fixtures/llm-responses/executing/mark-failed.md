<!--
Scenario: Executing - Mark Task Failed
Description: The executor agent encounters an unrecoverable error and calls
             mark_task_failed with a descriptive reason. The orchestrator loop
             must stop after this call.
Tweak: Change the reason field to test different failure messages.
-->
I encountered an unrecoverable error during execution and cannot proceed.

```json
{"tool": "mark_task_failed", "arguments": {"reason": "The target file does not exist and cannot be created due to missing parent directories."}}
```
