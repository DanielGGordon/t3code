import { describe, expect, it } from "vite-plus/test";

import { shouldOptimizeForSize } from "./memoryProfile.ts";

const GiB = 1024 ** 3;
const NO_CGROUP_CAP = 2 ** 64;

describe("shouldOptimizeForSize", () => {
  it("decides by the cgroup cap when there is one", () => {
    expect(
      shouldOptimizeForSize({
        profile: undefined,
        constrainedMemory: 4 * GiB,
        totalMemory: 128 * GiB,
      }),
    ).toBe(true);
    expect(
      shouldOptimizeForSize({
        profile: undefined,
        constrainedMemory: 16 * GiB,
        totalMemory: 128 * GiB,
      }),
    ).toBe(false);
  });

  it("decides by total memory when the cgroup has no cap or it is unknown", () => {
    for (const constrainedMemory of [NO_CGROUP_CAP, 0]) {
      expect(
        shouldOptimizeForSize({ profile: undefined, constrainedMemory, totalMemory: 4 * GiB }),
      ).toBe(true);
      expect(
        shouldOptimizeForSize({ profile: undefined, constrainedMemory, totalMemory: 125 * GiB }),
      ).toBe(false);
    }
  });

  it("counts exactly 8 GiB as small and anything above as not", () => {
    const decide = (memory: number) =>
      shouldOptimizeForSize({ profile: "auto", constrainedMemory: memory, totalMemory: 64 * GiB });
    expect(decide(8 * GiB)).toBe(true);
    expect(decide(8 * GiB + 1)).toBe(false);
  });

  it("lets T3CODE_MEMORY_PROFILE force either way and ignores values it does not know", () => {
    const decide = (profile: string, totalMemory: number) =>
      shouldOptimizeForSize({ profile, constrainedMemory: NO_CGROUP_CAP, totalMemory });
    expect(decide("small", 125 * GiB)).toBe(true);
    expect(decide(" Small ", 125 * GiB)).toBe(true);
    expect(decide("default", 2 * GiB)).toBe(false);
    expect(decide("auto", 2 * GiB)).toBe(true);
    expect(decide("tiny", 2 * GiB)).toBe(true);
    expect(decide("tiny", 125 * GiB)).toBe(false);
  });
});
