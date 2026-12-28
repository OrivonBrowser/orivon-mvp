// Bounds on what an EthFS file may cost. Hitting one is a refusal, never a truncated success.

export interface EthfsLimits {
  /** The stored text of one file. A File lives in one data contract, which lists at most `maxSlices` chunks of `maxChunkBytes`. */
  readonly maxFileBytes: number
  /** The most slices a File that fits one data contract can list: (24,576 - 1 - 128) / 96, rounded down. */
  readonly maxSlices: number
  /** One chunk: the EIP-170 code size limit less the STOP byte every data contract starts with. */
  readonly maxChunkBytes: number
  /** Chunks asked of the node at once. */
  readonly readConcurrency: number
  /** What a gunzip may produce, since 6 MiB of gzip can inflate a thousandfold. */
  readonly maxDecodedBytes: number
  /** The `data` an `ETH_0_1.signTransaction` accepts. */
  readonly maxTransactionDataBytes: number
  readonly maxFilenameBytes: number
  readonly maxMetadataBytes: number
}

export const DEFAULT_LIMITS: EthfsLimits = {
  maxFileBytes: 6 * 1024 * 1024,
  maxSlices: 254,
  maxChunkBytes: 0x6000 - 1,
  readConcurrency: 8,
  maxDecodedBytes: 32 * 1024 * 1024,
  maxTransactionDataBytes: 64 * 1024,
  maxFilenameBytes: 1024,
  maxMetadataBytes: 4096
}

export function withLimits (given: Partial<EthfsLimits> | undefined): EthfsLimits {
  return given === undefined ? DEFAULT_LIMITS : { ...DEFAULT_LIMITS, ...given }
}
