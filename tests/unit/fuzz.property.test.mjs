import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { CLASS_PATTERNS, scanText } from "../../scripts/scan.mjs";

const KNOWN_CLASSES = new Set([...CLASS_PATTERNS.map(([cls]) => cls), "email"]);
const j = (...parts) => parts.join("");

test("fuzz: scanText never crashes and always returns valid deduplicated {line, cls} hits", () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 500 }), (text) => {
      const hits = scanText(text);
      assert.ok(Array.isArray(hits));
      const lineCount = text.split(/\r?\n/).length;
      const seen = new Set();
      for (const h of hits) {
        assert.ok(Number.isInteger(h.line) && h.line >= 1 && h.line <= lineCount);
        assert.ok(KNOWN_CLASSES.has(h.cls), `unexpected class: ${h.cls}`);
        const key = `${h.line}:${h.cls}`;
        assert.ok(!seen.has(key), `duplicate hit: ${key}`);
        seen.add(key);
      }
    }),
    { numRuns: 300 },
  );
});

test("fuzz: scanText produces identical hits for LF and CRLF line endings", () => {
  const singleLine = fc.string({ maxLength: 120 }).filter((s) => !/[\r\n]/.test(s));
  fc.assert(
    fc.property(fc.array(singleLine, { minLength: 1, maxLength: 15 }), (lines) => {
      const lf = scanText(lines.join("\n"));
      const crlf = scanText(lines.join("\r\n"));
      assert.deepEqual(lf, crlf);
    }),
    { numRuns: 200 },
  );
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
    { numRuns: 150 },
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
    { numRuns: 150 },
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
    { numRuns: 150 },
  );
});

test("fuzz: pathological separator runs complete quickly without backtracking hangs", () => {
  const charArb = fc.constantFrom("@", ".", "%", "/", "\\", "=", ":", "A", "0");
  fc.assert(
    fc.property(fc.array(charArb, { minLength: 20, maxLength: 400 }), (chars) => {
      const t0 = performance.now();
      const hits = scanText(chars.join(""));
      const elapsedMs = performance.now() - t0;
      assert.ok(Array.isArray(hits));
      assert.ok(elapsedMs < 250, `scanText took ${elapsedMs.toFixed(1)}ms`);
    }),
    { numRuns: 100 },
  );
});
