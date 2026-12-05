// The Swarm package's reader in the place the browser asks it, for the specs of the verifier host: the row the declaration brings as a `protocolRow`, the claim of `bzz://` as a
// `protocolScheme`, and main's part played in process. A call the host posts as `protocol-call` is answered by `createSwarmRow` with the context main would hand it, over a `fetch` the
// spec fakes and a `wake` it counts. Nothing here reaches a network.
import { loadRowEntryId } from '../../../../integrations/load-rows.js'
import type { LoadMode, LoadRow } from '../../../../protocols/resolution/load-order.js'
import { DEFAULT_LOAD_ORDER } from '../../../../protocols/resolution/load-order.js'
import type { SchemeClaim } from '../../../../protocols/scheme-claims.js'
import type { FromHost, HostConfig } from '../../../../protocols/verifier-host/protocol.js'
import type { RunningHost } from '../../../../protocols/verifier-host/service.js'
import type { SchemeRowSource } from '../../../../protocols/verifier-host/scheme-row-source.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_READER_ID, SWARM_READER_NAME, SWARM_RECORD, SWARM_SCHEME } from '../../integration/declaration.js'
import { createSwarmRow } from '../row.js'
import type { RowOptions, SwarmRow } from '../row.js'

/** The origin the package's page is served at, which its row's id is made from. */
export const SWARM_ORIGIN = 'https://swarm.orivon.eth'
export const SWARM_ROW_ID = loadRowEntryId(SWARM_ORIGIN, SWARM_READER_ID, SWARM_RECORD)

/** The handles main gives the row and the scheme's claim. */
export const ROW_HANDLE = 'p00000000b001'
export const CLAIM_HANDLE = 'p00000000b002'

/** The row `rowSourcesOf` hands the host for the package. `reachesNode`: main's word that the declaration reaches a node. */
export function swarmRowSources (reachesNode: boolean): SchemeRowSource[] {
  const declared = SWARM_PROTOCOL_DECLARATION.loadRows?.find((row) => row.record === SWARM_RECORD)
  const words: SchemeRowSource['words'] = declared === undefined ? undefined : { source: declared.source ?? SWARM_READER_NAME, note: declared.note, ...(declared.offer === undefined ? {} : { offer: declared.offer }), ...(declared.yes === undefined ? {} : { yes: declared.yes }) }
  return [{ row: SWARM_ROW_ID, handle: ROW_HANDLE, record: SWARM_RECORD, scheme: SWARM_SCHEME, name: SWARM_READER_NAME, ...(words === undefined ? {} : { words }), ...(reachesNode ? { reachesNode: true as const } : {}) }]
}

/** The claim `followSchemeClaims` makes for the scheme the reader serves. */
export function swarmClaims (reachesNode: boolean): SchemeClaim[] {
  return [{ scheme: SWARM_SCHEME, followsNames: true, identity: SWARM_RECORD, ...(reachesNode ? { reachesNode: true as const } : {}), by: { row: CLAIM_HANDLE, name: SWARM_READER_NAME } }]
}

/** The person's order with the package's row where the declaration places it (early) and the web rows after. */
export function swarmOrder (mode: LoadMode = 'on'): LoadRow[] {
  return [{ id: 'owner', mode: 'on' }, { id: SWARM_ROW_ID, mode }, ...DEFAULT_LOAD_ORDER.filter((each) => each.id === 'https' || each.id === 'http')]
}

export interface SwarmWorld {
  readonly row: SwarmRow
  /** What a spec puts in its `HostConfig` so the host loads Swarm through the package's row and serves its scheme. */
  readonly config: Pick<HostConfig, 'protocolRows' | 'protocolSchemes' | 'loadOrder'>
  /** A `post` for the host's deps: it forwards everything to `forward` but answers the host's calls to the reader, once `attach` has been given the host. */
  readonly post: (forward?: (message: FromHost) => void) => (message: FromHost) => void
  readonly attach: (host: RunningHost) => void
  /** The calls the host made to the reader, in order, as `<row's own word or typed>:<function>`. */
  readonly calls: string[]
}

/** The reader over the options `createSwarmRow` takes. A call the reader fails with a refusal is answered `invalid`, any other failure `unavailable`, as main answers an integration that threw. */
export function swarmWorld (options: RowOptions, reachesNode: boolean, order: readonly LoadRow[] = swarmOrder()): SwarmWorld {
  const row = createSwarmRow(options)
  const calls: string[] = []
  const stoppable = new Map<number, AbortController>()
  let running: RunningHost | undefined
  const answer = async (message: Extract<FromHost, { type: 'protocol-call' }>): Promise<void> => {
    const controller = new AbortController()
    stoppable.set(message.id, controller)
    const context = { depth: 1, deadlineAt: Infinity, signal: controller.signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, ...(message.row === ROW_HANDLE ? { row: { id: SWARM_ROW_ID, own: SWARM_RECORD } } : {}) } as unknown as Parameters<SwarmRow['canonical']>[0]
    calls.push(`${message.row === ROW_HANDLE ? SWARM_RECORD : 'typed'}:${message.call.fn}`)
    const { call } = message
    try {
      const value = call.fn === 'canonical'
        ? await row.canonical(context, message.scheme, call.name)
        : call.fn === 'mount'
          ? await row.mount(context, message.scheme, call.name, call.partition)
          : await row.read(context, call.mountId, call.path, call.query, call.offset, call.length)
      running?.protocolReply({ type: 'protocol-reply', id: message.id, ok: true, value })
    } catch (error) {
      running?.protocolReply({ type: 'protocol-reply', id: message.id, ok: false, code: (error as { code?: unknown }).code === 'invalid' ? 'invalid' : 'unavailable' })
    } finally {
      stoppable.delete(message.id)
    }
  }
  return {
    row,
    calls,
    config: { protocolRows: swarmRowSources(reachesNode), protocolSchemes: swarmClaims(reachesNode), loadOrder: order },
    post: (forward) => (message) => {
      if (message.type === 'protocol-call') void answer(message)
      else if (message.type === 'protocol-cancel') stoppable.get(message.id)?.abort()
      else forward?.(message)
    },
    attach: (host) => { running = host }
  }
}
