Copy Paseo workspace IDs directly from the sidebar workspace context menu and kebab menu on desktop and web, or from the Command Center and `/workspace-id` slash command on all platforms.

On desktop and web clients, opening a sidebar workspace right-click menu or three-dot menu inserts a **Copy workspace ID** action beside the built-in copy actions, showing the short ID prefix as a hint and copying the full workspace ID to the clipboard.

On all clients, including mobile, the plugin also registers a workspace-scoped **Copy workspace ID** Command Center item (`⌘K` / `Ctrl+K`) and a `/workspace-id` slash command in the composer.

Requires Paseo 0.17.4 or later. The plugin runs entirely in the client app and does not spawn a daemon subprocess or send data outside your machine.
