import { readFile } from "node:fs/promises";
import path from "node:path";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it } from "vitest";

const docs = path.resolve("docs");
const pages = ["index.html", "features.html", "guide.html", "dashboard.html", "roadmap.html", "community.html", "privacy.html", "terms.html", "legal.html", "commands.html", "changelog.html"];
const siteJs = await readFile(path.join(docs, "site.js"), "utf8");
const homeJs = await readFile(path.join(docs, "home.js"), "utf8");
const siteCss = await readFile(path.join(docs, "style.css"), "utf8");
const homepageHtml = await readFile(path.join(docs, "index.html"), "utf8");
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
  dom.window.eval(homeJs);
  dom.window.eval(auditDemoJs);
  return { dom, errors };
}

describe("homepage responsive visual rules", () => {
  it("keeps the announcement dismiss control compact and inside the mobile layout", () => {
    const dom = new JSDOM("<!doctype html><div class='announcement'><p>v0.2 <a>Read changelog</a></p><button class='announcement-close' aria-label='Dismiss announcement'>Dismiss</button></div>");
    const { document } = dom.window;
    expect(document.querySelector(".announcement-close").getAttribute("aria-label")).toBe("Dismiss announcement");
    expect(siteCss).toContain(".announcement-close::before");
    expect(siteCss).toContain("@media(max-width:560px)");
    expect(siteCss).toContain(".announcement{\n    display:flex;");
    dom.window.close();
  });

  it("stacks section labels and uses the transparent Sentinel asset without image masks", () => {
    expect(siteCss).toContain(".section-heading{\n  display:flex;\n  flex-direction:column;");
    expect(siteCss).not.toMatch(/(?:-webkit-)?mask-image:[^;}]*radial-gradient/i);
    expect(homepageHtml.match(/(?:src|href)="centinel-transparent[.]webp"/g)).toHaveLength(3);
    expect(homepageHtml).not.toMatch(/(?:src|href)="centinel-transparent[.]png"/);
    expect(homepageHtml).not.toContain("Centinel.png");
    expect(siteCss).toContain(".hero-actions .button-ghost .play-icon");
  });
});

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
    expect(document.querySelector(".hero .eyebrow [data-en][data-es]").textContent).toBe("SEGURIDAD EN DISCORD · PARA ADMINISTRADORES");
    expect(storage.get("hexguard-language")).toBe("es");

    first.dom.window.close();
    const next = await loadPage("features.html");
    const nextDocument = next.dom.window.document;
    expect(nextDocument.documentElement.lang).toBe("es");
    expect(nextDocument.querySelector(".page > .eyebrow [data-en][data-es]").textContent).toBe("LA AUDITORÍA · 31 COMPROBACIONES");

    const menuButton = nextDocument.querySelector(".home-menu-toggle");
    menuButton.click();
    expect(menuButton.getAttribute("aria-expanded")).toBe("true");
    expect(nextDocument.querySelector(".home-nav").classList.contains("menu-open")).toBe(true);
    expect(next.errors).toEqual([]);
    next.dom.window.close();
  });
});
