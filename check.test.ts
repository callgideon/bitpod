// The repository check's own test: every package under the root keeps the root's Node floor, so `npm run check`
// on that floor runs them all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const read = (f: string) => JSON.parse(readFileSync(f, "utf8"));

test("every package keeps the root's Node floor", () => {
  const floor = read("package.json").engines.node;
  for (const d of readdirSync(".", { withFileTypes: true }))
    if (d.isDirectory() && d.name !== "node_modules" && existsSync(`${d.name}/package.json`))
      assert.equal(read(`${d.name}/package.json`).engines?.node, floor, d.name);
});
