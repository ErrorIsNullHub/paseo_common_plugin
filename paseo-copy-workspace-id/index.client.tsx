import type { PluginClientContext } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { messages } from "./client/i18n";
import { installWorkspaceContextMenu, showWebToast } from "./client/web";
import { formatShortWorkspaceId } from "./client/workspace-id";

async function copyWorkspaceIdWithFeedback(
  client: PluginClientContext,
  workspaceId: string,
): Promise<void> {
  try {
    await copyText(workspaceId);
    showWebToast(
      client.i18n.t(messages, "copiedToast", { id: formatShortWorkspaceId(workspaceId) }),
    );
  } catch (error) {
    showWebToast(client.i18n.t(messages, "copyFailedToast"), { isError: true });
    throw error;
  }
}

export default function contribute(client: PluginClientContext) {
  const removeContextMenu = installWorkspaceContextMenu(client);

  const removeCommand = client.addCommandCenterItem({
    id: "copy-workspace-id",
    title: messages.message("copyWorkspaceId"),
    icon: "Copy",
    context: "workspace",
    keywords: ["workspace", "id", "copy", "wks", "工作区", "复制"],
    async onSelect({ workspace }) {
      await copyWorkspaceIdWithFeedback(client, workspace.id);
    },
  });

  const removeSlashCommand = client.addSlashCommand({
    name: "workspace-id",
    description: messages.message("commandDescription"),
    argumentHint: "",
    context: "workspace",
    async onSubmit({ workspace }) {
      await copyWorkspaceIdWithFeedback(client, workspace.id);
    },
  });

  return () => {
    removeSlashCommand();
    removeCommand();
    removeContextMenu();
  };
}
