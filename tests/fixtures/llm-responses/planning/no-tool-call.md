<!--
Scenario: Planning - No Tool Call (plain text response)
Description: The planner agent returns a text analysis without calling submit_plan.
             This is an edge case — the scheduler detects this and marks the task
             for retry. The orchestrator should return the text as finalText.
Tweak: Change the response text to test different non-tool responses.
-->
Based on my analysis, this task involves updating the configuration file to adjust
the logging level from "info" to "debug". The changes are minimal and isolated to
a single file. No external dependencies are affected.
