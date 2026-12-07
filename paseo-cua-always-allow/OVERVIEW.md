Computer Use Always Allow adds a per-app Always Allow button beside Deny and Accept on Codex Computer Use app-permission cards (`MCP approval: cua_repl`).

When you click Always Allow for an app such as Figma, the plugin saves that app name to host-scoped plugin settings and approves future `Allow Computer Use to use "<App>"?` prompts for that exact app automatically. Other apps, audio recording prompts, shell commands, and other MCP approvals still prompt normally.

Manage or revoke saved apps at any time under Settings > Plugins > Computer Use Always Allow.

Requires Paseo 0.17.0 or newer. The inline Always Allow button runs on the desktop and web app; the settings screen and daemon-side auto-approval work across desktop, web, and mobile clients connected to the host.
