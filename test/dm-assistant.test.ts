import { describe, expect, it } from "vitest";
import {
  DM_ASSISTANT_POLICY,
  isSpanishRequest,
  noFixesReply,
  selectAllowedFixIds,
} from "../src/dm-assistant.js";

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
    expect(
      selectAllowedFixIds(
        ["role-1", "role-1", "explicit-filter"],
        ["role-1", "explicit-filter"],
      ),
    ).toEqual(["role-1", "explicit-filter"]);
    expect(selectAllowedFixIds(["invented-action"], ["role-1"])).toBeNull();
  });

  it("rejects malformed model output and caps the plan at five actions", () => {
    expect(selectAllowedFixIds("role-1", ["role-1"])).toBeNull();
    expect(
      selectAllowedFixIds(
        ["a", "b", "c", "d", "e", "f"],
        ["a", "b", "c", "d", "e", "f"],
      ),
    ).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("detects Spanish requests with whole-word matching", () => {
    expect(isSpanishRequest("quiero arreglar la seguridad del servidor")).toBe(true);
    expect(isSpanishRequest("puedes revisar los permisos del canal")).toBe(true);
    expect(isSpanishRequest("server settings")).toBe(false);
    expect(isSpanishRequest("canalizacion")).toBe(false);
  });

  it("returns a friendly no-fixes message with the current score in the user's language", () => {
    expect(noFixesReply(94, false)).toBe(
      "Your server looks good, nothing to fix. Current score: 94/100.",
    );
    expect(noFixesReply(87, true)).toBe(
      "Tu servidor está bien, no hay nada que arreglar. Puntuación actual: 87/100.",
    );
  });

  it("requires confirmation and provides undo", () => {
    expect(DM_ASSISTANT_POLICY.confirmationRequired).toBe(true);
    expect(DM_ASSISTANT_POLICY.undoAvailable).toBe(true);
    expect(DM_ASSISTANT_POLICY.allowedActionsSource).toBe("buildFixActions");
  });
});
