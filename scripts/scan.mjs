#!/usr/bin/env node
/**
 * Class-pattern scanner for studio-harness: fails if a tracked file carries a home path, a machine path (drive
 * letter, WSL/Cygwin drive mount or UNC share), a personal email, an unhashed account identifier, a token or seed,
 * a private key, or a tailnet address.
 *
 * It holds class patterns only, never personal strings. The needle scan with personal strings runs locally, before
 * every push, and never in CI. A hit is reported as file:line:class, never with the matched value.
 * Each line is also checked in decoded form: percent-decoded, and every base64 run that decodes to printable text.
 *
 * Usage: node scripts/scan.mjs [file ...]   (default: every file `git ls-files` lists)
 * Exit codes: 0 clean, 1 hits found, 2 usage or read error.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Addresses that name no person. Exact addresses, never a whole real domain: a domain-wide allow would pass a
// personal address on that domain. GitHub's per-user noreply aliases and the documentation domains are whole by
// design (they can't receive mail).
const EMAIL_ALLOW_EXACT = new Set(["rnd@mcptoolshop.com", "noreply@anthropic.com", "noreply@github.com"]);
const EMAIL_ALLOW_DOMAIN = /@(?:users\.noreply\.github\.com|example\.(?:com|org|net))$/i;
const emailAllowed = (addr) => EMAIL_ALLOW_EXACT.has(addr.toLowerCase()) || EMAIL_ALLOW_DOMAIN.test(addr);

// Keys whose value names an account; the trio's identity rule stores them as sha256 only.
const ACCOUNT_KEYS = [
  "ggufRepo", "gguf_source", "PIN_GGUF_REPO", "hfRepo", "hostedRepo", "githubOwner", "authorEmail", "email", "homePath",
];
const KEYS = ACCOUNT_KEYS.join("|");
const NOT_HEX64 = "(?![0-9a-f]{64}(?![0-9a-f]))";
const SKIP_ACCOUNTS = "(?!(?:Public|Default|All Users)\\b)";

export const CLASS_PATTERNS = [
  // A Windows drive letter or an admin share (drive letter then '$'), then Users, then the account; any case.
  ["home-path", new RegExp(`\\b[A-Za-z][:$][\\\\/]+Users[\\\\/]+${SKIP_ACCOUNTS}[\\w.-]+`, "i")],
  // POSIX and macOS homes.
  ["home-path", new RegExp(`(?:^|[^\\w.])\\/(?:home|Users)\\/${SKIP_ACCOUNTS}[\\w.-]+`)],
  // A drive mount then Users then the account: Git Bash / MSYS (bare drive letter), WSL (mnt), Cygwin (cygdrive).
  ["home-path", new RegExp(`(?:^|[^\\w])\\/(?:(?:mnt|cygdrive)\\/)?[a-z]\\/Users\\/${SKIP_ACCOUNTS}[\\w.-]+`, "i")],
  ["machine-path", /(?<![A-Za-z0-9])[A-Za-z]:[\\/][A-Za-z0-9_.-]/],
  ["machine-path", /(?:^|[^\w])\/(?:mnt|cygdrive)\/[a-z]\/[A-Za-z0-9_.-]/i],
  ["machine-path", /\\\\[A-Za-z0-9._$-]{2,}\\[A-Za-z0-9._$-]{2,}/],
  // Quoted keys (JSON, JS, Python) or bare keys (YAML, env), with ':' or '='; the value must be a sha256 to pass.
  [
    "account-id",
    new RegExp(
      `(?<![\\w-])["']?(?:${KEYS})["']?\\s*[:=]\\s*(?:["']${NOT_HEX64}[^"'\\s][^"']*["']|(?!["'])${NOT_HEX64}(?!null\\b|true\\b|false\\b)[A-Za-z0-9][\\w./@-]*)`,
    ),
  ],
  ["hf-token", /\bhf_[A-Za-z0-9]{30,}\b/],
  [
    "api-token",
    /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|xox[abpr]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16})\b/,
  ],
  // An Ed25519 XRPL family seed (RepoMesh's anchor account is Ed25519).
  ["xrpl-seed", /\bsEd[1-9A-HJ-NP-Za-km-z]{25,30}\b/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./],
  ["private-key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["proxy-token", /colab-runtime-proxy-token=[^\s&"'<[]/],
  // A concrete tailnet (CGNAT) host; the block written as CIDR names a range, not a host.
  ["tailscale-ip", /\b(?!100\.64\.0\.0\/10\b)100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/],
];

// The domain label after '@' must start with a letter, so package specifiers (pkg@1.2.3-beta.rc) never match.
// Scan from each '@' outward rather than using an unanchored /[A-Za-z0-9._%+-]+@/ regex, which backtracks
// quadratically on long alphanumeric lines without '@'.
const EMAIL_LOCAL_CHAR = /[A-Za-z0-9._%+-]/;
const EMAIL_DOMAIN_RE = /[A-Za-z][A-Za-z0-9.-]*\.[A-Za-z]{2,}/y;
const B64_RUN_RE = /[A-Za-z0-9+/]{40,}={0,2}/g;
const PRINTABLE_RE = /^[\t\n\r\x20-\x7e]+$/;

function hasDisallowedEmail(text) {
  let pos = 0;
  while ((pos = text.indexOf("@", pos)) !== -1) {
    let start = pos;
    while (start > 0 && EMAIL_LOCAL_CHAR.test(text[start - 1])) start -= 1;
    if (start < pos) {
      EMAIL_DOMAIN_RE.lastIndex = pos + 1;
      const m = EMAIL_DOMAIN_RE.exec(text);
      if (m && !emailAllowed(text.slice(start, pos + 1 + m[0].length))) {
        return true;
      }
    }
    pos += 1;
  }
  return false;
}

function decodePercentView(ln) {
  return ln.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seq) => {
    try {
      return decodeURIComponent(seq);
    } catch {
      return seq.replace(/%[0-7][0-9A-Fa-f]/g, (ch) => decodeURIComponent(ch));
    }
  });
}

/** The line as written, percent-decoded, and each base64 run that decodes to printable text. */
function views(ln) {
  const out = [ln];
  if (/%[0-9A-Fa-f]{2}/.test(ln)) {
    out.push(decodePercentView(ln));
  }
  for (const m of ln.matchAll(B64_RUN_RE)) {
    if (/^[0-9a-fA-F]+$/.test(m[0])) continue; // a hex digest, not base64 text
    const dec = Buffer.from(m[0], "base64").toString("utf8");
    if (dec.length >= 16 && PRINTABLE_RE.test(dec)) out.push(dec);
  }
  return out;
}

/**
 * Scan text line by line with class patterns and disallowed-email checks.
 * Never returns the matched value.
 * @param {string} text
 * @returns {Array<{ line: number, cls: string }>}
 */
export function scanText(text) {
  const hits = [];
  text.split(/\r?\n/).forEach((ln, i) => {
    const found = new Set();
    for (const v of views(ln)) {
      for (const [cls, re] of CLASS_PATTERNS) if (re.test(v)) found.add(cls);
      if (!found.has("email") && hasDisallowedEmail(v)) found.add("email");
    }
    for (const cls of found) hits.push({ line: i + 1, cls });
  });
  return hits;
}

function trackedFiles() {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
}

function decodeUtf16Be(buf) {
  const evenLen = buf.length - (buf.length % 2);
  const swapped = Buffer.allocUnsafe(evenLen);
  for (let i = 0; i < evenLen; i += 2) {
    swapped[i] = buf[i + 1];
    swapped[i + 1] = buf[i];
  }
  return swapped.toString("utf16le");
}

function decodeBufferViews(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    const body = buf.subarray(2);
    return [body.toString("utf16le").replace(/\0/g, " "), body.toString("utf8").replace(/\0/g, " ")];
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const body = buf.subarray(2);
    return [decodeUtf16Be(body).replace(/\0/g, " "), body.toString("utf8").replace(/\0/g, " ")];
  }
  if (!buf.includes(0)) {
    return [buf.toString("utf8")];
  }
  // NUL bytes present without a BOM: scan both a NUL-stripped UTF-8 view (catches NUL-prefixed UTF-8 bypasses)
  // and UTF-16LE/BE views (at both even and odd alignments) whenever NUL bytes appear anywhere in the buffer.
  const viewsOut = [buf.toString("utf8").replace(/\0/g, " ")];
  let hasEvenNul = false;
  let hasOddNul = false;
  for (let i = 0; i < buf.length && !(hasEvenNul && hasOddNul); i += 1) {
    if (buf[i] === 0) {
      if (i % 2 === 0) hasEvenNul = true;
      else hasOddNul = true;
    }
  }
  if (hasOddNul) {
    viewsOut.push(buf.toString("utf16le").replace(/\0/g, " "));
    if (buf.length > 1) viewsOut.push(decodeUtf16Be(buf.subarray(1)).replace(/\0/g, " "));
  }
  if (hasEvenNul) {
    viewsOut.push(decodeUtf16Be(buf).replace(/\0/g, " "));
    if (buf.length > 1) viewsOut.push(buf.subarray(1).toString("utf16le").replace(/\0/g, " "));
  }
  return viewsOut;
}

/**
 * Scan the given files with class patterns (including NUL-containing UTF-8 and UTF-16 files).
 * @param {string[]} files
 * @returns {Array<{ file: string, line: number, cls: string }>}
 */
export function scanFiles(files) {
  const out = [];
  for (const f of files) {
    let buf;
    try {
      buf = fs.readFileSync(f);
    } catch (e) {
      const err = new Error(`cannot read ${f} (${e.code || e.message})`);
      err.code = e.code;
      err.filePath = f;
      throw err;
    }
    const seen = new Set();
    for (const text of decodeBufferViews(buf)) {
      for (const h of scanText(text)) {
        const key = `${h.line}:${h.cls}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ file: f, ...h });
        }
      }
    }
  }
  return out;
}

function parseCliArgs(argv) {
  const files = [];
  let endOfOpts = false;
  for (const arg of argv) {
    if (!endOfOpts && arg === "--") {
      endOfOpts = true;
      continue;
    }
    if (!endOfOpts && (arg === "-h" || arg === "--help")) {
      return { help: true, files: [] };
    }
    if (!endOfOpts && arg.startsWith("-") && arg !== "-") {
      return { error: `unknown option ${arg}` };
    }
    files.push(arg);
  }
  return { help: false, files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.help) {
    console.log("Usage: node scripts/scan.mjs [--] [file ...]  (default: tracked git files)");
    process.exit(0);
  }
  if (parsed.error) {
    console.error(`scan: ${parsed.error}; run with --help for usage`);
    process.exit(2);
  }
  let files;
  try {
    files = parsed.files.length > 0 ? parsed.files : trackedFiles();
  } catch (e) {
    console.error(`scan: cannot list files (${e.code || e.message}); pass files as arguments`);
    process.exit(2);
  }
  let hits;
  try {
    hits = scanFiles(files);
  } catch (e) {
    console.error(`scan: ${e.message}`);
    process.exit(2);
  }
  for (const h of hits) console.log(`${h.file}:${h.line}:${h.cls}`);
  console.log(hits.length ? `RESULT HIT ${hits.length}` : `RESULT CLEAN (${files.length} files)`);
  process.exit(hits.length ? 1 : 0);
}
