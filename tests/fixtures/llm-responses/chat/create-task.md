<!--
Scenario: Chat - Create Task
Description: In the chat phase, the agent decides to create a new kanban task
             for a work item rather than handling it inline.
Tweak: Change title/description/conversation_context to test different task inputs.
-->
I'll create a new task on the board to track this work item.

```json
{"tool": "create_task", "arguments": {"title": "Update API authentication endpoints", "description": "Refactor the API endpoints to use the new authentication flow with token validation and permission scope checks.", "conversation_context": "User requested improved security for the API layer after the recent audit findings."}}
```
