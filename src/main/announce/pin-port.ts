// What the IPFS package's copy at a pinning service and the Delete of a site ask of it, as types: the acts, their words and what a service holds of a folder. A service is
// the IPFS package's to build (`src/packages/ipfs/`), so these are the shape core asks for and the package fills in, and core imports nothing of how one is reached.
// Durable: types only.

/** Why a request to a service did not end well: the failure kinds the person's report counts. */
export type PinFailureKind = 'token' | 'funds' | 'refused' | 'rate' | 'server' | 'network' | 'timeout' | 'shape' | 'redirect' | 'local-address'

export type KeepOutcome = 'asked' | 'already-held' | 'different-content' | 'no-service' | PinFailureKind
/** `kept-for-another`: every folder asked about is still kept or announced by another site, so the service was asked nothing. `unchecked`: whether another site keeps them could not be told, so the service was asked nothing. */
export type ReleaseOutcome = 'released' | 'nothing-held' | 'no-service' | 'kept-for-another' | 'unchecked' | PinFailureKind
export type PinState = 'none' | 'queued' | 'pinning' | 'pinned' | 'failed' | 'unknown'

/** What is shown of one folder: its state at the service, and in words why, when the state needs them. */
export interface PinReading {
  readonly state: PinState
  readonly reason?: string
}

/** Which of these folders some other caller still keeps or announces; undefined when that could not be told, which spares them all. */
export type KeptByOthers = (cids: readonly string[]) => Promise<ReadonlySet<string> | undefined>

export interface PinningService {
  /** The host of the service, or undefined when none is set. */
  name: () => Promise<string | undefined>
  /** Asks the service to keep the folder, hinting where it can fetch it from. */
  keep: (cid: string, origins: readonly string[], signal?: AbortSignal) => Promise<KeepOutcome>
  /** Asks the service to let go of the pins the browser made of the folder (never one the person made), unless `others` says another caller still keeps or announces it. */
  release: (cid: string, signal?: AbortSignal, others?: KeptByOthers) => Promise<ReleaseOutcome>
  /**
   * Asks the service to let go of the pins the browser made of each of these folders that `others` does not say another caller still keeps or announces (without
   * `others` none is spared): `released` when any pin was removed, `nothing-held` when the service listed none of the browser's, `kept-for-another` when every
   * folder was spared, `unchecked` when `others` could not tell (nothing is asked then), the first failure when the service could not be asked or refused. The
   * service is asked nothing, and `others` nothing, while no service is set.
   */
  releaseMany: (cids: readonly string[], signal?: AbortSignal, others?: KeptByOthers) => Promise<ReleaseOutcome>
  /** What the service holds of each folder, in the order asked. */
  states: (cids: readonly string[], signal?: AbortSignal) => Promise<ReadonlyMap<string, PinReading>>
}
