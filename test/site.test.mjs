import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { JSDOM, VirtualConsole } from "jsdom";
import { describe, expect, it } from "vitest";

const docs = path.resolve("docs");
const pages = ["index.html", "features.html", "guide.html", "dashboard.html", "roadmap.html", "community.html", "privacy.html", "terms.html", "legal.html", "commands.html", "changelog.html"];
const siteJs = await readFile(path.join(docs, "site.js"), "utf8");
const homeJs = await readFile(path.join(docs, "home.js"), "utf8");
const siteCss = await readFile(path.join(docs, "style.css"), "utf8");
const homepageHtml = await readFile(path.join(docs, "index.html"), "utf8");
const telemetryJs = await readFile(path.join(docs, "telemetry.js"), "utf8");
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
  it("renders the AntiScammer partner section with a safe external link and local logo", async () => {
    const { dom, errors } = await loadPage("community.html");
    const { document } = dom.window;
    const section = document.querySelector("#partners");
    const link = section?.querySelector('a[href="https://antiscammer.app"]');
    expect(section?.querySelector("h2")?.textContent).toBe("Partners");
    expect(section?.querySelector("h2#partners-heading")).not.toBeNull();
    expect(section?.querySelector('img[src="media/partners/antiscammer.png"]')).not.toBeNull();
    expect(link?.textContent).toBe("Visit AntiScammer");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener");
    expect(section?.textContent).toContain("Real-time scam detection for Discord. When a scammer is caught in one server, every protected server is warned.");
    expect(section?.textContent).toContain("Partner since December 2026");
    expect(errors).toEqual([]);
    dom.window.close();
  });

  it("loads all canonical pages without syntax or runtime errors", async () => {
    for (const page of pages) {
      const { dom, errors } = await loadPage(page);
      expect(errors, page).toEqual([]);
      expect(dom.window.document.documentElement.lang, page).toBe("en");
      dom.window.close();
    }
  });

  it("parses the telemetry bootstrap and contains no literal backslash-n", () => {
    expect(telemetryJs).not.toContain("\\n");
    expect(() => new vm.Script(telemetryJs, { filename: "docs/telemetry.js" })).not.toThrow();
    expect(telemetryJs).toContain(String.raw`const TOKEN = /\b(?:mfa\.[\w-]{20,}`);
  });

  it("loads the external privacy-safe telemetry bootstrap on canonical pages", async () => {
    for (const page of pages) {
      const html = await readFile(path.join(docs, page), "utf8");
      expect(html, page).toContain("telemetry.js?v=20261220");
    }
    const privacy = await readFile(path.join(docs, "privacy.html"), "utf8");
    expect(privacy).toContain("Version 1.14");
    expect(privacy).toContain("PostHog (EU) and Sentry (EU)");
    expect(privacy).toContain("PostHog utiliza persistencia en memoria");
    expect(telemetryJs).toContain("persistence: 'memory'");
    expect(telemetryJs).toContain("disable_session_recording: true");
    expect(telemetryJs).toContain("respect_dnt: true");
    expect(telemetryJs).toContain("beforeSend: (event) => scrub(event)");
    expect(telemetryJs).toContain("bundle.tracing.min.js");
    expect(telemetryJs).toContain("browserTracingIntegration()");
    expect(telemetryJs).toContain("tracesSampleRate: 0.1");
    expect(telemetryJs).not.toContain("replayIntegration");
  });

  it("keeps one proof on the homepage and moves the drill to the speed page", async () => {
    const speed = await readFile(path.join(docs, "speed.html"), "utf8");
    expect(homepageHtml.match(/<video/g)?.length).toBe(1);
    expect(homepageHtml).not.toContain("data-drill");
    expect(homepageHtml).not.toContain("data-audit-demo");
    expect(homepageHtml).not.toContain('id="audit-walkthrough"');
    expect(speed).toContain("data-drill");
    expect(speed).toContain("drill.js");
  });

  it("keeps the Centinel chibis decorative", () => {
    const chibis = homepageHtml.match(/<img class="chibi [^>]*>/g) ?? [];
    expect(chibis.length).toBeGreaterThanOrEqual(4);
    for (const tag of chibis) {
      expect(tag).toContain('alt=""');
      expect(tag).toContain('aria-hidden="true"');
    }
  });

  it("switches to Spanish, persists across navigation, and opens the mobile menu", async () => {
    storage.clear();
    const first = await loadPage("index.html");
    const { document } = first.dom.window;
    const toggle = document.getElementById("lang");
    expect(toggle).not.toBeNull();
    toggle.click();
    expect(document.documentElement.lang).toBe("es");
    expect(document.querySelector(".hero .eyebrow [data-en][data-es]").textContent).toBe("ANTI-NUKE Y PROTECCIÓN ANTI-RAID PARA DISCORD");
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
