import assert from "node:assert/strict";
import test from "node:test";
import {
  COPY_WORKSPACE_ID_PREFIX,
  formatShortWorkspaceId,
  parseWorkspaceKey,
  parseWorkspaceTargetFromTestId,
} from "./workspace-id.ts";

test("parseWorkspaceKey splits serverId:workspaceId cleanly", () => {
  assert.deepEqual(parseWorkspaceKey("srv_123:wks_abcdef123456"), {
    workspaceKey: "srv_123:wks_abcdef123456",
    serverId: "srv_123",
    workspaceId: "wks_abcdef123456",
  });
});

test("parseWorkspaceKey handles UUID workspace IDs and extra colons in workspaceId", () => {
  assert.deepEqual(parseWorkspaceKey("local:a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb"), {
    workspaceKey: "local:a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb",
    serverId: "local",
    workspaceId: "a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb",
  });

  assert.deepEqual(parseWorkspaceKey("srv_1:ns:wks_42"), {
    workspaceKey: "srv_1:ns:wks_42",
    serverId: "srv_1",
    workspaceId: "ns:wks_42",
  });
});

test("parseWorkspaceKey handles bare IDs and rejects empty values", () => {
  assert.deepEqual(parseWorkspaceKey("wks_only"), {
    workspaceKey: "wks_only",
    serverId: null,
    workspaceId: "wks_only",
  });
  assert.equal(parseWorkspaceKey(""), null);
  assert.equal(parseWorkspaceKey("   "), null);
  assert.equal(parseWorkspaceKey("srv_1:"), null);
});

test("parseWorkspaceTargetFromTestId extracts workspace target from native menu items and container", () => {
  const fromCopyPath = parseWorkspaceTargetFromTestId(
    "sidebar-workspace-menu-copy-path-local:wks_987654321",
  );
  assert.equal(fromCopyPath?.workspaceId, "wks_987654321");
  assert.equal(fromCopyPath?.serverId, "local");

  const fromArchive = parseWorkspaceTargetFromTestId(
    "sidebar-workspace-menu-archive-srv_abc:a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb",
  );
  assert.equal(fromArchive?.workspaceId, "a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb");

  const fromContainer = parseWorkspaceTargetFromTestId(
    "sidebar-workspace-context-menu-srv_abc:wks_xyz",
  );
  assert.equal(fromContainer?.workspaceId, "wks_xyz");
});

test("parseWorkspaceTargetFromTestId ignores our own injected item and unrelated testIDs", () => {
  assert.equal(
    parseWorkspaceTargetFromTestId(`${COPY_WORKSPACE_ID_PREFIX}local:wks_123`),
    null,
  );
  assert.equal(parseWorkspaceTargetFromTestId("sidebar-project-menu-remove-proj_1"), null);
  assert.equal(parseWorkspaceTargetFromTestId(null), null);
  assert.equal(parseWorkspaceTargetFromTestId(undefined), null);
});

test("formatShortWorkspaceId truncates long IDs to 7 characters like Paseo agent hints", () => {
  assert.equal(formatShortWorkspaceId("a35dd71f-bb1b-4f8f-b6f2-1d32d589bbdb"), "a35dd71");
  assert.equal(formatShortWorkspaceId("wks_1234567890"), "wks_123");
  assert.equal(formatShortWorkspaceId("wks_short"), "wks_short");
});
