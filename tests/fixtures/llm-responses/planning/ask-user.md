<!--
Scenario: Planning - Ask User for Clarification
Description: The planner agent determines that the request is ambiguous and
             calls ask_user to pause the task and wait for the user's response.
             The orchestrator loop must stop after this tool call.
Tweak: Change the question to test different clarification prompts.
-->
The request is missing some important details before I can create an accurate plan.

```json
{"tool": "ask_user", "arguments": {"question": "Could you clarify which module should be modified — the backend API or the frontend UI? This will determine the scope of the plan."}}
```
