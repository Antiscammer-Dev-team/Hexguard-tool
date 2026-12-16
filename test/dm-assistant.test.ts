import { describe, expect, it } from "vitest";
import { DM_ASSISTANT_POLICY, selectAllowedFixIds } from "../src/dm-assistant.js";

describe("DM assistant safety policy", () => {
  it("uses DMs without the Message Content privileged intent", () => {
    expect(DM_ASSISTANT_POLICY.intents).toEqual(["DirectMessages"]);
    expect(DM_ASSISTANT_POLICY.partials).toEqual(["Channel"]);
  });
  it("is limited to ten daily Gemini requests and memory-only sessions", () => {
    expect(DM_ASSISTANT_POLICY.dailyLimit).toBe(10);
    expect(DM_ASSISTANT_POLICY.sessionStorage).toBe("memory-only");
    expect(DM_ASSISTANT_POLICY.quotaStorage).toBe("daily-counter-only");
  });
  it("allows only exact IDs already present in /fix and deduplicates them", () => {
    expect(selectAllowedFixIds(["role-1", "role-1", "explicit-filter"], ["role-1", "explicit-filter"]))
      .toEqual(["role-1", "explicit-filter"]);
    expect(selectAllowedFixIds(["invented-action"], ["role-1"])).toBeNull();
  });
  it("rejects malformed model output and caps the plan at five actions", () => {
    expect(selectAllowedFixIds("role-1", ["role-1"])).toBeNull();
    expect(selectAllowedFixIds(["a", "b", "c", "d", "e", "f"], ["a", "b", "c", "d", "e", "f"]))
      .toEqual(["a", "b", "c", "d", "e"]);
  });
  it("requires confirmation and provides undo", () => {
    expect(DM_ASSISTANT_POLICY.confirmationRequired).toBe(true);
    expect(DM_ASSISTANT_POLICY.undoAvailable).toBe(true);
    expect(DM_ASSISTANT_POLICY.allowedActionsSource).toBe("buildFixActions");
  });
});