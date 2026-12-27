const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("the fork install link and documented current version match the shipped script", () => {
  const version = read("save-twitter-media-to-eagle.user.js").match(/^\/\/\s*@version\s+(\d+\.\d+\.\d+)\s*$/m)?.[1];
  assert.ok(version, "userscript version missing");
  const readme = read("README.md");
  assert.ok(readme.includes("当前版本：" + version), "README version missing or stale");
  assert.ok(readme.includes("https://raw.githubusercontent.com/RSLN-creator/Eagle-media-collector/main/save-twitter-media-to-eagle.user.js"), "README points to the wrong fork or install file");
});

test("current README and maintenance guides have no broken local links", () => {
  const guides = ["README.md", "docs/ARCHITECTURE.md", "docs/MAINTENANCE.md", "docs/CHANGELOG.md", "docs/open-issues.md", "docs/deferred.md", "docs/extension-patches.md", "docs/greasy-fork-description.md", "tests/README.md"];
  for (const file of guides) {
    for (const [, href] of read(file).matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(href)) continue;
      const target = path.resolve(root, path.dirname(file), decodeURIComponent(href.split("#")[0]));
      assert.ok(!path.relative(root, target).startsWith(".."), file + ": link escapes repository");
      assert.ok(fs.existsSync(target), file + ": broken relative link " + href);
    }
  }
});
