import assert from "node:assert/strict";
import test from "node:test";
import {
  addAllowedApp,
  extractComputerUseAppFromCard,
  extractComputerUseAppFromRequest,
  isAppAllowed,
  removeAllowedApp,
} from "../shared/cua-approval.ts";
import { CuaApprovalService } from "../server/approval-service.ts";

test("extractComputerUseAppFromRequest matches single-app cua_repl elicitation", () => {
  const app = extractComputerUseAppFromRequest({
    name: "CodexMcpElicitation",
    title: "MCP approval: cua_repl",
    description: 'Allow Computer Use to use "Figma"?',
    metadata: { serverName: "cua_repl" },
  });
  assert.equal(app, "Figma");

  const spacedApp = extractComputerUseAppFromRequest({
    name: "CodexMcpElicitation",
    title: "MCP approval: computer-use",
    description: 'Allow Computer Use to use "Google Chrome"?',
    metadata: { serverName: "computer-use" },
  });
  assert.equal(spacedApp, "Google Chrome");
});

test("extractComputerUseAppFromRequest ignores audio, non-CUA MCP, and normal tools", () => {
  assert.equal(
    extractComputerUseAppFromRequest({
      name: "CodexMcpElicitation",
      title: "MCP approval: cua_repl",
      description: "Allow Computer Use to record computer audio?",
      metadata: { serverName: "cua_repl" },
    }),
    null,
  );

  assert.equal(
    extractComputerUseAppFromRequest({
      name: "CodexMcpElicitation",
      title: "MCP approval: modao",
      description: 'Allow Computer Use to use "Figma"?',
      metadata: { serverName: "modao" },
    }),
    null,
  );

  assert.equal(
    extractComputerUseAppFromRequest({
      name: "CodexCommandExecution",
      title: "Run command",
      description: 'Allow Computer Use to use "Figma"?',
      metadata: { serverName: "cua_repl" },
    }),
    null,
  );

  assert.equal(
    extractComputerUseAppFromRequest({
      name: "CodexMcpElicitation",
      title: "MCP approval: cua_repl",
      description: 'Allow Computer Use to use "   "?',
      metadata: { serverName: "cua_repl" },
    }),
    null,
  );
});

test("extractComputerUseAppFromCard requires both MCP title and single-app description", () => {
  assert.equal(
    extractComputerUseAppFromCard("MCP approval: cua_repl", 'Allow Computer Use to use "Figma"?'),
    "Figma",
  );
  assert.equal(
    extractComputerUseAppFromCard("MCP approval: modao", 'Allow Computer Use to use "Figma"?'),
    null,
  );
  assert.equal(
    extractComputerUseAppFromCard("MCP approval: cua_repl", "Allow Computer Use to record computer audio?"),
    null,
  );
});

test("allowed app list enforces exact single-app scope and clean revocation", () => {
  const list1 = addAllowedApp([], "Figma");
  assert.deepEqual(list1, ["Figma"]);
  assert.equal(isAppAllowed(list1, "Figma"), true);
  assert.equal(isAppAllowed(list1, "Figma Beta"), false);
  assert.equal(isAppAllowed(list1, "Finder"), false);
  assert.equal(isAppAllowed(list1, "figma"), false);

  const list2 = addAllowedApp(addAllowedApp(list1, "Figma"), "Xcode");
  assert.deepEqual(list2, ["Figma", "Xcode"]);

  const list3 = removeAllowedApp(list2, "Figma");
  assert.deepEqual(list3, ["Xcode"]);
  assert.equal(isAppAllowed(list3, "Figma"), false);
  assert.equal(isAppAllowed(list3, "Xcode"), true);
});

test("CuaApprovalService auto-approves only the allowed single app and leaves others pending", async () => {
  let storedApps = ["Figma"];
  const responded = [];

  const mockSettings = {
    read: async () => ({ status: "ready", revision: "rev-1", values: { apps: storedApps } }),
    subscribe: () => () => {},
  };

  const mockPaseo = {
    agents: {
      ref: (agentId) => ({
        respondToPermission: async (opts) => {
          responded.push({ agentId, ...opts });
        },
        refresh: async () => ({
          agent: {
            id: agentId,
            pendingPermissions: [
              {
                id: "req-existing-figma",
                name: "CodexMcpElicitation",
                title: "MCP approval: cua_repl",
                description: 'Allow Computer Use to use "Figma"?',
                metadata: { serverName: "cua_repl" },
              },
              {
                id: "req-existing-finder",
                name: "CodexMcpElicitation",
                title: "MCP approval: cua_repl",
                description: 'Allow Computer Use to use "Finder"?',
                metadata: { serverName: "cua_repl" },
              },
            ],
          },
        }),
      }),
      list: async () => ({ entries: [] }),
    },
  };

  const service = new CuaApprovalService(mockSettings);

  // Allowed app ("Figma") returns an `{ type: "allow" }` decision directly without calling respondToPermission.
  const figmaDecision = await service.handlePermissionBefore(
    "agent-1",
    {
      id: "req-1",
      name: "CodexMcpElicitation",
      title: "MCP approval: cua_repl",
      description: 'Allow Computer Use to use "Figma"?',
      metadata: { serverName: "cua_repl" },
    },
  );
  assert.deepEqual(figmaDecision, { type: "allow" });

  // Other app ("Finder") is NOT auto-approved (returns undefined / passthrough).
  const finderDecision = await service.handlePermissionBefore(
    "agent-1",
    {
      id: "req-2",
      name: "CodexMcpElicitation",
      title: "MCP approval: cua_repl",
      description: 'Allow Computer Use to use "Finder"?',
      metadata: { serverName: "cua_repl" },
    },
  );
  assert.equal(finderDecision, undefined);
  assert.deepEqual(responded, []);

  // Revoking Figma stops auto-approval immediately.
  storedApps = [];
  service.applySettingsUpdate([]);
  const revokedDecision = await service.handlePermissionBefore(
    "agent-1",
    {
      id: "req-3",
      name: "CodexMcpElicitation",
      title: "MCP approval: cua_repl",
      description: 'Allow Computer Use to use "Figma"?',
      metadata: { serverName: "cua_repl" },
    },
  );
  assert.equal(revokedDecision, undefined);
  assert.equal(responded.length, 0);

  // approvePendingForApp approves matching Figma pending requests (including pre-existing ones)
  // without touching Finder or the already hook-approved req-1.
  storedApps = ["Figma"];
  const approvedCount = await service.approvePendingForApp("Figma", "agent-1", mockPaseo);
  assert.equal(approvedCount, 2);
  assert.deepEqual(
    responded.map((r) => r.requestId).sort(),
    ["req-3", "req-existing-figma"],
  );
});
