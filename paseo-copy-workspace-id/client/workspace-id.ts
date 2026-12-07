/**
 * Pure parser for Paseo sidebar workspace menu test IDs.
 *
 * Kept DOM-free so it can run on every platform and be unit-tested directly.
 */

export const COPY_WORKSPACE_ID_PREFIX = "sidebar-workspace-menu-copy-workspace-id-";

/**
 * Built-in menu item testID prefixes rendered by Paseo's `SidebarWorkspaceMenuItems`
 * (`packages/app/src/components/sidebar/sidebar-workspace-menu.tsx`).
 */
export const NATIVE_WORKSPACE_MENU_ITEM_PREFIXES = [
  "sidebar-workspace-menu-copy-path-",
  "sidebar-workspace-menu-copy-branch-name-",
  "sidebar-workspace-menu-rename-",
  "sidebar-workspace-menu-mark-as-read-",
  "sidebar-workspace-menu-mark-as-unread-",
  "sidebar-workspace-menu-pin-",
  "sidebar-workspace-menu-labels-",
  "sidebar-workspace-menu-open-folder-",
  "sidebar-workspace-menu-select-",
  "sidebar-workspace-menu-archive-",
] as const;

export const CONTEXT_MENU_CONTAINER_PREFIX = "sidebar-workspace-context-menu-";

/** Preferred anchor order: place "Copy workspace ID" right below existing copy items. */
export const PREFERRED_INSERT_AFTER_PREFIXES = [
  "sidebar-workspace-menu-copy-branch-name-",
  "sidebar-workspace-menu-copy-path-",
] as const;

export interface ParsedWorkspaceTarget {
  readonly workspaceKey: string;
  readonly serverId: string | null;
  readonly workspaceId: string;
}

/**
 * Extracts `serverId` and `workspaceId` from a Paseo sidebar `workspaceKey`
 * (`${serverId}:${workspaceId}` in `sidebar-workspaces-view-model.ts`).
 */
export function parseWorkspaceKey(workspaceKey: string): ParsedWorkspaceTarget | null {
  const trimmed = workspaceKey.trim();
  if (!trimmed) return null;

  const separatorIndex = trimmed.indexOf(":");
  if (separatorIndex === -1) {
    return { workspaceKey: trimmed, serverId: null, workspaceId: trimmed };
  }

  const serverId = trimmed.slice(0, separatorIndex).trim();
  const workspaceId = trimmed.slice(separatorIndex + 1).trim();
  if (!workspaceId) return null;

  return {
    workspaceKey: trimmed,
    serverId: serverId || null,
    workspaceId,
  };
}

/**
 * Extracts the workspace target from a native Paseo sidebar workspace menu item
 * `data-testid` (or context menu container `data-testid`).
 */
export function parseWorkspaceTargetFromTestId(testId: string | null | undefined): ParsedWorkspaceTarget | null {
  if (!testId || testId.startsWith(COPY_WORKSPACE_ID_PREFIX)) {
    return null;
  }

  for (const prefix of NATIVE_WORKSPACE_MENU_ITEM_PREFIXES) {
    if (testId.startsWith(prefix)) {
      return parseWorkspaceKey(testId.slice(prefix.length));
    }
  }

  if (testId.startsWith(CONTEXT_MENU_CONTAINER_PREFIX)) {
    return parseWorkspaceKey(testId.slice(CONTEXT_MENU_CONTAINER_PREFIX.length));
  }

  return null;
}

/** Formats the compact right-aligned hint shown in the menu row, matching Paseo's 7-char agent ID hint. */
export function formatShortWorkspaceId(workspaceId: string): string {
  const trimmed = workspaceId.trim();
  if (trimmed.length <= 10) return trimmed;
  return trimmed.slice(0, 7);
}
