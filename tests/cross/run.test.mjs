import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { pinnedSources } from "../../scripts/fetch-pins.mjs";

const sources = pinnedSources();
const load = (tool, path) => import(pathToFileURL(join(sources[tool], path)).href);
const { InMemoryEventStore, verifyHashChain } = await load("attestia", "packages/event-store/dist/index.js");
const bridge = await load("cognate", "packages/repomesh-bridge/dist/index.js");
const { canonicalizeForHash } = await load("repomesh", "ledger/scripts/canonicalize.mjs");
const digest = value => createHash("sha256").update(canonicalizeForHash(value)).digest("hex");

function python(code, input) {
  return execFileSync("uv", ["run", "--python", "3.13", "--no-sync", "--offline", "python", "-c", code], {
    cwd: sources.interlock, encoding: "utf8", input: JSON.stringify(input), timeout: 15000,
  });
}

test("Interlock receipt binds to a Cognate outcome in RepoMesh and Attestia", () => {
  // Use the pinned synthetic factory. Keep machine paths and model identifiers out of the replay.
  const receipt = JSON.parse(python(`
import json
from tests.support import row
from interlock.receipt import validate_row
r = row(device="CPU", provenance={"source_receipt_path":"synthetic.json","commit_sha":"a"*40})
r["model"]["repo_or_tag"] = "synthetic"
validate_row(r)
print(json.dumps(r))
`));
  const base = {
    repo: "synthetic/fixture", version: "1.0.0", commit: "a".repeat(40),
    timestamp: "2026-10-09T00:00:00Z", runId: "synthetic-1",
  };
  const pre = bridge.buildRunPreRegisteredEvent({ ...base, digestSha256: digest(receipt.settings) });
  const outcome = bridge.buildRunOutcomeEvent({
    ...base, preRegSha256: pre.canonicalHash, outcomeSha256: digest(receipt),
  });
  const schema = JSON.parse(readFileSync(join(sources.repomesh, "schemas/event.schema.json")));
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const store = new InMemoryEventStore();
  for (const { event, canonicalHash } of [pre, outcome]) {
    assert.equal(digest(event), canonicalHash);
    const signed = bridge.signRepomeshEvent(event, { keyId: "synthetic", privateKey });
    assert.equal(bridge.verifyRepomeshEventSignature(signed, publicKey), true);
    python(`
import json, sys
from jsonschema import Draft202012Validator
schema, event = json.load(sys.stdin)
Draft202012Validator(schema).validate(event)
`, [schema, signed]);
    store.append("runs", [{
      type: event.attestations[0].type, payload: signed,
      metadata: {
        eventId: canonicalHash, source: "cognate", actor: "fixture",
        timestamp: base.timestamp, correlationId: base.runId,
      },
    }]);
  }
  const log = store.readAll();
  assert.deepEqual(log.map(row => row.event.type), ["run.preregistered", "run.outcome"]);
  assert.equal(verifyHashChain(log).valid, true);
  const result = log[1].event.payload.attestations[0];
  assert.equal(result.sha256, digest(receipt));
  assert.equal(result.uri, "urn:cognate:run:outcome:" + base.runId + ":prereg:" + pre.canonicalHash);
});
