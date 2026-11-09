// The verifier subsystem's side of Gnosis Chain's light client, kept apart from the shared one's: the servers it asks, the checkpoint each of its starts is
// given, the files of its build and the problem finding them, and what the host last reported of it. It runs only while something reads the chain, so
// the subsystem forgets its state whenever the host goes. No `electron` import: whether servers may be asked, and the request itself, come in.

import type { LightClientState } from '../../protocols/verifier-host/protocol.js'
import { gnosisClientFiles, locateGnosisClient } from './gnosis-client.js'
import { createGnosisCheckpoints } from './gnosis-checkpoint.js'
import { gnosisClientLog } from './gnosis-view.js'
import { EthServersSource } from './eth-servers-source.js'
import { effectiveGnosisServers, gnosisServersLine } from './eth-servers.js'
import type { LightClientLogLine } from './status-view.js'

export interface GnosisWiringDeps {
  /** Whether the light client is on and this build asks real servers: a checkpoint is fetched only then, and never in a test build. */
  readonly asksServers: () => boolean
  /** Asks a beacon server for a JSON answer: `local` is the person's own consensus server, reached by `local-rpc-fetch.ts` and by nothing else. */
  readonly get: (url: string, local?: string) => Promise<unknown>
  /** The time a checkpoint's age is measured against, in ms; the true time when absent. A test build replaying recorded answers sets it. */
  readonly now?: () => number
  /** Where a line for the main log goes when the build's files cannot be found: no client runs to report that, and the reason is in no other log. */
  readonly note?: (line: LightClientLogLine) => void
}

export function createGnosisWiring (deps: GnosisWiringDeps) {
  /** The Gnosis Chain servers its light client asks: Orivon's, or the person's. Read at each host start and each time a view is drawn. */
  const servers = new EthServersSource(() => effectiveGnosisServers({ choice: 'orivon', rpcs: '', beacon: '' }))
  /** Gnosis Chain's light client, once something has read the chain since the host started: it runs only while something does. */
  let client: LightClientState | undefined
  /** Whether the client has started since the host did or since it last stopped: the log says which servers it asks once for each start. */
  let running = false
  /** Why the build's files cannot be loaded, as the last start of the host found: Settings and the Integrations page say it, since no client runs to. */
  let filesProblem: string | undefined
  const log = gnosisClientLog()
  /** Its light client asks for one each time it starts (the release ships none that would still be good): from the servers it was given. */
  const checkpoints = createGnosisCheckpoints({
    enabled: deps.asksServers,
    ...(deps.now !== undefined && { now: deps.now }),
    get: async (url) => {
      const { url: consensus, local } = servers.consensus()
      return await deps.get(url, local ? consensus : undefined)
    },
    consensusRpc: () => {
      const current = servers.current()
      return current.own.consensus ? current.consensusRpc : undefined
    }
  })

  return {
    servers,
    checkpoints,
    /** The inputs of the host's config: the servers, and the build's files as the last look at them found them. */
    hostInputs: {
      servers,
      artifact: async () => {
        const found = await locateGnosisClient()
        const before = filesProblem
        filesProblem = found.ok ? undefined : found.reason
        if (filesProblem !== undefined && filesProblem !== before) deps.note?.({ level: 'error', text: `Gnosis light client failed: ${filesProblem}` })
        return found
      },
      files: gnosisClientFiles
    },
    /** What the client is doing, for the views: what the host reported, or the failure to find its files when it has reported nothing. */
    state: (): LightClientState | undefined => client ?? (filesProblem === undefined ? undefined : { state: 'failed', reason: filesProblem, retryAt: undefined } as const),
    /** The host reported the client's state: the lines to log for it, in order. The first state of a start also says which servers are the person's. */
    reported: (value: LightClientState): readonly LightClientLogLine[] => {
      client = value
      const started = !running && value.state !== 'off'
      running = value.state !== 'off'
      const yours = started ? gnosisServersLine(servers.hosted()) : undefined
      const status = log(value)
      return [...(yours === undefined ? [] : [{ level: 'log', text: yours } as const]), ...(status === undefined ? [] : [status])]
    },
    /** The host went away or slept: nothing runs, and the next read starts the client again. */
    hostGone: (): void => {
      client = undefined
      running = false
    }
  }
}
