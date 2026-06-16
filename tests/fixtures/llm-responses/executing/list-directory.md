<!--
Scenario: Executing - List Directory (Step 1 of 2)
Description: First LLM call in a multi-step scenario. The agent lists a directory
             to discover available files. Used together with mark-done.md.
Tweak: Change the path to test listing different directories.
-->
Let me inspect the config directory to see what configuration files are available.

```json
{"tool": "list_directory", "arguments": {"path": "config"}}
```
