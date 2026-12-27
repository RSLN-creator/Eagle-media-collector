#!/usr/bin/env node
// One cross-platform verification entry point; never opens X or Eagle.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const args = process.argv.slice(2);
const usage = "Usage: node tools/verify.cjs [--browser [executable]]";
if (args[0] === "--help" || args[0] === "-h") {
  console.log(usage);
  process.exit(0);
}
if (args.length && (args[0] !== "--browser" || args.length > 2 || args[1]?.startsWith("--"))) {
  console.error(usage);
  process.exit(2);
}
function run(label, argv) {
  console.log("\n=== " + label + " ===");
  const result = spawnSync(process.execPath, argv, { cwd: root, stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) {
    console.error("Failed: " + label);
    process.exit(result.status ?? 1);
  }
}
const source = [
  "save-twitter-media-to-eagle.user.js",
  "patches/patch-edge-extension.js",
  "patches/patch-zen-extension.js"
];
for (const file of source) run("Syntax: " + file, ["--check", file]);
run("Userscript metadata", ["docs/check-userscript-metadata.js"]);
run("Publishing copy", ["docs/check-greasy-fork-description.js"]);
const unitTests = fs.readdirSync(path.join(root, "tests")).filter(name => name.endsWith(".test.cjs")).sort();
if (!unitTests.length) {
  console.error("No Node tests found");
  process.exit(2);
}
run("Offline Node regressions", ["--test", ...unitTests.map(name => path.join("tests", name))]);
if (args[0] === "--browser") run("Offline browser fixtures", ["tests/run-browser-fixtures.cjs", ...args.slice(1)]);
else console.log("\nBrowser fixtures not run. Add --browser for the full local check.");
console.log("\nVerification completed. Live X/Eagle integration is not covered.");
