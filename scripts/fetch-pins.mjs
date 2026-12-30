import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const names = ["attestia", "cognate", "repomesh", "interlock"];
const shaPattern = /^[0-9a-f]{40}$/;

export function selectPins({ tools }, override = "") {
  if (!tools || Object.keys(tools).length !== names.length) {
    throw new Error("Expected all four pinned tools");
  }
  const pins = {};
  for (const name of names) {
    const pin = tools[name];
    if (pin?.repo !== "mcp-tool-shop-org/" + name ||
        typeof pin.sha !== "string" || !shaPattern.test(pin.sha)) {
      throw new Error("Invalid repository or SHA for " + name);
    }
    pins[name] = { ...pin };
  }
  if (override !== "") {
    const [name, sha, ...extra] = override.split("=");
    if (!names.includes(name) || !shaPattern.test(sha) || extra.length) {
      throw new Error("Expected override tool=40-character-lowercase-sha");
    }
    pins[name].sha = sha;
  }
  return pins;
}

function git(cwd, ...args) {
  return execFileSync("git", args, {
    cwd, encoding: "utf8", timeout: 90000, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).trim();
}

export function pinnedSources({ fetch = false } = {}) {
  const pins = selectPins(JSON.parse(readFileSync(join(root, "pins.json"), "utf8")), process.env.OVERRIDE);
  const sources = {};
  for (const [name, { repo, sha }] of Object.entries(pins)) {
    const dir = join(root, ".pins", name, sha);
    if (fetch && !existsSync(join(dir, ".git", "HEAD"))) {
      mkdirSync(dir, { recursive: true });
      git(dir, "init", "--quiet");
    }
    if (fetch && !existsSync(join(dir, ".git", "index"))) {
      git(dir, "fetch", "--depth=1", "--no-tags", "https://github.com/" + repo + ".git", sha);
      git(dir, "checkout", "--detach", "FETCH_HEAD");
    }
    if (!existsSync(join(dir, ".git")) || git(dir, "rev-parse", "HEAD") !== sha ||
        git(dir, "status", "--porcelain", "--untracked-files=no")) {
      throw new Error("Missing or modified source for " + name + " at " + sha);
    }
    console.log(name, sha);
    sources[name] = dir;
  }
  return sources;
}

function build(cwd, command) {
  execSync(command, { cwd, timeout: 120000, stdio: ["ignore", "inherit", "inherit"] });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sources = pinnedSources({ fetch: true });
  // Only compile the dependency closures consumed by the integration test.
  for (const [name, target] of [["attestia", "@attestia/event-store"], ["cognate", "@cognate/repomesh-bridge"]]) {
    build(sources[name], "pnpm --filter " + target + "... install --frozen-lockfile --ignore-scripts");
    build(sources[name], "pnpm --filter " + target + "... --workspace-concurrency=1 run build");
  }
  build(sources.interlock, "uv sync --frozen --python 3.13 --no-dev");
}
