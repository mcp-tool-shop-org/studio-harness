import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { selectPins } from "../../scripts/fetch-pins.mjs";

const pins = JSON.parse(readFileSync(new URL("../../pins.json", import.meta.url)));

test("all four approved repos and full commit IDs are mandatory", () => {
  assert.throws(() => selectPins({ tools: {} }), /all four/);
  for (const change of [{ repo: "other" }, { sha: "main" }, { sha: null }]) {
    const copy = structuredClone(pins);
    Object.assign(copy.tools.cognate, change);
    assert.throws(() => selectPins(copy), /Invalid repository or SHA/);
  }
});

test("one exact candidate is selected without changing checked-in pins", () => {
  const sha = "a".repeat(40);
  const result = selectPins(pins, "attestia=" + sha);
  assert.equal(result.attestia.sha, sha);
  assert.notEqual(pins.tools.attestia.sha, sha);
  assert.deepEqual(result.cognate, pins.tools.cognate);
  for (const bad of ["attestia=main", "unknown=" + sha, "cognate=" + sha + "=extra"]) {
    assert.throws(() => selectPins(pins, bad), /Expected override/);
  }
});
