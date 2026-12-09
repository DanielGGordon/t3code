// @effect-diagnostics nodeBuiltinImport:off - Plain Node script that deliberately avoids the Effect toolchain.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, assert, beforeEach, it } from "@effect/vitest";

import {
  activateBundle,
  bundlesDirFor,
  pruneBundles,
  releaseLink,
  rollbackBundle,
  slotLinkName,
} from "./server-bundle.ts";

let checkout = "";

beforeEach(() => {
  checkout = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-server-bundle-"));
});

afterEach(() => {
  NodeFS.rmSync(checkout, { recursive: true, force: true });
});

function fakeBuild(name: string): string {
  const dir = NodePath.join(bundlesDirFor(checkout), name);
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, "bin.mjs"), "");
  NodeFS.writeFileSync(NodePath.join(dir, "BUILD"), `commit=${name}\nbuilt-at=now\n`);
  return dir;
}

const link = (name: string) => NodeFS.readlinkSync(NodePath.join(bundlesDirFor(checkout), name));
const has = (name: string) => NodeFS.existsSync(NodePath.join(bundlesDirFor(checkout), name));

it("activate keeps the replaced build as previous; rollback swaps them back and forth", () => {
  activateBundle(checkout, fakeBuild("a"));
  activateBundle(checkout, fakeBuild("b"));
  assert.deepEqual([link("current"), link("previous")], ["b", "a"]);

  rollbackBundle(checkout);
  assert.deepEqual([link("current"), link("previous")], ["a", "b"]);
  rollbackBundle(checkout);
  assert.deepEqual([link("current"), link("previous")], ["b", "a"]);
});

it("refuses to activate an unfinished build", () => {
  const partial = fakeBuild("c.partial");
  assert.throws(() => activateBundle(checkout, partial), /not a finished build/);
  const noInfo = fakeBuild("d");
  NodeFS.rmSync(NodePath.join(noInfo, "BUILD"));
  assert.throws(() => activateBundle(checkout, noInfo), /not a finished build/);
});

it("prune drops only builds no link points at, and leaves a fresh .partial alone", () => {
  activateBundle(checkout, fakeBuild("old"));
  activateBundle(checkout, fakeBuild("prev"));
  activateBundle(checkout, fakeBuild("cur"));
  activateBundle(checkout, fakeBuild("slot"), slotLinkName(7444));
  fakeBuild("unlinked");
  fakeBuild("inflight.partial");

  assert.deepEqual(pruneBundles(checkout).toSorted(), ["old", "unlinked"]);
  for (const kept of ["prev", "cur", "slot", "inflight.partial"]) assert.isTrue(has(kept));

  assert.deepEqual(releaseLink(checkout, slotLinkName(7444)), ["slot"]);
  assert.isFalse(has(slotLinkName(7444)));
});
