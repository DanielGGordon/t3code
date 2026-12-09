// @effect-diagnostics nodeBuiltinImport:off -- Runs before the server's module graph loads.
import * as NodeOS from "node:os";
import * as NodeV8 from "node:v8";

const SMALL_MACHINE_BYTES = 8 * 1024 ** 3;

/** `T3CODE_MEMORY_PROFILE`: `small` forces it on, `default` off; anything else decides by memory. */
export function shouldOptimizeForSize(input: {
  readonly profile: string | undefined;
  /** `process.constrainedMemory()`: 0 when unknown, about 2^64 when the cgroup has no cap. */
  readonly constrainedMemory: number;
  readonly totalMemory: number;
}): boolean {
  const profile = input.profile?.trim().toLowerCase();
  if (profile === "small") return true;
  if (profile === "default") return false;
  const available =
    input.constrainedMemory > 0
      ? Math.min(input.constrainedMemory, input.totalMemory)
      : input.totalMemory;
  return available <= SMALL_MACHINE_BYTES;
}

// Set at runtime because single executables bake their execArgv and cannot vary it by machine,
// and NODE_OPTIONS would leak into agents, terminals and provider CLIs.
export function applyMemoryProfile(): void {
  try {
    const enabled = shouldOptimizeForSize({
      profile: process.env.T3CODE_MEMORY_PROFILE,
      constrainedMemory: process.constrainedMemory(),
      totalMemory: NodeOS.totalmem(),
    });
    if (enabled) NodeV8.setFlagsFromString("--optimize-for-size");
  } catch {}
}
