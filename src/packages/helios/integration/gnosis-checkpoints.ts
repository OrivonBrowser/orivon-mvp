// The checkpoint Gnosis Chain's client starts from. The release ships none: a Gnosis checkpoint is past the age it may be (ten hours, `chain-params.ts`) before anyone installs the release, so
// each start fetches one by the rule Ethereum's renewal follows (`fetchAgreedCheckpoint`): Orivon's two beacon servers must give the same finalized head, or, when the person named a
// consensus server of their own, that server alone, and then no other is asked. A root past its age is never started from. The page's `fetch` asks; nothing is kept between starts.
import { CHAIN_PARAMS } from './chain-params.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { chooseRunTimeCheckpoint } from './checkpoint.js'
import { CheckpointFetcher, fetchAgreedCheckpoint } from './checkpoint-fetch.js'
import type { FetchOutcome } from './checkpoint-fetch.js'
import { beaconJson, countedCheckpointGet } from './checkpoints.js'
import type { CheckpointDeps, Checkpoints, NetworkServers } from './checkpoints.js'

/** How long the beacon servers are given: a client waits for the answer as it starts. */
const FETCH_DEADLINE_MS = 10_000
/** A checkpoint fetched this recently is given again: a client that retries over and over does not cost the servers an attempt each time. */
const REUSE_MS = 5_000
/** After a failed attempt, none for this long (doubling to the longest), so a person who is offline is not asked of the servers at each retry of a client. */
const FAILURE_WAIT = { firstMs: 10_000, maxMs: 60_000 } as const

export interface GnosisCheckpointDeps {
  /** The page's `fetch`. */
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
  readonly now?: () => number
  /** The servers that vouch for a checkpoint, read at each ask because the person can change them; a consensus server of the person's is the only voice (`sole`). */
  readonly servers: () => NetworkServers & { readonly sole?: boolean }
  /** As `CheckpointDeps`: told how each request to a checkpoint server ended, and how far the servers' time says this computer's clock is off. */
  readonly heard?: CheckpointDeps['heard']
  readonly onLead?: CheckpointDeps['onLead']
  readonly route?: CheckpointDeps['route']
}

export function gnosisCheckpoints (deps: GnosisCheckpointDeps): Checkpoints {
  const now = deps.now ?? Date.now
  const chain = CHAIN_PARAMS.gnosis
  const get = beaconJson(deps.fetch, deps.route)
  /** How far this computer's clock was behind the servers' at the last fetch. */
  let leadMs = 0
  const fetcher = new CheckpointFetcher({
    run: async (): Promise<FetchOutcome> => {
      const servers = deps.servers()
      // The servers' time, where their headers agree this computer's clock is off, is what `fetchAgreedCheckpoint` judges the checkpoint by.
      return await fetchAgreedCheckpoint(countedCheckpointGet(get, servers.checkpointBeaconApis, deps.heard), servers.checkpointBeaconApis, servers.consensusRpc, Math.floor(now() / 1000), { chain, onLead: (lead) => { leadMs = lead.ms; deps.onLead?.(lead) }, deadlineMs: deps.route?.().firstWait(FETCH_DEADLINE_MS) ?? FETCH_DEADLINE_MS, ...(servers.sole === true ? { minServers: 1 as const } : {}) })
    },
    now,
    backoff: FAILURE_WAIT
  })
  let given: { readonly root: string, readonly at: number } | undefined
  /** The servers the last ask went to: other servers may serve what the last ones did not, and their failures are not these ones'. */
  let askedOf: string | undefined

  const fresh = async (): Promise<string | undefined> => {
    const servers = deps.servers()
    const asking = JSON.stringify([servers.consensusRpc, servers.checkpointBeaconApis])
    if (askedOf !== undefined && askedOf !== asking) {
      given = undefined
      fetcher.reset()
    }
    askedOf = asking
    if (given !== undefined && now() - given.at < REUSE_MS) return given.root
    const outcome = await fetcher.renew()
    if (!outcome.ok) return undefined
    const { root, timestamp, servers: fetchedFrom } = outcome.checkpoint
    const choice = chooseRunTimeCheckpoint({ root, timestamp, fetchedFrom }, Math.floor((now() + leadMs) / 1000), chain.maxCheckpointAgeSeconds)
    if (!choice.ok) return undefined
    given = { root: choice.checkpoint.root, at: now() }
    return given.root
  }

  return {
    clockLeadMs: () => leadMs,
    proxyAnswers: () => { fetcher.reset() },
    start: async () => {
      const root = await fresh()
      if (root === undefined) throw new ResolutionError('unavailable', `no recent ${chain.name} checkpoint could be had`)
      return root
    },
    renew: fresh,
    retry: async () => undefined,
    bootstrapMissing: () => {},
    note: () => {},
    reading: () => {
      const fetchProblem = fetcher.lastProblem()
      return { ok: false, problem: 'none-kept', ...(fetchProblem === undefined ? {} : { fetchProblem }), asked: [...deps.servers().checkpointBeaconApis] }
    }
  }
}
