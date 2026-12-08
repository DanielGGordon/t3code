// @effect-diagnostics nodeBuiltinImport:off - Plain Node script that deliberately avoids the Effect toolchain.
// Release test-deploy slots whose pull request is merged or closed.
//
//   node scripts/test-reap.ts --dry-run   # report what would be torn down
//   node scripts/test-reap.ts             # tear those slots down (teardown --purge)
//
// A slot is reaped when its PR is MERGED or CLOSED, or when its worktree directory is gone and no
// PR is known to be open. A slot with an OPEN PR is never touched, and neither is any slot when
// GitHub cannot be asked. Teardown itself refuses prod and anything outside the pool.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import {
  assertNotProd,
  FORBIDDEN_EXTERNAL_PORT,
  isValidExternalPort,
  listClaimedPorts,
  loopbackForExternal,
  readClaim,
  runCapture,
  unitForExternal,
  type Claim,
} from "./test-deploy-lib.ts";

const REPO = "DanielGGordon/t3code";

export type PrState = "OPEN" | "MERGED" | "CLOSED" | "NONE" | "UNKNOWN";

export interface ReapDecision {
  readonly reap: boolean;
  readonly reason: string;
}

export function decideReap(input: {
  readonly prState: PrState;
  readonly worktreePath: string;
  readonly worktreeExists: boolean;
}): ReapDecision {
  switch (input.prState) {
    case "OPEN":
      return { reap: false, reason: "pull request is open" };
    case "MERGED":
      return { reap: true, reason: "pull request merged" };
    case "CLOSED":
      return { reap: true, reason: "pull request closed" };
    case "NONE":
    case "UNKNOWN":
      if (input.worktreePath.length > 0 && !input.worktreeExists && input.prState === "NONE") {
        return { reap: true, reason: "no pull request and worktree is gone" };
      }
      return {
        reap: false,
        reason:
          input.prState === "UNKNOWN"
            ? "could not read pull request state; leaving it"
            : "no pull request found and worktree still exists",
      };
  }
}

function parseState(raw: string): PrState {
  const state = raw.trim().toUpperCase();
  return state === "OPEN" || state === "MERGED" || state === "CLOSED" ? state : "UNKNOWN";
}

/** Ask GitHub; an open PR for the branch wins over older merged/closed ones that reused the name. */
export function lookupPrState(claim: Claim): PrState {
  if (claim.prUrl) {
    const result = runCapture("gh", [
      "pr",
      "view",
      claim.prUrl,
      "-R",
      REPO,
      "--json",
      "state",
      "--jq",
      ".state",
    ]);
    return result.status === 0 ? parseState(result.stdout) : "UNKNOWN";
  }
  if (claim.branch.length === 0 || claim.branch.startsWith("<")) return "UNKNOWN";
  const result = runCapture("gh", [
    "pr",
    "list",
    "-R",
    REPO,
    "--head",
    claim.branch,
    "--state",
    "all",
    "--json",
    "state",
    "--jq",
    ".[].state",
  ]);
  if (result.status !== 0) return "UNKNOWN";
  const states = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(parseState);
  if (states.length === 0) return "NONE";
  if (states.includes("UNKNOWN")) return "UNKNOWN";
  if (states.includes("OPEN")) return "OPEN";
  return states.includes("MERGED") ? "MERGED" : "CLOSED";
}

function main(): void {
  const { values } = NodeUtil.parseArgs({
    options: { "dry-run": { type: "boolean", default: false } },
  });
  const dryRun = values["dry-run"];
  const teardown = NodePath.join(import.meta.dirname, "test-teardown.ts");
  let failed = false;
  let reaped = 0;
  const ports = listClaimedPorts();

  for (const port of ports) {
    // Same hard guards as teardown: never prod, only pool slots.
    if (port === FORBIDDEN_EXTERNAL_PORT || !isValidExternalPort(port)) continue;
    assertNotProd(port, loopbackForExternal(port), unitForExternal(port));

    const read = readClaim(port);
    if (read.status !== "ok") {
      process.stdout.write(`[test-reap] slot ${port}: claim unreadable; leaving it\n`);
      continue;
    }
    const claim = read.claim;
    const decision = decideReap({
      prState: lookupPrState(claim),
      worktreePath: claim.worktreePath,
      worktreeExists: claim.worktreePath.length > 0 && NodeFS.existsSync(claim.worktreePath),
    });
    const label = `slot ${port} (${claim.branch})`;
    if (!decision.reap) {
      process.stdout.write(`[test-reap] ${label}: keep, ${decision.reason}\n`);
      continue;
    }
    if (dryRun) {
      process.stdout.write(`[test-reap] ${label}: would tear down, ${decision.reason}\n`);
      reaped++;
      continue;
    }
    process.stdout.write(`[test-reap] ${label}: tearing down, ${decision.reason}\n`);
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [teardown, "--port", String(port), "--purge"],
      {
        stdio: "inherit",
      },
    );
    if (result.status === 0) reaped++;
    else failed = true;
  }

  process.stdout.write(
    `[test-reap] ${ports.length} claim(s), ${reaped} ${dryRun ? "would be " : ""}released\n`,
  );
  if (failed) process.exitCode = 1;
}

if (import.meta.main) main();
