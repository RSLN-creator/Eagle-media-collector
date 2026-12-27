const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const checker = path.resolve(__dirname, "../docs/check-greasy-fork-description.js");
const fence = "```";
const doc = body => ["# Publishing guide", "## 附加信息", fence + "text", body, fence, ""].join("\n");

function check(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eagle-doc-check-"));
  try {
    const file = path.join(dir, "copy.md");
    fs.writeFileSync(file, body, "utf8");
    const r = spawnSync(process.execPath, [checker, file], { encoding: "utf8" });
    if (r.error) throw r.error;
    return r.status;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("additional_info is not subject to the 500-character metadata description limit", () => {
  assert.equal(check(doc("字".repeat(501) + "\n[Link](https://example.invalid)")), 0);
});

test("the separate 50,000-character publishing copy limit is enforced", () => {
  assert.equal(check(doc("x".repeat(50000))), 0);
  assert.equal(check(doc("x".repeat(50001))), 1);
});

test("wrong section or incomplete copy is rejected", () => {
  assert.equal(check(doc("abc").replace("附加信息", "元数据")), 2);
  assert.equal(check(doc(" ")), 2);
  assert.equal(check(["## 附加信息", fence + "text", "missing close"].join("\n")), 2);
});
