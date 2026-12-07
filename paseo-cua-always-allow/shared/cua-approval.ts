import { defineRpc, defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const ALLOWED_APPS_SETTINGS_ID = "allowed-apps";

export const allowedAppsSchema = z.object({
  apps: z.array(z.string()).default([]),
});

export type AllowedAppsValues = z.output<typeof allowedAppsSchema>;

export const allowedAppsSettings = defineSettings({
  id: ALLOWED_APPS_SETTINGS_ID,
  scope: "host",
  version: 1,
  schema: allowedAppsSchema,
});

export const approveMatchingPending = defineRpc({
  name: "cua.approve_pending",
  input: z.object({
    appName: z.string().min(1).max(200),
    agentId: z.string().min(1).optional(),
  }),
  output: z.object({
    approvedCount: z.number().int().nonnegative(),
  }),
});

const SUPPORTED_SERVERS = new Set(["cua_repl", "computer-use"]);
const CUA_APP_PROMPT_RE = /^Allow Computer Use to use "(.+)"\?$/;
const MCP_TITLE_PREFIX = "MCP approval:";

export interface PermissionRequestLike {
  readonly name?: string | null;
  readonly title?: string | null;
  readonly description?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>> | null;
}

export function normalizeAppName(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 200) {
    return null;
  }
  return trimmed;
}

export function parseComputerUseAppDescription(description: string | null | undefined): string | null {
  if (typeof description !== "string") return null;
  const match = CUA_APP_PROMPT_RE.exec(description.trim());
  if (!match) return null;
  return normalizeAppName(match[1]);
}

export function extractServerNameFromTitle(title: string | null | undefined): string | null {
  if (typeof title !== "string") return null;
  const trimmed = title.trim();
  if (!trimmed.startsWith(MCP_TITLE_PREFIX)) return null;
  const server = trimmed.slice(MCP_TITLE_PREFIX.length).trim();
  return server.length > 0 ? server : null;
}

export function isSupportedCuaServer(serverName: string | null | undefined): boolean {
  if (typeof serverName !== "string") return false;
  return SUPPORTED_SERVERS.has(serverName.trim());
}

/**
 * Extracts the target app display name from a daemon permission request.
 * Only matches single-app Computer Use elicitations (`cua_repl` / `computer-use`),
 * never audio recording or unrelated tool/MCP approvals.
 */
export function extractComputerUseAppFromRequest(request: PermissionRequestLike): string | null {
  if (request.name !== "CodexMcpElicitation") return null;

  const metaServer =
    typeof request.metadata?.serverName === "string" ? request.metadata.serverName : null;
  const serverName = metaServer ?? extractServerNameFromTitle(request.title);
  if (!isSupportedCuaServer(serverName)) return null;

  return parseComputerUseAppDescription(request.description);
}

/**
 * Extracts the target app display name from rendered permission card text.
 * Requires both the Computer Use MCP title and the single-app prompt sentence.
 */
export function extractComputerUseAppFromCard(
  title: string | null | undefined,
  description: string | null | undefined,
): string | null {
  const serverName = extractServerNameFromTitle(title);
  if (!isSupportedCuaServer(serverName)) return null;
  return parseComputerUseAppDescription(description);
}

export function normalizeAllowedApps(apps: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const app of apps) {
    const normalized = normalizeAppName(app);
    if (normalized) unique.add(normalized);
  }
  return [...unique].sort((a, b) => a.localeCompare(b));
}

export function isAppAllowed(apps: readonly string[] | ReadonlySet<string>, appName: string): boolean {
  const normalized = normalizeAppName(appName);
  if (!normalized) return false;
  return "has" in apps ? apps.has(normalized) : apps.includes(normalized);
}

export function addAllowedApp(apps: readonly string[], appName: string): string[] {
  const normalized = normalizeAppName(appName);
  if (!normalized) return normalizeAllowedApps(apps);
  return normalizeAllowedApps([...apps, normalized]);
}

export function removeAllowedApp(apps: readonly string[], appName: string): string[] {
  const normalized = normalizeAppName(appName);
  if (!normalized) return normalizeAllowedApps(apps);
  return normalizeAllowedApps(apps.filter((item) => normalizeAppName(item) !== normalized));
}
