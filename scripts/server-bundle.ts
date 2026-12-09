// @effect-diagnostics globalDate:off nodeBuiltinImport:off - Plain Node script that deliberately avoids the Effect toolchain.
// Builds and switches the bundled server that prod (`/redeploy`) and test deploys run.
//
//   node scripts/server-bundle.ts build <checkout>             # prints the new build dir on stdout
//   node scripts/server-bundle.ts activate <checkout> <build-dir> [--link current]
//   node scripts/server-bundle.ts rollback <checkout>          # swap `current` and `previous`
//   node scripts/server-bundle.ts prune <checkout>             # drop builds no link points at
//   node scripts/server-bundle.ts status <checkout>
//
// Layout, inside the checkout (externals such as node-pty resolve from apps/server/node_modules,
// so a build only works from inside the checkout it was built in):
//
//   apps/server/.deploy-bundles/
//     <UTC stamp>-<sha>/   bin.mjs + chunks, client/ (copy of apps/web/dist), BUILD
//     current -> <build>   what t3code.service runs (.../current/bin.mjs)
//     previous -> <build>  what `current` pointed at before the last activate (rollback target)
//     slot-<port> -> <build>  a test-deploy slot's build
//
// A build is never changed once it has its final name: a running server keeps importing chunks
// and spawning `<its build>/bin.mjs` lazily, from the real path Node resolved at startup, so
// flipping a link never disturbs it. Builds are made under `<name>.partial`, smoke-checked, then
// renamed; links are flipped by rename(2).

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

export const BUNDLES_DIR = NodePath.join("apps", "server", ".deploy-bundles");
export const CURRENT_LINK = "current";
export const PREVIOUS_LINK = "previous";
const PARTIAL_SUFFIX = ".partial";
/** A `.partial` dir younger than this may still be an in-flight build of the same checkout. */
const PARTIAL_STALE_MS = 60 * 60_000;

export function bundlesDirFor(checkout: string): string {
  return NodePath.join(checkout, BUNDLES_DIR);
}

export function slotLinkName(externalPort: number): string {
  return `slot-${externalPort}`;
}

export interface BuildInfo {
  readonly commit: string;
  readonly builtAt: string;
}

/** `BUILD` is key=value lines so shell scripts can read it with sed. */
export function readBuildInfo(buildDir: string): BuildInfo | null {
  let raw: string;
  try {
    raw = NodeFS.readFileSync(NodePath.join(buildDir, "BUILD"), "utf8");
  } catch {
    return null;
  }
  const value = (key: string) => new RegExp(`^${key}=(.*)$`, "m").exec(raw)?.[1]?.trim() ?? "";
  return { commit: value("commit"), builtAt: value("built-at") };
}

function run(
  command: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): { status: number; stdout: string; stderr: string } {
  const result = NodeChildProcess.spawnSync(command, args, { cwd, env, encoding: "utf8" });
  return {
    status: result.status ?? (result.error ? 127 : 1),
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? (result.error ? String(result.error) : ""),
  };
}

function ensureBundlesDir(checkout: string): string {
  const dir = bundlesDirFor(checkout);
  NodeFS.mkdirSync(dir, { recursive: true });
  // Self-ignoring, so the builds never show as untracked, whatever the checked-out .gitignore says.
  const ignore = NodePath.join(dir, ".gitignore");
  if (!NodeFS.existsSync(ignore)) NodeFS.writeFileSync(ignore, "*\n");
  return dir;
}

export interface BuildOptions {
  /** Node that runs the smoke check (and that prod will run). Defaults to this process's. */
  readonly node?: string;
  readonly now?: Date;
  readonly log?: (line: string) => void;
}

/**
 * Pack the server into a fresh build dir with the web client beside it, smoke-check it, and
 * give it its final name. Throws (leaving only a `.partial` dir) when any step fails. The web
 * client must already be built (apps/web/dist) and dependencies installed.
 */
export function buildServerBundle(checkout: string, options: BuildOptions = {}): string {
  const root = NodePath.resolve(checkout);
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const node = options.node ?? process.execPath;
  const webDist = NodePath.join(root, "apps", "web", "dist");
  if (!NodeFS.existsSync(NodePath.join(webDist, "index.html"))) {
    throw new Error(`no web build at ${webDist}; build @t3tools/web first`);
  }
  const sha = run("git", ["-C", root, "rev-parse", "HEAD"], root);
  if (sha.status !== 0) throw new Error(`git rev-parse HEAD failed in ${root}: ${sha.stderr}`);
  const commit = sha.stdout.trim();
  const now = options.now ?? new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z");
  const dir = ensureBundlesDir(root);
  const name = `${stamp}-${commit.slice(0, 10)}`;
  const finalDir = NodePath.join(dir, name);
  const partialDir = `${finalDir}${PARTIAL_SUFFIX}`;
  if (NodeFS.existsSync(finalDir)) throw new Error(`build dir already exists: ${finalDir}`);
  NodeFS.rmSync(partialDir, { recursive: true, force: true });

  log(`[server-bundle] packing the server into ${partialDir}`);
  // vp pack would build a single-executable asset tree if this leaked in from the caller.
  const { T3CODE_PACK_EXE: _exe, T3CODE_CLI_ASSET_DIR: _assets, ...env } = process.env;
  const pack = run(
    NodePath.join(root, "node_modules", ".bin", "vp"),
    ["pack", "-d", partialDir],
    NodePath.join(root, "apps", "server"),
    env,
  );
  if (pack.status !== 0 || !NodeFS.existsSync(NodePath.join(partialDir, "bin.mjs"))) {
    throw new Error(
      `vp pack failed (exit ${pack.status}): ${pack.stderr.trim() || pack.stdout.trim()}`,
    );
  }
  // The server serves `<its dir>/client` first, so the build carries its own web client and a
  // later web build cannot change what a running server serves.
  NodeFS.cpSync(webDist, NodePath.join(partialDir, "client"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(partialDir, "BUILD"),
    `commit=${commit}\nbuilt-at=${now.toISOString()}\n`,
  );

  smokeCheck(partialDir, node);
  NodeFS.renameSync(partialDir, finalDir);
  log(`[server-bundle] built ${finalDir}`);
  return finalDir;
}

/** Cheap proof the bundle loads: the CLI's command tree imports, and the client is in place. */
export function smokeCheck(buildDir: string, node: string = process.execPath): void {
  const { T3CODE_HOME: _home, T3CODE_PORT: _port, T3CODE_HOST: _host, ...env } = process.env;
  const version = run(node, [NodePath.join(buildDir, "bin.mjs"), "--version"], buildDir, env);
  if (version.status !== 0 || !/^t3 v\S+/m.test(version.stdout)) {
    throw new Error(`smoke check: bin.mjs --version failed: ${version.stderr || version.stdout}`);
  }
  const help = run(node, [NodePath.join(buildDir, "bin.mjs"), "--help"], buildDir, env);
  if (help.status !== 0 || !help.stdout.includes("USAGE")) {
    throw new Error(`smoke check: bin.mjs --help failed: ${help.stderr || help.stdout}`);
  }
  if (!NodeFS.existsSync(NodePath.join(buildDir, "client", "index.html"))) {
    throw new Error("smoke check: client/index.html is missing");
  }
}

function linkTarget(dir: string, link: string): string | null {
  try {
    return NodeFS.readlinkSync(NodePath.join(dir, link));
  } catch {
    return null;
  }
}

/** Point `link` at `target` (a name inside the bundles dir) atomically. */
function flipLink(dir: string, link: string, target: string): void {
  const tmp = NodePath.join(dir, `.${link}.tmp-${process.pid}`);
  NodeFS.rmSync(tmp, { force: true });
  NodeFS.symlinkSync(target, tmp);
  NodeFS.renameSync(tmp, NodePath.join(dir, link));
}

function assertBuild(dir: string, name: string): void {
  if (name.endsWith(PARTIAL_SUFFIX) || name.includes("/") || name.startsWith(".")) {
    throw new Error(`not a finished build: ${name}`);
  }
  if (
    !NodeFS.existsSync(NodePath.join(dir, name, "bin.mjs")) ||
    readBuildInfo(NodePath.join(dir, name)) === null
  ) {
    throw new Error(`not a finished build: ${NodePath.join(dir, name)}`);
  }
}

export interface Activation {
  readonly current: string;
  readonly previous: string | null;
}

/**
 * Point `link` (default `current`) at a finished build. For `current`, what it pointed at
 * before becomes `previous`, the rollback target.
 */
export function activateBundle(
  checkout: string,
  buildDir: string,
  link: string = CURRENT_LINK,
): Activation {
  const dir = bundlesDirFor(NodePath.resolve(checkout));
  const target = NodePath.resolve(buildDir);
  if (NodePath.dirname(target) !== dir) throw new Error(`${target} is not a build inside ${dir}`);
  const name = NodePath.basename(target);
  assertBuild(dir, name);
  const before = linkTarget(dir, link);
  let previous = linkTarget(dir, PREVIOUS_LINK);
  if (link === CURRENT_LINK && before !== null && before !== name) {
    flipLink(dir, PREVIOUS_LINK, before);
    previous = before;
  }
  flipLink(dir, link, name);
  return { current: name, previous: link === CURRENT_LINK ? previous : null };
}

/** Swap `current` and `previous`. Running it again rolls forward. */
export function rollbackBundle(checkout: string): Activation {
  const dir = bundlesDirFor(NodePath.resolve(checkout));
  const current = linkTarget(dir, CURRENT_LINK);
  const previous = linkTarget(dir, PREVIOUS_LINK);
  if (previous === null) throw new Error(`no previous build to roll back to in ${dir}`);
  assertBuild(dir, previous);
  if (current !== null) flipLink(dir, PREVIOUS_LINK, current);
  flipLink(dir, CURRENT_LINK, previous);
  return { current: previous, previous: current };
}

/**
 * Delete every build no link points at (and `.partial` leftovers older than an hour). Run it
 * only once the server started from the newly activated build is up, so the build the old
 * server ran from is gone only after that server is.
 */
export function pruneBundles(checkout: string, now: number = Date.now()): string[] {
  const dir = bundlesDirFor(NodePath.resolve(checkout));
  let entries: string[];
  try {
    entries = NodeFS.readdirSync(dir);
  } catch {
    return [];
  }
  const kept = new Set<string>();
  for (const entry of entries) {
    if (NodeFS.lstatSync(NodePath.join(dir, entry)).isSymbolicLink()) {
      const target = linkTarget(dir, entry);
      if (target !== null) kept.add(NodePath.basename(target));
    }
  }
  const removed: string[] = [];
  for (const entry of entries) {
    const path = NodePath.join(dir, entry);
    const stat = NodeFS.lstatSync(path);
    if (!stat.isDirectory() || kept.has(entry)) continue;
    if (entry.endsWith(PARTIAL_SUFFIX) && now - NodeFS.statSync(path).mtimeMs < PARTIAL_STALE_MS)
      continue;
    NodeFS.rmSync(path, { recursive: true, force: true });
    removed.push(entry);
  }
  return removed;
}

/** Remove a link (e.g. a torn-down test slot's) and prune what it alone kept. */
export function releaseLink(checkout: string, link: string): string[] {
  const dir = bundlesDirFor(NodePath.resolve(checkout));
  if (linkTarget(dir, link) === null) return [];
  NodeFS.rmSync(NodePath.join(dir, link), { force: true });
  return pruneBundles(checkout);
}

function describe(dir: string, link: string): string {
  const target = linkTarget(dir, link);
  if (target === null) return `${link}: (none)`;
  const info = readBuildInfo(NodePath.join(dir, target));
  return `${link}: ${target}${info ? ` (commit ${info.commit.slice(0, 10)}, built ${info.builtAt})` : " (MISSING)"}`;
}

function main(): void {
  const { positionals, values } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: { link: { type: "string", default: CURRENT_LINK } },
  });
  const [command, checkout, buildDir] = positionals;
  if (command === undefined || checkout === undefined) {
    throw new Error(
      "usage: server-bundle.ts build|activate|rollback|prune|status <checkout> [build-dir]",
    );
  }
  switch (command) {
    case "build":
      process.stdout.write(`${buildServerBundle(checkout)}\n`);
      return;
    case "activate": {
      if (buildDir === undefined) throw new Error("activate needs <build-dir>");
      const { current, previous } = activateBundle(checkout, buildDir, values.link);
      process.stdout.write(
        `${values.link} -> ${current}${previous ? ` (previous -> ${previous})` : ""}\n`,
      );
      return;
    }
    case "rollback": {
      const { current, previous } = rollbackBundle(checkout);
      process.stdout.write(`current -> ${current} (previous -> ${previous ?? "none"})\n`);
      return;
    }
    case "prune":
      for (const removed of pruneBundles(checkout)) process.stdout.write(`removed ${removed}\n`);
      return;
    case "status": {
      const dir = bundlesDirFor(NodePath.resolve(checkout));
      process.stdout.write(`${describe(dir, CURRENT_LINK)}\n${describe(dir, PREVIOUS_LINK)}\n`);
      return;
    }
    default:
      throw new Error(`unknown command ${command}`);
  }
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    process.stderr.write(
      `server-bundle: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}
