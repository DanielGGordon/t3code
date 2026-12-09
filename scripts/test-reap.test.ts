// @effect-diagnostics globalDate:off nodeBuiltinImport:off - Plain Node script that deliberately avoids the Effect toolchain.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";

import { decideReap, worktreeState } from "./test-reap.ts";

const script = NodePath.join(import.meta.dirname, "test-reap.ts");

describe("decideReap", () => {
  const gone = { worktreePath: "/x", worktree: "absent" } as const;
  const here = { worktreePath: "/x", worktree: "present" } as const;
  const unknown = { worktreePath: "/x", worktree: "unknown" } as const;

  it("never reaps an open PR, even with the worktree gone", () => {
    assert.isFalse(decideReap({ prState: "OPEN", ...gone }).reap);
  });
  it("reaps merged and closed PRs", () => {
    assert.isTrue(decideReap({ prState: "MERGED", ...here }).reap);
    assert.isTrue(decideReap({ prState: "CLOSED", ...here }).reap);
  });
  it("reaps a PR-less claim only when its worktree is gone", () => {
    assert.isTrue(decideReap({ prState: "NONE", ...gone }).reap);
    assert.isFalse(decideReap({ prState: "NONE", ...here }).reap);
  });
  it("keeps a PR-less claim whose worktree could not be checked", () => {
    assert.isFalse(decideReap({ prState: "NONE", ...unknown }).reap);
  });
  it("leaves everything alone when GitHub could not be read", () => {
    assert.isFalse(decideReap({ prState: "UNKNOWN", ...gone }).reap);
  });
});

describe("worktreeState", () => {
  it("tells missing from present", () => {
    assert.equal(worktreeState(NodeOS.tmpdir()), "present");
    assert.equal(worktreeState("/does/not/exist"), "absent");
    assert.equal(worktreeState(""), "unknown");
  });
  it.skipIf(process.getuid?.() === 0)("does not call an untraversable path gone", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-reap-perm-"));
    NodeFS.mkdirSync(NodePath.join(dir, "inner", "wt"), { recursive: true });
    NodeFS.chmodSync(NodePath.join(dir, "inner"), 0o000);
    try {
      assert.equal(worktreeState(NodePath.join(dir, "inner", "wt")), "unknown");
    } finally {
      NodeFS.chmodSync(NodePath.join(dir, "inner"), 0o755);
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("test-reap script", () => {
  let home = "";
  let bin = "";

  beforeEach(() => {
    home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-reap-"));
    bin = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-reap-bin-"));
    for (const dir of ["claims", "base-dirs", "logs"])
      NodeFS.mkdirSync(NodePath.join(home, dir), { recursive: true });
    // Fake gh: the PR url (or branch) names its state, e.g. .../pull/merged-1.
    NodeFS.writeFileSync(
      NodePath.join(bin, "gh"),
      `#!/bin/sh
case "$*" in
  *reused*"--head"*|*"--head"*reused*) echo MERGED; echo OPEN;;
  *reused*) echo MERGED;;
  *merged*) echo MERGED;;
  *open*) echo OPEN;;
  *nopr*) ;;
  *broken*) exit 1;;
  *) echo CLOSED;;
esac
`,
    );
    NodeFS.chmodSync(NodePath.join(bin, "gh"), 0o755);
    // Fake systemctl so the test never touches real t3-test-<port>.service units.
    NodeFS.writeFileSync(
      NodePath.join(bin, "systemctl"),
      `#!/bin/sh
echo "$*" >> "${"$"}{FAKE_SYSTEMCTL_LOG}"
case "$*" in *is-active*) echo inactive; exit 3;; esac
exit 0
`,
    );
    NodeFS.chmodSync(NodePath.join(bin, "systemctl"), 0o755);
  });

  afterEach(() => {
    NodeFS.rmSync(home, { recursive: true, force: true });
    NodeFS.rmSync(bin, { recursive: true, force: true });
  });

  function seed(
    port: number,
    branch: string,
    worktreePath: string,
    prUrl: string | null = null,
  ): void {
    NodeFS.writeFileSync(
      NodePath.join(home, "claims", `${port}.json`),
      JSON.stringify({
        schemaVersion: 1,
        externalPort: port,
        loopbackPort: port - 3670,
        testUrl: `https://example.test:${port}`,
        branch,
        worktreePath,
        baseDir: NodePath.join(home, "base-dirs", String(port)),
        prUrl,
        unit: `t3-test-${port}.service`,
        pid: null,
        claimedAt: "2026-12-08T00:00:00.000Z",
        agentNote: null,
      }),
    );
    NodeFS.mkdirSync(NodePath.join(home, "base-dirs", String(port), "userdata"), {
      recursive: true,
    });
  }

  function run(args: readonly string[]) {
    const result = NodeChildProcess.spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        T3_TEST_DEPLOY_HOME: home,
        FAKE_SYSTEMCTL_LOG: NodePath.join(home, "systemctl.log"),
        PATH: `${bin}${NodePath.delimiter}${process.env.PATH ?? ""}`,
      },
    });
    return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
  }

  it("dry run reports but changes nothing", () => {
    seed(7444, "t3/merged-one", "/does/not/exist");
    const result = run(["--dry-run"]);
    assert.equal(result.status, 0, result.stderr);
    assert.include(result.stdout, "would tear down");
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7444.json")));
  });

  it("tears down merged slots, keeps open and unreadable ones", () => {
    const here = NodeOS.tmpdir();
    seed(7444, "t3/merged-one", here);
    seed(7445, "t3/open-one", "/does/not/exist");
    seed(7446, "t3/broken-one", "/does/not/exist");
    seed(7447, "t3/nopr-gone", "/does/not/exist");
    seed(7448, "t3/nopr-here", here);
    const result = run([]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.isFalse(NodeFS.existsSync(NodePath.join(home, "claims", "7444.json")));
    assert.isFalse(NodeFS.existsSync(NodePath.join(home, "base-dirs", "7444")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7445.json")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7446.json")));
    assert.isFalse(NodeFS.existsSync(NodePath.join(home, "claims", "7447.json")));
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7448.json")));
    const log = NodeFS.readFileSync(NodePath.join(home, "systemctl.log"), "utf8");
    assert.notInclude(log, "t3-test-7445");
    assert.notInclude(log, "t3-test-7448");
  });

  it("keeps a slot whose branch has a new open PR although its stored PR is merged", () => {
    seed(7449, "t3/reused-branch", NodeOS.tmpdir(), "https://github.com/x/y/pull/merged-1");
    const result = run([]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7449.json")));
  });

  it("teardown refuses a slot reclaimed since it was judged", () => {
    seed(7450, "t3/merged-one", NodeOS.tmpdir());
    const teardown = NodePath.join(import.meta.dirname, "test-teardown.ts");
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      [teardown, "--port", "7450", "--purge", "--expect-claimed-at", "2020-01-01T00:00:00.000Z"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          T3_TEST_DEPLOY_HOME: home,
          FAKE_SYSTEMCTL_LOG: NodePath.join(home, "systemctl.log"),
          PATH: `${bin}${NodePath.delimiter}${process.env.PATH ?? ""}`,
        },
      },
    );
    assert.notEqual(result.status, 0);
    assert.isTrue(NodeFS.existsSync(NodePath.join(home, "claims", "7450.json")));
  });
});
