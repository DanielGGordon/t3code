export interface WokenThreadsOffer {
  readonly count: number;
  readonly snooze: () => void;
}

let registeredOffer: (() => WokenThreadsOffer | null) | null = null;

export function registerWokenThreads(read: () => WokenThreadsOffer | null): () => void {
  registeredOffer = read;
  return () => {
    if (registeredOffer === read) registeredOffer = null;
  };
}

/** The mounted sidebar's woken threads, in its project scope. Null when there are none. */
export function readWokenThreads(): WokenThreadsOffer | null {
  return registeredOffer?.() ?? null;
}
