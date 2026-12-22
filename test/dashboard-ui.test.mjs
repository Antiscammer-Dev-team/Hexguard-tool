import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const html = await readFile(new URL("../docs/dashboard-app.html", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];

function dashboard(responses, language = "en") {
  const calls = [];
  const dom = new JSDOM(html, {
    url: "https://hexguard.example/dashboard",
    runScripts: "outside-only",
    beforeParse(window) {
      window.fetch = async (url, options = {}) => {
        calls.push({ url: String(url), options });
        const body = responses[String(url)] ?? {};
        return { ok: true, json: async () => body };
      };
      window.localStorage.setItem("hexguard-dashboard-language", language);
    }
  });
  dom.window.eval(script);
  return { dom, calls };
}

const baseResponses = {
  "/api/me": { user: { username: "Tester" }, csrfToken: "csrf" },
  "/api/guilds": { guilds: [{ id: "123", name: "Test server" }] },
  "/api/guilds/123/history": { history: [{ score: 78, created_at: "2026-12-15T10:00:00.000Z" }] },
  "/api/guilds/123/settings": { settings: { guild_id: "123", log_channel_id: "logs", modules: {} } },
  "/api/guilds/123/channels": { channels: [] },
  "/api/guilds/123/changes": { available: true, history: [] },
  "/api/guilds/123/presets": { settings: { antiNuke: { logChannelId: "logs", quarantineRoleId: null }, raid: { logChannelId: "logs" } }, activePreset: null, previousAvailable: false, channels: [{ id: "logs", name: "security-logs" }], roles: [], botRolePosition: 10 },
  "/api/guilds/123/antinuke": { settings: { enabled: false, logChannelId: "logs", channelDeleteThreshold: 3, channelCreateThreshold: 5, roleDeleteThreshold: 3, roleCreateThreshold: 5, banKickThreshold: 5, windowSeconds: 60, cooldownSeconds: 60, trustedUserIds: [], trustedRoleIds: [], actionsEnabled: false, dryRun: true, responseAction: "none", quarantineRoleId: null, timeoutMinutes: 60 }, ownerId: "owner", channels: [{ id: "logs", name: "security-logs" }], roles: [], botRolePosition: 10, cases: [] }
};

describe("dashboard security summary", () => {
  it("renders the persisted score and only offers fixes backed by a matching safe action", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": {
        latestAudit: {
          score: 78,
          created_at: "2026-12-15T10:00:00.000Z",
          findings: [
            { rule: "role-permissions", roleId: "123", severity: "critical", title: "@everyone has dangerous permissions", detail: "Administrator is enabled.", fixHint: "Remove sensitive permissions." },
            { rule: "offline-bots", severity: "warning", title: "1 bot offline", detail: "Audit helper is offline.", fixHint: "Restore it or remove it." },
            { rule: "explicit-filter", severity: "warning", title: "Explicit filter below maximum", detail: "The filter is not at level 2." },
            { rule: "role-permissions", roleId: "999", severity: "warning", title: "Role Admin has sensitive permissions", detail: "No safe action exists for this role." }
          ]
        }
      },
      "/api/guilds/123/fix/actions": { actions: [{ id: "role-123" }, { id: "explicit-filter" }] }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.querySelector(".score-gauge-number")?.textContent).toBe("78");
    expect(document.querySelector(".score-gauge")?.getAttribute("aria-label")).toContain("78");
    expect(document.querySelectorAll(".security-notice")).toHaveLength(4);
    expect([...document.querySelectorAll(".security-notice button")].map(button => button.textContent)).toEqual(["Fix", "Fix"]);
    // No matching safe action (offline bot, role 999): Manual label instead of a dead Fix button.
    expect([...document.querySelectorAll(".severity-manual")].map(label => label.textContent)).toEqual(["Manual", "Manual"]);
    dom.window.close();
  });

  it("previews Proteger and requires an explicit checkbox before applying it", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/presets/preview": {
        token: "preset-preview",
        preset: "protect",
        undo: false,
        changes: [
          { setting: "Anti-nuke response", before: "Alert only", after: "remove-roles" },
          { setting: "Minimum account age", before: "0 days", after: "7 days" }
        ]
      },
      "/api/guilds/123/presets/confirm": { ok: true, activePreset: "protect", previousAvailable: true }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    document.querySelector('[data-module-target="presets"]').click();
    document.querySelector('[data-security-preset="protect"]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const confirm = document.querySelector("#security-presets .fix-preview button.primary");
    const checkbox = document.getElementById("security-preset-confirm-check");
    expect(document.querySelector("#security-presets .fix-preview").textContent).toContain("remove-roles");
    expect(confirm.disabled).toBe(true);
    expect(calls.some(call => call.url === "/api/guilds/123/presets/preview" && call.options.method === "POST")).toBe(true);
    expect(calls.some(call => call.url === "/api/guilds/123/presets/confirm")).toBe(false);
    checkbox.checked = true;
    checkbox.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const applied = calls.find(call => call.url === "/api/guilds/123/presets/confirm");
    expect(applied.options.headers["X-CSRF-Token"]).toBe("csrf");
    expect(JSON.parse(applied.options.body)).toEqual({ token: "preset-preview" });
    dom.window.close();
  });

  it("offers a preview of the previous preset only when a saved snapshot exists", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/presets": {
        ...baseResponses["/api/guilds/123/presets"],
        activePreset: "protect",
        previousAvailable: true,
        previousPreset: "watch"
      },
      "/api/guilds/123/presets/preview": {
        token: "undo-preview",
        preset: "previous",
        undo: true,
        changes: [{ setting: "Anti-nuke response", before: "remove-roles", after: "Alert only" }]
      }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.window.document.querySelector('[data-module-target="presets"]').click();
    const previous = dom.window.document.querySelector('[data-security-preset="previous"]');
    expect(previous.disabled).toBe(false);
    previous.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const preview = calls.find(call => call.url === "/api/guilds/123/presets/preview");
    expect(JSON.parse(preview.options.body).preset).toBe("previous");
    expect(dom.window.document.querySelector("#security-presets .fix-preview").textContent).toContain("Restore previous configuration");
    dom.window.close();
  });

  it("saves the selected audit-history retention period with server settings", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/settings": { settings: { guild_id: "123", log_channel_id: "logs", modules: {}, audit_history_retention_days: 0 } }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    const retention = document.getElementById("audit-history-retention");
    // Legacy "keep forever" (0) is shown as the new bounded default.
    expect(retention.value).toBe("90");
    retention.value = "30";
    retention.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    expect(document.getElementById("unsaved-bar").hidden).toBe(false);
    document.getElementById("save-changes").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const saveCall = calls.find(call => call.url === "/api/guilds/123/settings" && call.options.method === "PATCH");
    expect(JSON.parse(saveCall.options.body).audit_history_retention_days).toBe(30);
    dom.window.close();
  });

  it("requires confirmation and sends a CSRF-protected request to delete this server's audit history", async () => {
    const { dom, calls } = dashboard(baseResponses);
    dom.window.confirm = () => true;
    await new Promise(resolve => setTimeout(resolve, 0));
    const button = dom.window.document.getElementById("clear-audit-history");
    expect(button.disabled).toBe(false);
    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const deletion = calls.find(call => call.url === "/api/guilds/123/history" && call.options.method === "DELETE");
    expect(deletion).toBeTruthy();
    expect(deletion.options.headers["X-CSRF-Token"]).toBe("csrf");
    dom.window.close();
  });

  it("opens the existing preview flow for a finding with a matching #41 action without confirming it", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": {
        latestAudit: {
          score: 64,
          created_at: "2026-12-15T10:00:00.000Z",
          findings: [{ rule: "role-permissions", roleId: "123", severity: "critical", title: "@everyone permissions", detail: "Administrator is enabled." }]
        }
      },
      "/api/guilds/123/fix/actions": {
        actions: [
          { id: "role-123", title: "Remove sensitive permissions from @everyone", description: "Remove Administrator." },
          { id: "explicit-filter", title: "Raise explicit filter", description: "Set level 2." }
        ]
      },
      "/api/guilds/123/fix/preview": {
        token: "preview-token",
        action: { id: "role-123", title: "Remove sensitive permissions from @everyone", description: "Remove Administrator.", requiresDoubleConfirmation: true }
      }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.window.document.querySelector(".security-notice button").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.querySelector('[data-module-panel="fixes"]').hidden).toBe(false);
    expect(document.getElementById("fix-preview-card").classList.contains("hidden")).toBe(false);
    expect(document.getElementById("fix-description").textContent).toContain("Remove Administrator");
    expect(calls.some(call => call.url === "/api/guilds/123/fix/actions")).toBe(true);
    expect(calls.some(call => call.url === "/api/guilds/123/fix/preview")).toBe(true);
    expect(calls.some(call => call.url === "/api/guilds/123/fix/confirm")).toBe(false);
    expect(document.getElementById("fix-risk-wrap").classList.contains("hidden")).toBe(false);
    dom.window.close();
  });

  it("shows a real empty state and audit action when no audit exists, in Spanish", async () => {
    const responses = { ...baseResponses, "/api/guilds/123": { latestAudit: null } };
    const { dom } = dashboard(responses, "es");
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.querySelector(".audit-empty")?.textContent).toContain("Todavía no hay datos de auditoría");
    expect(document.querySelector(".audit-empty button")?.textContent).toBe("Ejecutar auditoría");
    expect(document.querySelector(".score-gauge")).toBeNull();
    expect(document.querySelector(".security-notices:not(.permanent-invites)")).toBeNull();
    expect(document.documentElement.lang).toBe("es");
    dom.window.close();
  });
});

describe("Anti-nuke sidebar status", () => {
  it("shows the saved active response action instead of the static alert-only label", async () => {
    const settings = {
      ...baseResponses["/api/guilds/123/antinuke"].settings,
      enabled: true,
      actionsEnabled: true,
      dryRun: false,
      responseAction: "remove-roles"
    };
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/antinuke": { ...baseResponses["/api/guilds/123/antinuke"], settings }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    const chip = dom.window.document.querySelector('[data-module-target="antinuke"] .module-chip');
    expect(chip.textContent).toBe("ACTIVE · remove-roles");
    expect(chip.getAttribute("data-en")).toBe("ACTIVE · remove-roles");
    expect(chip.getAttribute("data-es")).toBe("ACTIVE · remove-roles");
    dom.window.close();
  });

  it("keeps the alert-only label when responses are disabled or dry-run remains enabled", async () => {
    const settings = {
      ...baseResponses["/api/guilds/123/antinuke"].settings,
      enabled: true,
      actionsEnabled: true,
      dryRun: true,
      responseAction: "kick"
    };
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/antinuke": { ...baseResponses["/api/guilds/123/antinuke"], settings }
    };
    const { dom } = dashboard(responses, "es");
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(
      dom.window.document.querySelector('[data-module-target="antinuke"] .module-chip').textContent
    ).toBe("Solo alertas");
    dom.window.close();
  });
});

describe("dashboard module settings", () => {
  it("renders existing audit switches and exposes the new security presets panel", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/channels": { channels: [{ id: "logs", name: "security-logs" }] }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect([...document.querySelectorAll("[data-module]")].map(input => input.dataset.module)).toEqual(["roles", "channels", "settings", "bots", "webhooks"]);
    expect(document.querySelectorAll(".coming-soon")).toHaveLength(1);
    expect([...document.querySelectorAll(".coming-soon")].map(card => card.querySelector("h3").textContent)).toEqual(["Anti-raid"]);
    expect(document.querySelector('[data-module-target="presets"]')).not.toBeNull();
    expect(document.querySelector('[data-module-panel="presets"]')).not.toBeNull();
    expect(document.querySelectorAll("[data-security-preset]")).toHaveLength(4);
    dom.window.close();
  });

  it("shows a fixed unsaved bar, cancels local changes and persists module flags through the existing settings endpoint", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/channels": { channels: [{ id: "logs", name: "security-logs" }] }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    const roles = document.querySelector('[data-module="roles"]');
    const bar = document.getElementById("unsaved-bar");
    expect(bar.hidden).toBe(true);
    roles.click();
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain("You have unsaved changes");
    document.getElementById("cancel-changes").click();
    expect(roles.checked).toBe(true);
    expect(bar.hidden).toBe(true);
    roles.click();
    document.getElementById("save-changes").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const saveCall = calls.find(call => call.url === "/api/guilds/123/settings" && call.options.method === "PATCH");
    expect(saveCall).toBeTruthy();
    expect(JSON.parse(saveCall.options.body).modules.roles).toBe(false);
    expect(bar.hidden).toBe(true);
    dom.window.close();
  });

  it("keeps module cards and unsaved bar bilingual in Spanish", async () => {
    const responses = { ...baseResponses, "/api/guilds/123": { latestAudit: null } };
    const { dom } = dashboard(responses, "es");
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.querySelector("#settings h3")?.textContent).toBe("Módulos activos");
    document.querySelector('[data-module="bots"]').click();
    expect(document.getElementById("unsaved-bar").textContent).toContain("Hay cambios sin guardar");
    expect(document.getElementById("cancel-changes").textContent).toBe("Cancelar");
    expect(document.getElementById("save-changes").textContent).toBe("Guardar");
    dom.window.close();
  });
});

  it("uses Anti-nuke or Raid log channel when the generic dashboard setting is empty", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: { score: 80, created_at: "2026-12-16T10:00:00.000Z", findings: [] } },
      "/api/guilds/123/settings": { settings: { guild_id: "123", log_channel_id: null, modules: {} } },
      "/api/guilds/123/channels": { channels: [{ id: "logs", name: "security-logs" }] },
      "/api/guilds/123/antinuke": { ...baseResponses["/api/guilds/123/antinuke"], settings: { ...baseResponses["/api/guilds/123/antinuke"].settings, logChannelId: "logs" } },
      "/api/guilds/123/presets": { ...baseResponses["/api/guilds/123/presets"], settings: { ...baseResponses["/api/guilds/123/presets"].settings, antiNuke: { logChannelId: "logs", quarantineRoleId: null }, raid: { logChannelId: "logs" } } }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(dom.window.document.getElementById("setup-channel-status").textContent).toContain("Saved channel: #security-logs");
    dom.window.close();
  });

  it("shows actual dashboard changes and Anti-nuke cases in Logs instead of a module placeholder", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/changes": { available: true, history: [{ id: "c1", action: "fix.applied", summary: "Raise filter", actor_username: "Tester", created_at: "2026-12-17T10:00:00.000Z" }] },
      "/api/guilds/123/antinuke": { ...baseResponses["/api/guilds/123/antinuke"], cases: [{ case_number: 4, event_kind: "role-delete", severity: "S2", action_status: "dry-run", executor_id: "owner", created_at: "2026-12-17T09:00:00.000Z" }] }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.window.document.querySelector('[data-module-target="logs"]').click();
    const logs = dom.window.document.getElementById("security-logs");
    expect(logs.textContent).toContain("Fix applied: Raise filter");
    expect(logs.textContent).toContain("Anti-nuke");
    expect(logs.textContent).not.toContain("Module shell");
    dom.window.close();
  });

  it("preserves preset channel and quarantine selections when cancelling a preview", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/presets": { ...baseResponses["/api/guilds/123/presets"], channels: [{ id: "logs", name: "security-logs" }, { id: "logs-2", name: "audit-logs" }], roles: [{ id: "role-1", name: "Quarantine", position: 1 }] },
      "/api/guilds/123/presets/preview": { token: "preview-token", preset: "protect", undo: false, changes: [{ setting: "Anti-nuke", before: "off", after: "on" }] }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const document = dom.window.document;
    document.querySelector('[data-module-target="presets"]').click();
    document.getElementById("security-preset-log-channel").value = "logs-2";
    document.getElementById("security-preset-quarantine-role").value = "role-1";
    document.querySelector('[data-security-preset="protect"]').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.querySelector("#security-presets .fix-preview .actions button:not(.primary)").click();
    expect(document.getElementById("security-preset-log-channel").value).toBe("logs-2");
    expect(document.getElementById("security-preset-quarantine-role").value).toBe("role-1");
    dom.window.close();
  });

  it("reloads the remaining fix list after applying a fix", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/fix/actions": { actions: [{ id: "explicit-filter", title: "Raise filter" }] },
      "/api/guilds/123/fix/preview": { token: "fix-preview", action: { id: "explicit-filter", title: "Raise filter", description: "Raise the filter.", requiresDoubleConfirmation: false } },
      "/api/guilds/123/fix/confirm": { ok: true, undoToken: "undo-token" }
    };
    const { dom, calls } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    const document = dom.window.document;
    document.querySelector('[data-module-target="fixes"]').click();
    document.getElementById("fix-open").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.getElementById("fix-preview").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    document.getElementById("fix-confirm").click();
    await new Promise(resolve => setTimeout(resolve, 0));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(calls.filter(call => call.url === "/api/guilds/123/fix/actions").length).toBeGreaterThanOrEqual(2);
    expect(document.getElementById("fix-actions-status").textContent).toContain("Choose a fix");
    dom.window.close();
  });

describe("dashboard setup wizard", () => {
  it("derives progress from saved settings, audit history and live fix actions", async () => {
    const responses = {
      "/api/me": { user: { username: "Tester" }, csrfToken: "csrf" },
      "/api/guilds": { guilds: [{ id: "123", name: "Test server" }] },
      "/api/guilds/123": { latestAudit: { score: 82, created_at: "2026-12-16T10:00:00.000Z", findings: [] } },
      "/api/guilds/123/history": { history: [] },
      "/api/guilds/123/settings": { settings: { guild_id: "123", log_channel_id: "456", modules: {} } },
      "/api/guilds/123/channels": { channels: [{ id: "456", name: "security-logs" }] }
    };
    const calls = [];
    const dom = new JSDOM(html, {
      url: "https://hexguard.example/dashboard",
      runScripts: "outside-only",
      beforeParse(window) {
        window.fetch = async (url, options = {}) => {
          calls.push({ url: String(url), method: options.method || "GET" });
          const data = String(url).endsWith("/fix/actions") ? { actions: [{ id: "fix-1", title: "Restrict role" }] } : responses[String(url)] ?? {};
          return { ok: true, json: async () => data };
        };
        window.localStorage.setItem("hexguard-dashboard-language", "en");
      }
    });
    dom.window.eval(script);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.getElementById("setup-progress").value).toBe(4);
    expect(document.getElementById("setup-progress-label").textContent).toBe("4/4");
    expect(document.getElementById("setup-step-channel").dataset.state).toBe("complete");
    expect(document.getElementById("setup-step-audit").dataset.state).toBe("complete");
    expect(document.getElementById("setup-step-fixes").dataset.state).toBe("complete");
    expect(document.getElementById("setup-step-ready").dataset.state).toBe("complete");
    expect(calls.some(call => call.url === "/api/guilds/123/fix/actions" && call.method === "POST")).toBe(true);
    dom.window.close();
  });

  it("does not claim progress when the server has no saved channel or audit", async () => {
    const responses = {
      "/api/me": { user: { username: "Tester" }, csrfToken: "csrf" },
      "/api/guilds": { guilds: [{ id: "123", name: "Test server" }] },
      "/api/guilds/123": { latestAudit: null },
      "/api/guilds/123/history": { history: [] },
      "/api/guilds/123/settings": { settings: { guild_id: "123", log_channel_id: null, modules: {} } },
      "/api/guilds/123/channels": { channels: [{ id: "456", name: "general" }] }
    };
    const calls = [];
    const dom = new JSDOM(html, {
      url: "https://hexguard.example/dashboard",
      runScripts: "outside-only",
      beforeParse(window) {
        window.fetch = async (url, options = {}) => {
          calls.push(String(url));
          return { ok: true, json: async () => responses[String(url)] ?? {} };
        };
        window.localStorage.setItem("hexguard-dashboard-language", "en");
      }
    });
    dom.window.eval(script);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { document } = dom.window;
    expect(document.getElementById("setup-progress").value).toBe(0);
    expect(document.getElementById("setup-step-channel").dataset.state).toBe("current");
    expect(document.getElementById("setup-step-audit").dataset.state).toBe("pending");
    expect(document.getElementById("setup-step-fixes").dataset.state).toBe("pending");
    expect(calls.some(url => url.endsWith("/fix/actions"))).toBe(false);
    dom.window.close();
  });
});

describe("dashboard change history", () => {
  it("shows who changed what and when, with localized labels", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123/changes": {
        available: true,
        history: [{ actor_id: "42", actor_username: "Moderator", action: "module.toggled", summary: "webhooks module disabled", created_at: "2026-12-16T10:00:00.000Z", details: { field: "webhooks", before: true, after: false } }]
      }
    };
    const { dom } = dashboard(responses, "es");
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(dom.window.document.querySelector('[data-module-panel="changes"] h2')?.textContent).toBe("Historial de cambios");
    expect(dom.window.document.getElementById("changes").textContent).toContain("Moderator");
    expect(dom.window.document.getElementById("changes").textContent).toContain("webhooks desactivado");
    dom.window.close();
  });

  it("shows a bilingual setup warning when the change-history table is missing", async () => {
    const responses = {
      ...baseResponses,
      "/api/guilds/123/changes": { available: false, history: [] }
    };
    const { dom } = dashboard(responses);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(dom.window.document.getElementById("changes").textContent).toContain("not available yet");
    dom.window.close();
  });
});

describe("personal data controls", () => {
  it("requires the exact DELETE MY DATA phrase and calls the authenticated deletion endpoint", async () => {
    const { dom, calls } = dashboard(baseResponses);
    dom.window.confirm = () => true;
    await new Promise(resolve => setTimeout(resolve, 0));
    const { document } = dom.window;
    document.querySelector('[data-module-target="account"]').click();
    const input = document.getElementById("delete-personal-data-confirm");
    const button = document.getElementById("delete-personal-data");
    expect(button.disabled).toBe(true);
    input.value = "delete my data";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    expect(button.disabled).toBe(true);
    input.value = "DELETE MY DATA";
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    expect(button.disabled).toBe(false);
    button.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const deletion = calls.find(call => call.url === "/api/privacy/data" && call.options.method === "DELETE");
    expect(deletion).toBeTruthy();
    expect(deletion.options.headers["X-CSRF-Token"]).toBe("csrf");
    expect(JSON.parse(deletion.options.body)).toEqual({ confirmation: "DELETE MY DATA" });
    dom.window.close();
  });
});
