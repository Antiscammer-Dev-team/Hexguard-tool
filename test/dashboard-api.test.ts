import { describe, expect, it } from "vitest";
import { DASHBOARD_SECURITY } from "../src/dashboard-api.js";
describe("dashboard session security",()=>{
 it("uses a same-origin HttpOnly Secure Lax cookie",()=>{
  expect(DASHBOARD_SECURITY.sessionCookie).toContain("HttpOnly");
  expect(DASHBOARD_SECURITY.sessionCookie).toContain("Secure");
  expect(DASHBOARD_SECURITY.sessionCookie).toContain("SameSite=Lax");
  expect(DASHBOARD_SECURITY.sameOrigin).toBe(true);
 });
 it("requests only the minimum Discord OAuth scopes",()=>{
  expect(DASHBOARD_SECURITY.oauthScopes).toEqual(["identify","guilds"]);
 });
});