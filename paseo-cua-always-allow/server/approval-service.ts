import type { PluginHandlerContext, PluginSettings } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import {
  type allowedAppsSchema,
  extractComputerUseAppFromRequest,
  isAppAllowed,
  normalizeAllowedApps,
  normalizeAppName,
} from "../shared/cua-approval.ts";

interface PendingCuaRequest {
  readonly agentId: string;
  readonly requestId: string;
  readonly appName: string;
}

export class CuaApprovalService {
  private readonly settings: PluginSettings<typeof allowedAppsSchema>;
  private readonly allowedApps = new Set<string>();
  private readonly pendingRequests = new Map<string, PendingCuaRequest>();
  private cacheLoaded = false;

  constructor(settings: PluginSettings<typeof allowedAppsSchema>) {
    this.settings = settings;
  }

  private setAllowedApps(apps: readonly string[]): void {
    this.allowedApps.clear();
    for (const app of normalizeAllowedApps(apps)) {
      this.allowedApps.add(app);
    }
    this.cacheLoaded = true;
  }

  async syncFromSettings(): Promise<void> {
    const state = await this.settings.read();
    if (state.status === "ready") {
      this.setAllowedApps(state.values.apps);
    }
  }

  applySettingsUpdate(apps: readonly string[]): void {
    this.setAllowedApps(apps);
  }

  private pendingKey(agentId: string, requestId: string): string {
    return `${agentId}:${requestId}`;
  }

  async handlePermissionBefore(
    agentId: string,
    request: {
      readonly id: string;
      readonly name?: string | null;
      readonly title?: string | null;
      readonly description?: string | null;
      readonly metadata?: Readonly<Record<string, unknown>> | null;
    },
    paseo: PaseoApi,
  ): Promise<void> {
    const appName = extractComputerUseAppFromRequest(request);
    if (!appName) return;

    const key = this.pendingKey(agentId, request.id);
    this.pendingRequests.set(key, { agentId, requestId: request.id, appName });

    if (!this.cacheLoaded) {
      await this.syncFromSettings();
    }

    if (!isAppAllowed(this.allowedApps, appName)) {
      return;
    }

    try {
      await paseo.agents.ref(agentId).respondToPermission({
        requestId: request.id,
        response: { behavior: "allow" },
      });
      this.pendingRequests.delete(key);
      console.log(`[cua-always-allow] Auto-approved "${appName}" for agent ${agentId}`);
    } catch (error) {
      console.error(`[cua-always-allow] Failed to auto-approve "${appName}" (${request.id}):`, error);
    }
  }

  handlePermissionAfter(agentId: string, requestId: string): void {
    this.pendingRequests.delete(this.pendingKey(agentId, requestId));
  }

  async approvePendingForApp(
    rawAppName: string,
    agentId: string | undefined,
    paseo: PaseoApi,
  ): Promise<number> {
    const appName = normalizeAppName(rawAppName);
    if (!appName) return 0;

    // Ensure the daemon-side cache picks up the newly persisted app right away.
    await this.syncFromSettings();

    const targets = new Map<string, { agentId: string; requestId: string }>();

    for (const entry of this.pendingRequests.values()) {
      if (entry.appName !== appName) continue;
      if (agentId && entry.agentId !== agentId) continue;
      targets.set(this.pendingKey(entry.agentId, entry.requestId), {
        agentId: entry.agentId,
        requestId: entry.requestId,
      });
    }

    // Also inspect live agent snapshots so permissions already pending before plugin load are found.
    if (agentId) {
      try {
        const refreshed = await paseo.agents.ref(agentId).refresh();
        for (const req of refreshed?.agent.pendingPermissions ?? []) {
          if (extractComputerUseAppFromRequest(req) === appName) {
            targets.set(this.pendingKey(agentId, req.id), { agentId, requestId: req.id });
          }
        }
      } catch (error) {
        console.error(`[cua-always-allow] Failed to refresh agent ${agentId}:`, error);
      }
    } else {
      try {
        const listed = await paseo.agents.list({ scope: "active" });
        for (const { agent } of listed.entries) {
          for (const req of agent.pendingPermissions ?? []) {
            if (extractComputerUseAppFromRequest(req) === appName) {
              targets.set(this.pendingKey(agent.id, req.id), {
                agentId: agent.id,
                requestId: req.id,
              });
            }
          }
        }
      } catch (error) {
        console.error("[cua-always-allow] Failed to list agents for pending approval:", error);
      }
    }

    let approvedCount = 0;
    for (const target of targets.values()) {
      try {
        await paseo.agents.ref(target.agentId).respondToPermission({
          requestId: target.requestId,
          response: { behavior: "allow" },
        });
        this.pendingRequests.delete(this.pendingKey(target.agentId, target.requestId));
        approvedCount += 1;
      } catch (error) {
        console.error(
          `[cua-always-allow] Failed to approve pending "${appName}" (${target.requestId}):`,
          error,
        );
      }
    }

    if (approvedCount > 0) {
      console.log(`[cua-always-allow] Approved ${approvedCount} pending request(s) for "${appName}"`);
    }
    return approvedCount;
  }
}
