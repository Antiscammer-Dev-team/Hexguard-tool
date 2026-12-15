import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const docsDir = path.resolve("docs");
const pages = (await readdir(docsDir)).filter((name) => name.endsWith(".html")).sort();
const failures = [];
const css = await readFile(path.join(docsDir, "style.css"), "utf8");
const siteJs = await readFile(path.join(docsDir, "site.js"), "utf8");

for (const page of pages) {
  const source = await readFile(path.join(docsDir, page), "utf8");
  if (!source.includes('<meta name="viewport"')) failures.push(page + ": missing responsive viewport metadata");
  if (!source.includes('class="menu-toggle"') || !source.includes('id="primary-nav"')) failures.push(page + ": missing accessible mobile navigation");
  if (!source.includes('href="dashboard.html"')) failures.push(page + ": missing Dashboard navigation link");
  const attribute = /\bdata-(?:en|es)\s*=\s*"([^"]*)"/g;
  for (const match of source.matchAll(attribute)) {
    if (/[<"]/.test(match[1])) failures.push(page + ": HTML or a quote inside " + match[0].slice(0, 32));
    const afterValue = source[match.index + match[0].length];
    if (afterValue && !/[\s/>]/.test(afterValue)) failures.push(page + ": malformed quoted translation attribute near " + match[0].slice(0, 32));
  }
}

for (const [width, breakpoint] of [[375, "639px"], [768, "800px"], [1280, "1100px"], [1920, "1600px"]]) {
  if (!css.includes("@media(max-width:" + breakpoint + ")") && !css.includes("@media(min-width:" + breakpoint + ")")) failures.push("Responsive breakpoint missing for " + width + "px viewport");
}
if (!siteJs.includes("menuButton?.addEventListener") || !siteJs.includes("aria-expanded")) failures.push("Mobile navigation toggle behavior is missing");

if (failures.length) {
  console.error("Invalid documentation translation attributes:\n" + failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Checked " + pages.length + " documentation pages: data-en/data-es attributes are plain text.");
}
