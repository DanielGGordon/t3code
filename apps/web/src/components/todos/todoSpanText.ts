import type { useGT } from "gt-react";

import type { TodoSpan } from "./todoDock.logic";

export function spanText(gt: ReturnType<typeof useGT>, { unit, count }: TodoSpan): string {
  if (unit === "minute") return gt`${{ count }}m`;
  if (unit === "hour") return gt`${{ count }}h`;
  return gt`${{ count }}d`;
}
