// The three reads of ETH_NET_0_1 this library needs, as a type, so a caller hands in whatever node or standard answers them. Each
// takes the block to read at, so every read of one file sees one state.

export interface EthfsReader {
  /** `data` is null when the call reverted or did not return; `revert` then holds the reason, if any. */
  readonly call: (
    transaction: { readonly to: string, readonly data: Uint8Array },
    block?: string
  ) => Promise<{ readonly data: Uint8Array | null, readonly revert?: Uint8Array | null }>
  readonly getCode: (address: string, block?: string) => Promise<Uint8Array>
  /** The 32-byte word at `slot` (0x-prefixed hex). */
  readonly getStorageAt: (address: string, slot: string, block?: string) => Promise<Uint8Array>
}
