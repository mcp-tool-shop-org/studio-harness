import { execFileSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { scanText, scanFiles } from "../../scripts/scan.mjs";

// Samples are assembled at run time, so this file never carries a literal the scanner would flag.
const j = (...p) => p.join("");
const has = (text, cls) => scanText(text).some((h) => h.cls === cls);
const b64 = (s) => Buffer.from(s).toString("base64");
const GR = j("gguf", "Repo"); // account-id key names are assembled too

// One or more negative controls per class: each must be caught.
const CAUGHT = {
  "home-path": [
    j("C:", "\\", "Users", "\\", "someone", "\\x"),
    j("c:", "\\", "users", "\\", "someone"),
    j("\\\\", "host", "\\", "C$", "\\", "Users", "\\", "someone"),
    j("/home/", "someone", "/work"),
    j("/Users/", "someone", "/work"),
    j("/c/Users/", "someone", "/work"),
    j("/mnt/", "c/Users/", "someone", "/work"),
    j("/cyg", "drive/", "c/Users/", "someone"),
    j("C%3", "A%5CUsers%5C", "someone%5Cx"),
  ],
  "machine-path": [
    j("D", ":/", "data/file.txt"),
    j("/mnt/", "e/AI/work"),
    j("/cyg", "drive/", "e/work"),
    j("\\\\", "rig-host", "\\", "share"),
  ],
  email: [
    j("someone", "@", "mail", ".example-provider.com"),
    // A personal address on an allowed sender's own domain is still a hit: only exact addresses are allowed.
    j("firstname-lastname", "@", "mcptoolshop", ".com"),
    j("someone", "@", "anthropic", ".com"),
  ],
  "account-id": [
    j('{"', GR, '": "', "someone/models", '"}'),
    j(GR, ": ", "someone/models"),
    j("{'gguf", "_source': '", "someone/models", "'}"),
    j("PIN_GGUF", "_REPO=", "someone/models"),
    j("{ author", "Email: '", "x", "' }"),
  ],
  "hf-token": [j("hf", "_", "A".repeat(34)), `ROW:1:${b64(j('{"token":"hf', "_", "A".repeat(34), '"}'))}:END`],
  "api-token": [j("ghp", "_", "A".repeat(36)), j("github", "_pat_", "B".repeat(40)), j("AKIA", "C".repeat(16))],
  "xrpl-seed": [j("sEd", "7".repeat(28))],
  jwt: [j("ey", "J", "a".repeat(12), ".", "b".repeat(12), ".", "c")],
  "private-key": [j("-----BEGIN ", "PRIVATE KEY", "-----"), j("-----BEGIN RSA ", "PRIVATE KEY-----")],
  "proxy-token": [j("colab-runtime-proxy", "-token=", "abc")],
  "tailscale-ip": [j("100", ".90.12.34")],
};

test("each class is caught, in every form it covers (negative controls)", () => {
  for (const [cls, samples] of Object.entries(CAUGHT)) {
    for (const s of samples) assert.ok(has(s, cls), `${cls} missed sample ${CAUGHT[cls].indexOf(s)}`);
  }
});

test("hits name file, line and class, never the value", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-"));
  const f = path.join(dir, "x.txt");
  fs.writeFileSync(f, `clean line\n${CAUGHT["home-path"][0]}\n`);
  const hits = scanFiles([f]);
  assert.deepEqual(
    hits.filter((h) => h.cls === "home-path").map(({ line, cls }) => ({ line, cls })),
    [{ line: 2, cls: "home-path" }],
  );
  assert.ok(!JSON.stringify(hits).includes("someone"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("honest content passes", () => {
  const clean = [
    "https://github.com/mcp-tool-shop-org/studio-harness",
    j("64996768+mcp-tool-shop", "@", "users.noreply.github.com"),
    j("rnd", "@", "mcptoolshop.com"),
    j("noreply", "@", "anthropic.com"),
    j("noreply", "@", "github.com"),
    "npx --yes @dogfood-lab/atlas@1.24.0 check and pkg@1.24.0-beta.rc",
    j('{"', GR, '": "', "a".repeat(64), '"}'),
    j(GR, ": ", "a".repeat(64)),
    j(GR, ": null"),
    "the fields ggufRepo and gguf_source are hashed",
    "relative/path/to/file.mjs, ./scripts/scan.mjs, ratio 3:4, time 12:30",
    "the block 100.64.0.0/10 is reserved",
    "sha256 " + "0123456789abcdef".repeat(4),
    "cache dirs ~/.npm and ~/.cache/uv",
  ].join("\n");
  assert.deepEqual(scanText(clean), []);
});

test("Users\\Public is not a home path", () => {
  assert.ok(!has(j("C:", "\\", "Users", "\\", "Public", "\\x"), "home-path"));
});

test("the scanner's own source scans clean (no self-skip needed)", () => {
  const self = fileURLToPath(new URL("../../scripts/scan.mjs", import.meta.url));
  assert.deepEqual(scanFiles([self]), []);
});

test("long alphanumeric lines and repeated '@' runs scan cleanly in linear time without backtracking", () => {
  assert.deepEqual(scanText("a".repeat(100_000)), []);
  assert.deepEqual(scanText("a".repeat(100_000) + "@invalid"), []);
  assert.deepEqual(scanText("a@b.".repeat(10_000)), []);
  assert.deepEqual(scanText(j("@", "example", ".org")), []);
  assert.deepEqual(
    scanText(`${"a".repeat(50_000)} ${j("person", "@", "host", ".invalid")}`),
    [{ line: 1, cls: "email" }],
  );
  assert.deepEqual(
    scanText(`${j("rnd", "@", "mcptoolshop.com")} ${j("person", "@", "host", ".invalid")}`),
    [{ line: 1, cls: "email" }],
  );
});

const toUtf16Be = (s) => {
  const le = Buffer.from(s, "utf16le");
  const be = Buffer.allocUnsafe(le.length);
  for (let i = 0; i < le.length; i += 2) {
    be[i] = le[i + 1];
    be[i + 1] = le[i];
  }
  return be;
};

test("scanFiles catches secrets in NUL-prefixed UTF-8, BOM-prefixed UTF-8, UTF-16LE/BE, and post-4KB UTF-16 files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-nul-"));
  const secret = CAUGHT["hf-token"][0];
  const sampleAddr = CAUGHT.email[0];
  try {
    const nulUtf8 = path.join(dir, "nul-utf8.txt");
    fs.writeFileSync(nulUtf8, Buffer.concat([Buffer.from([0x00, 0x00]), Buffer.from(`tok=${secret}\n`, "utf8")]));
    assert.ok(scanFiles([nulUtf8]).some((h) => h.cls === "hf-token"));

    const utf16LeBom = path.join(dir, "utf16le-bom.txt");
    fs.writeFileSync(utf16LeBom, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`tok=${secret}\n`, "utf16le")]));
    assert.ok(scanFiles([utf16LeBom]).some((h) => h.cls === "hf-token"));

    const utf16LeRaw = path.join(dir, "utf16le-nobom.txt");
    fs.writeFileSync(utf16LeRaw, Buffer.from(`tok=${secret}\n`, "utf16le"));
    assert.ok(scanFiles([utf16LeRaw]).some((h) => h.cls === "hf-token"));

    const utf16BeBom = path.join(dir, "utf16be-bom.txt");
    fs.writeFileSync(utf16BeBom, Buffer.concat([Buffer.from([0xfe, 0xff]), toUtf16Be(`tok=${secret}\n${sampleAddr}\n`)]));
    const beBomHits = scanFiles([utf16BeBom]);
    assert.ok(beBomHits.some((h) => h.cls === "hf-token"));
    assert.ok(beBomHits.some((h) => h.cls === "email"));

    const utf16BeRaw = path.join(dir, "utf16be-nobom.txt");
    fs.writeFileSync(utf16BeRaw, toUtf16Be(`tok=${secret}\n`));
    assert.ok(scanFiles([utf16BeRaw]).some((h) => h.cls === "hf-token"));

    const bomLeUtf8 = path.join(dir, "bom-le-utf8.txt");
    fs.writeFileSync(bomLeUtf8, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`tok=${secret}\n${sampleAddr}\n`, "utf8")]));
    const bomLeUtf8Hits = scanFiles([bomLeUtf8]);
    assert.ok(bomLeUtf8Hits.some((h) => h.cls === "hf-token"));
    assert.ok(bomLeUtf8Hits.some((h) => h.cls === "email"));

    const bomBeUtf8 = path.join(dir, "bom-be-utf8.txt");
    fs.writeFileSync(bomBeUtf8, Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(`tok=${secret}\n${sampleAddr}\n`, "utf8")]));
    const bomBeUtf8Hits = scanFiles([bomBeUtf8]);
    assert.ok(bomBeUtf8Hits.some((h) => h.cls === "hf-token"));
    assert.ok(bomBeUtf8Hits.some((h) => h.cls === "email"));

    // UTF-16LE/BE secrets appended after >4 KB of ASCII text (both even and odd prefix lengths).
    const evenPad = Buffer.from("a".repeat(5000), "utf8");
    const oddPad = Buffer.from("a".repeat(5001), "utf8");
    const post4kCases = [
      ["post4k-le-even.txt", Buffer.concat([evenPad, Buffer.from(` ${secret} ${sampleAddr}`, "utf16le")])],
      ["post4k-le-odd.txt", Buffer.concat([oddPad, Buffer.from(` ${secret} ${sampleAddr}`, "utf16le")])],
      ["post4k-be-even.txt", Buffer.concat([evenPad, toUtf16Be(` ${secret} ${sampleAddr}`)])],
      ["post4k-be-odd.txt", Buffer.concat([oddPad, toUtf16Be(` ${secret} ${sampleAddr}`)])],
    ];
    for (const [name, content] of post4kCases) {
      const f = path.join(dir, name);
      fs.writeFileSync(f, content);
      const hits = scanFiles([f]);
      assert.ok(hits.some((h) => h.cls === "hf-token"), `${name} missed hf-token`);
      assert.ok(hits.some((h) => h.cls === "email"), `${name} missed email`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scan CLI handles --help, -- terminator, hit exits, unknown options, and read errors", () => {
  const scriptPath = fileURLToPath(new URL("../../scripts/scan.mjs", import.meta.url));
  const helpOut = execFileSync(process.execPath, [scriptPath, "--help"], { encoding: "utf8" });
  assert.match(helpOut, /Usage:/);

  assert.throws(
    () => execFileSync(process.execPath, [scriptPath, "--unknown-flag"], { stdio: "pipe" }),
    (err) => err.status === 2 && /unknown option --unknown-flag/.test(err.stderr.toString("utf8")),
  );

  const missingPath = path.join(os.tmpdir(), `definitely-missing-${Date.now()}.txt`);
  assert.throws(
    () => execFileSync(process.execPath, [scriptPath, missingPath], { stdio: "pipe" }),
    (err) => err.status === 2 && err.stderr.toString("utf8").includes(missingPath),
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scan-cli-"));
  const secret = CAUGHT["hf-token"][0];
  try {
    fs.writeFileSync(path.join(dir, "-clean.txt"), "hello world\n");
    fs.writeFileSync(path.join(dir, "-hit.txt"), `tok=${secret}\n`);

    const cleanOut = execFileSync(process.execPath, [scriptPath, "--", "-clean.txt"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.match(cleanOut, /RESULT CLEAN \(1 files\)/);

    assert.throws(
      () => execFileSync(process.execPath, [scriptPath, "--", "-hit.txt"], { cwd: dir, stdio: "pipe" }),
      (err) => {
        const stdout = err.stdout.toString("utf8");
        return (
          err.status === 1 &&
          /-hit\.txt:1:hf-token/.test(stdout) &&
          /RESULT HIT 1/.test(stdout) &&
          !stdout.includes(secret)
        );
      },
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
