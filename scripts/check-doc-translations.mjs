import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

const docsDir = path.resolve("docs");
const pages = (await readdir(docsDir)).filter((name) => name.endsWith(".html")).sort();
const failures = [];

for (const page of pages) {
  const source = await readFile(path.join(docsDir, page), "utf8");
  const attribute = /\bdata-(?:en|es)\s*=\s*"([^"]*)"/g;
  for (const match of source.matchAll(attribute)) {
    if (/[<"]/.test(match[1])) failures.push(page + ": HTML or a quote inside " + match[0].slice(0, 32));
    const afterValue = source[match.index + match[0].length];
    if (afterValue && !/[\s/>]/.test(afterValue)) failures.push(page + ": malformed quoted translation attribute near " + match[0].slice(0, 32));
  }
}

if (failures.length) {
  console.error("Invalid documentation translation attributes:\n" + failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Checked " + pages.length + " documentation pages: data-en/data-es attributes are plain text.");
}
