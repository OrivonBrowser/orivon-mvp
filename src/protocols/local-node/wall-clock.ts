// The wall clock a node's component reads, moved by how far this computer's clock is off (`clock-lead.ts`).

type WasiTime = { readonly seconds: bigint, readonly nanoseconds: number }
export type WallClock = Record<string, unknown> & { readonly now: () => WasiTime }

/** `clock` with its `now` moved by `leadMs()`: the node judges its records by it, and its own TLS the certificate dates. */
export function movedWallClock (clock: WallClock, leadMs: () => number): WallClock {
  return {
    ...clock,
    now: () => {
      const { seconds, nanoseconds } = clock.now()
      const moved = seconds * 1_000_000_000n + BigInt(nanoseconds) + BigInt(Math.round(leadMs())) * 1_000_000n
      return { seconds: moved / 1_000_000_000n, nanoseconds: Number(moved % 1_000_000_000n) }
    }
  }
}
