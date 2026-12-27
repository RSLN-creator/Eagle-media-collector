// Validate the dedicated Greasy Fork additional_info block in repository docs.
// @description is separately validated by check-userscript-metadata.js.
// additional_info is a different field: Markdown-capable, up to 50,000 chars.
const fs = require("node:fs");
const path = require("node:path");

const LIMIT = 50000;
const file = process.argv[2] || path.join(__dirname, "greasy-fork-description.md");

let md;
try {
  md = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
} catch (error) {
  console.error("Cannot read publishing copy: " + error.message);
  process.exit(2);
}
// The heading must be exact, with a complete fenced block before the next
// heading; don't accidentally validate a metadata example elsewhere.
const sections = md.split(/^##\s+/m);
const section = sections.find(s => s.split("\n", 1)[0].trim() === "附加信息");
const block = section?.match(/^```text\s*\n([\s\S]*?)\n```\s*$/m);
const body = block?.[1]?.trim();
if (!body) {
  console.error("Missing non-empty text block under '## 附加信息'.");
  process.exit(2);
}
const length = Array.from(body).length;
console.log(path.relative(process.cwd(), file) + ": additional_info " + length + " / " + LIMIT + " characters");
if (length > LIMIT) {
  console.error("additional_info exceeds the 50,000-character limit.");
  process.exit(1);
}
console.log("PASS: additional_info length. Metadata description is checked separately.");
