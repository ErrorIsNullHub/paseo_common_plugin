import type { PluginServerContext } from "@getpaseo/plugin/server";
import { CuaApprovalService } from "./server/approval-service";
import { allowedAppsSettings, approveMatchingPending } from "./shared/cua-approval";

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(allowedAppsSettings);
  const service = new CuaApprovalService(settings);

  const unsubscribeSettings = settings.subscribe((state) => {
    if (state.status === "ready") {
      service.applySettingsUpdate(state.values.apps);
    }
  });

  void service.syncFromSettings().catch((error) => {
    console.error("[cua-always-allow] Initial settings read failed:", error);
  });

  const removeBeforeHook = server.addHook("agent.permission.before", async (event) => {
    const decision = await service.handlePermissionBefore(event.agent.id, event.request);
    // Paseo 0.23+ evaluates the returned decision hook result (`{ type: "allow" }`);
    // older @getpaseo/plugin type packages still type this hook as returning `void`.
    return decision as unknown as void;
  });

  const removeAfterHook = server.addHook("agent.permission.after", async (event) => {
    service.handlePermissionAfter(event.agent.id, event.requestId);
  });

  server.handle(approveMatchingPending, async ({ appName, agentId }, context) => {
    const approvedCount = await service.approvePendingForApp(appName, agentId, context.paseo);
    return { approvedCount };
  });

  return () => {
    removeBeforeHook();
    removeAfterHook();
    unsubscribeSettings();
  };
}
