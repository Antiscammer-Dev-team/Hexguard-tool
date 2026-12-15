import { describe, expect, it } from "vitest";
import { buildFixActions } from "../src/fix.js";
import { cleanGuild, messyGuild } from "./fixtures.js";

describe("buildFixActions", () => {
  it("offers only explicit, reversible server-setting changes", () => {
    const snapshot = {
      ...messyGuild(),
      explicitContentFilter: 0,
      defaultMessageNotifications: 0,
      afkTimeout: 60,
    };
    const actions = buildFixActions(snapshot);
    expect(actions.filter(action => action.kind === "guild-setting").map(action => action.id))
      .toEqual(["explicit-filter", "default-notifications", "afk-timeout"]);
  });

  it("groups sensitive permissions by editable role and skips managed roles", () => {
    const actions = buildFixActions(messyGuild()).filter(action => action.kind === "role-permissions");
    expect(actions.map(action => action.roleName)).toContain("Admin");
    expect(actions.map(action => action.roleName)).not.toContain("Security Core");
    expect(actions.find(action => action.roleName === "Admin")?.permissions).toEqual(["Administrator"]);
  });

  it("offers no changes for a clean snapshot", () => {
    expect(buildFixActions(cleanGuild())).toEqual([]);
  });
});
