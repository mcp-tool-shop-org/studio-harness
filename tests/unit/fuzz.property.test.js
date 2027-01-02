import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { CLASS_PATTERNS, scanText } from "../../scripts/scan.mjs";

const KNOWN_CLASSES = new Set([...CLASS_PATTERNS.map(([cls]) => cls), "email"]);
const j = (...parts) => parts.join("");
const FUZZ_SEED = 20260401;

// Assembled at run time so this file stays clean under scripts/scan.mjs while guaranteeing hit-path coverage.
const hitTokenArb = fc.oneof(
  fc
    .stringMatching(/^[A-Za-z][A-Za-z0-9._-]{1,12}$/)
    .filter((u) => !/^(?:Public|Default|All)$/i.test(u))
    .map((u) => j("/home/", u, "/work")),
  fc.stringMatching(/^[A-Za-z0-9]{32,36}$/).map((s) => j("hf", "_", s)),
  fc
    .tuple(
      fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,8}$/),
      fc.stringMatching(/^[A-Za-z][A-Za-z0-9-]{1,8}$/).filter((d) => !["example", "mcptoolshop"].includes(d.toLowerCase())),
    )
    .map(([local, dom]) => j(local, "@", dom, ".invalid")),
  fc.constant(j("100", ".90.12.34")),
);

const mixedLineArb = fc.oneof(
  fc.string({ maxLength: 100 }).filter((s) => !/[\r\n]/.test(s)),
  fc.tuple(hitTokenArb, hitTokenArb).map(([a, b]) => `${a} ${b}`),
);

test("fuzz: scanText never crashes and always returns valid deduplicated {line, cls} hits", () => {
  let totalHitsChecked = 0;
  let multiHitLinesChecked = 0;
  const docArb = fc.oneof(
    fc.string({ maxLength: 500 }),
    fc.array(mixedLineArb, { minLength: 1, maxLength: 12 }).map((lines) => lines.join("\n")),
  );

  fc.assert(
    fc.property(docArb, (text) => {
      const hits = scanText(text);
      assert.ok(Array.isArray(hits));
      const lineCount = text.split(/\r?\n/).length;
      const seen = new Set();
      const byLine = new Map();
      for (const h of hits) {
        assert.deepEqual(Object.keys(h).sort(), ["cls", "line"]);
        assert.ok(Number.isInteger(h.line) && h.line >= 1 && h.line <= lineCount);
        assert.ok(KNOWN_CLASSES.has(h.cls), `unexpected class: ${h.cls}`);
        const key = `${h.line}:${h.cls}`;
        assert.ok(!seen.has(key), `duplicate hit: ${key}`);
        seen.add(key);
        byLine.set(h.line, (byLine.get(h.line) ?? 0) + 1);
        totalHitsChecked += 1;
      }
      for (const count of byLine.values()) {
        if (count > 1) multiHitLinesChecked += 1;
      }
    }),
    { seed: FUZZ_SEED, numRuns: 300 },
  );

  assert.ok(totalHitsChecked > 0, "expected fuzz property to exercise non-empty hit assertions");
  assert.ok(multiHitLinesChecked > 0, "expected fuzz property to exercise multi-hit lines");
});

test("fuzz: scanText produces identical hits for LF and CRLF line endings", () => {
  let nonEmptyComparisons = 0;
  fc.assert(
    fc.property(fc.array(mixedLineArb, { minLength: 1, maxLength: 15 }), (lines) => {
      const lf = scanText(lines.join("\n"));
      const crlf = scanText(lines.join("\r\n"));
      assert.deepEqual(lf, crlf);
      if (lf.length > 0) nonEmptyComparisons += 1;
    }),
    { seed: FUZZ_SEED + 1, numRuns: 200 },
  );
  assert.ok(nonEmptyComparisons > 0, "expected LF/CRLF fuzz property to compare non-empty hit lists");
});

test("fuzz: scanText catches home-paths even when percent-encoded alongside stray % characters", () => {
  const userArb = fc
    .stringMatching(/^[A-Za-z][A-Za-z0-9._-]{1,18}$/)
    .filter((u) => !/^(?:Public|Default|All)$/i.test(u));
  const strayArb = fc.constantFrom("", " 100%", " %ZZ", " %2", " %G1");

  fc.assert(
    fc.property(userArb, strayArb, (user, stray) => {
      const raw = j("C:", "\\", "Users", "\\", user, "\\", "work");
      const pct = encodeURIComponent(raw) + stray;
      const hits = scanText(pct);
      assert.ok(
        hits.some((h) => h.cls === "home-path"),
        "expected home-path hit on percent-encoded line with stray %",
      );
    }),
    { seed: FUZZ_SEED + 2, numRuns: 150 },
  );
});

test("fuzz: scanText catches base64-wrapped tokens and arbitrary non-allowlisted emails", () => {
  const alnum = fc.stringMatching(/^[A-Za-z0-9]{32,40}$/);
  const localArb = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._-]{0,12}$/);
  const domainArb = fc
    .stringMatching(/^[A-Za-z][A-Za-z0-9-]{1,10}$/)
    .filter((d) => !["example", "mcptoolshop"].includes(d.toLowerCase()));

  fc.assert(
    fc.property(alnum, localArb, domainArb, (suffix, local, dom) => {
      const tok = j("hf", "_", suffix);
      const b64Line = Buffer.from(j('{"t":"', tok, '"}'), "utf8").toString("base64");
      assert.ok(scanText(b64Line).some((h) => h.cls === "hf-token"));

      const mail = j(local, "@", dom, ".invalid");
      assert.ok(scanText(mail).some((h) => h.cls === "email"));
    }),
    { seed: FUZZ_SEED + 3, numRuns: 150 },
  );
});

test("fuzz: hashed 64-hex account-id values and prototype-named JSON keys never false-positive", () => {
  const hex64Arb = fc.stringMatching(/^[0-9a-f]{64}$/);
  const keyArb = fc.constantFrom(
    j("gguf", "Repo"),
    j("gguf", "_source"),
    j("hf", "Repo"),
    j("author", "Email"),
    j("home", "Path"),
  );
  const protoKeyArb = fc.constantFrom("__proto__", "constructor", "prototype", "toString", "hasOwnProperty");

  fc.assert(
    fc.property(keyArb, hex64Arb, protoKeyArb, (k, hex64, pk) => {
      const obj = Object.create(null);
      obj[k] = hex64;
      obj[pk] = hex64;
      const line = JSON.stringify(obj);
      const hits = scanText(line);
      assert.deepEqual(hits, []);
    }),
    { seed: FUZZ_SEED + 4, numRuns: 150 },
  );
});

test("fuzz: pathological separator runs return valid deduplicated hits without crashing", () => {
  const charArb = fc.constantFrom("@", ".", "%", "/", "\\", "=", ":", "A", "0");
  fc.assert(
    fc.property(fc.array(charArb, { minLength: 20, maxLength: 400 }), (chars) => {
      const hits = scanText(chars.join(""));
      assert.ok(Array.isArray(hits));
      const seen = new Set();
      for (const h of hits) {
        assert.equal(h.line, 1);
        assert.ok(KNOWN_CLASSES.has(h.cls), `unexpected class: ${h.cls}`);
        assert.ok(!seen.has(h.cls), `duplicate class on line 1: ${h.cls}`);
        seen.add(h.cls);
      }
    }),
    { seed: FUZZ_SEED + 5, numRuns: 100 },
  );
});
