<!--
Scenario: Chat - Plain Text Response
Description: The chat agent provides a direct informational answer without
             using any tools. finalText should be non-empty and no tool calls
             should be recorded.
Tweak: Change the response text to test different plain-text answers.
-->
Based on your description, this change involves updating three files in the backend service. The authentication middleware needs to be extended with token validation, and the route handlers need to check the new permission scopes before processing requests. The changes are isolated to the auth layer and should not affect other services. I recommend creating a task on the board to track this work properly.
