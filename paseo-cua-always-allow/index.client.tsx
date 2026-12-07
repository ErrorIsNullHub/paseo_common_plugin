import type { PluginClientContext } from "@getpaseo/plugin/client";
import { AllowedAppsSettingsScreen } from "./client/settings-screen";
import { installAlwaysAllowButton } from "./client/web";

export default function contribute(client: PluginClientContext) {
  const removeSettingsScreen = client.addSettingsScreen({
    id: "allowed-apps",
    title: "已授权应用",
    icon: "ShieldCheck",
    Component: AllowedAppsSettingsScreen,
  });

  const removeButton = installAlwaysAllowButton(client);

  return () => {
    removeButton();
    removeSettingsScreen();
  };
}
