import { readFile } from "node:fs/promises";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it } from "vitest";

const docs = path.resolve("docs");
const pages = ["index.html", "features.html", "guide.html", "dashboard.html", "roadmap.html", "community.html", "privacy.html", "terms.html", "legal.html"];
const siteJs = await readFile(path.join(docs, "site.js"), "utf8");
const auditDemoJs = await readFile(path.join(docs, "audit-demo.js"), "utf8");
const storage = new Map();
const localStorage = {
  getItem: (key) => storage.has(key) ? storage.get(key) : null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear()
};

async function loadPage(page) {
  const html = await readFile(path.join(docs, page), "utf8");
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => errors.push(error.message));
  const dom = new JSDOM(html, {
    url: `https://hexguard.example/${page}`,
    runScripts: "outside-only",
    virtualConsole,
    beforeParse(window) {
      Object.defineProperty(window, "localStorage", { configurable: true, value: localStorage });
      window.matchMedia = () => ({ matches: false, addEventListener() {} });
      window.IntersectionObserver = class {
        observe() {}
        unobserve() {}
      };
      window.scrollTo = () => {};
    }
  });
  dom.window.eval(siteJs);
  dom.window.eval(auditDemoJs);
  return { dom, errors };
}

describe("website client JavaScript", () => {
  it("loads all canonical pages without syntax or runtime errors", async () => {
    for (const page of pages) {
      const { dom, errors } = await loadPage(page);
      expect(errors, page).toEqual([]);
      expect(dom.window.document.documentElement.lang, page).toBe("en");
      dom.window.close();
    }
  });

  it("runs the audit, previews a fix, confirms it, and supports undo", async () => {
    const { dom } = await loadPage("index.html");
    const root = dom.window.document.querySelector("[data-audit-demo]");
    root.querySelector("[data-demo-start]").click();
    expect(root.querySelector("[data-demo-audit]").hidden).toBe(false);
    root.querySelector("[data-demo-next]").click();
    expect(root.querySelector("[data-demo-preview]").hidden).toBe(false);
    root.querySelector("[data-demo-confirm]").click();
    expect(root.querySelector("[data-demo-applied]").hidden).toBe(false);
    root.querySelector("[data-demo-undo]").click();
    expect(root.querySelector("[data-demo-applied]").hidden).toBe(false);
    expect(root.querySelector("[data-demo-status]").textContent).toContain("undone");
    dom.window.close();
  });

  it("switches to Spanish, persists across navigation, and opens the mobile menu", async () => {
    storage.clear();
    const first = await loadPage("index.html");
    const { document } = first.dom.window;
    const toggle = document.getElementById("lang");
    expect(toggle).not.toBeNull();
    toggle.click();
    expect(document.documentElement.lang).toBe("es");
    expect(document.querySelector("[data-en][data-es]").textContent).toBe("AUDITORÍA DE SEGURIDAD");
    expect(storage.get("hexguard-language")).toBe("es");

    first.dom.window.close();
    const next = await loadPage("features.html");
    const nextDocument = next.dom.window.document;
    expect(nextDocument.documentElement.lang).toBe("es");
    expect(nextDocument.querySelector("[data-en][data-es]").textContent).toBe("AUDITORÍA DE SEGURIDAD");

    const menuButton = nextDocument.querySelector(".menu-toggle");
    menuButton.click();
    expect(menuButton.getAttribute("aria-expanded")).toBe("true");
    expect(nextDocument.querySelector(".top").classList.contains("menu-open")).toBe(true);
    expect(next.errors).toEqual([]);
    next.dom.window.close();
  });
});
