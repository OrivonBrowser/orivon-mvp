// The IPFS package's reader in the place the browser asks it, for the specs of the verifier host: the two rows the declaration brings as `protocolRows`, the claim of
// `ipfs://` and `ipns://` as `protocolSchemes`, and main's part played in process. A call the host posts as `protocol-call` is answered by `createIpfsRow` with the
// context main would hand it (the row's own word, `node` or `gateways`, for a row of a walk; none for a typed address), over a `fetch` the spec fakes. Nothing here
// reaches a network.
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { LoadMode, LoadRow } from '../../../../protocols/resolution/load-order.js'
import { DEFAULT_LOAD_ORDER } from '../../../../protocols/resolution/load-order.js'
import type { SchemeClaim } from '../../../../protocols/scheme-claims.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import type { FromHost, HostConfig } from '../../../../protocols/verifier-host/protocol.js'
import { startHost } from '../../../../protocols/verifier-host/service.js'
import type { HostDeps, RunningHost } from '../../../../protocols/verifier-host/service.js'
import type { SchemeRowSource } from '../../../../protocols/verifier-host/scheme-row-source.js'
import { GATEWAYS_ROW, IPFS_DECLARATION, IPFS_READER_NAME, IPFS_RECORD, NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'
import { GATEWAYS_ROW_ID, IPFS_ORIGIN, NODE_ROW_ID } from './ipfs-rows.test-helpers.js'
import type { IpfsRow, RowOptions } from '../row.js'

export { GATEWAYS_ROW_ID, IPFS_ORIGIN, NODE_ROW_ID }

/** The handles main gives the two rows and the claim of each scheme: each maps back to one function of the declaration, and a claim's handle names its scheme, as main's does. */
export const NODE_HANDLE = 'p00000000a001'
export const GATEWAYS_HANDLE = 'p00000000a002'
export const CLAIM_HANDLE = 'p00000000a003'
export const IPNS_CLAIM_HANDLE = 'p00000000a004'

const SCHEMES = ['ipfs', 'ipns'] as const
const CLAIM_HANDLES = { ipfs: CLAIM_HANDLE, ipns: IPNS_CLAIM_HANDLE } as const
const OWN = new Map<string, { readonly id: string, readonly own: string } | undefined>([
  [NODE_HANDLE, { id: NODE_ROW_ID, own: NODE_ROW }],
  [GATEWAYS_HANDLE, { id: GATEWAYS_ROW_ID, own: GATEWAYS_ROW }],
  [CLAIM_HANDLE, undefined],
  [IPNS_CLAIM_HANDLE, undefined]
])

/**
 * The rows `rowSourcesOf` hands the host for the package: each read by the reader, under the scheme the declaration serves first, with the words the declaration gives it.
 * `reaching` says the declaration reaches a node, as main marks it: each row of it reaches that node unless the declaration says the row reads only the network. Each row says the reader checks its content, as the declaration's `identity` makes main say.
 */
export function ipfsRowSources (reaching = false): SchemeRowSource[] {
  const wordsOf = (id: string): SchemeRowSource['words'] => {
    const declared = IPFS_DECLARATION.loadRows?.find((row) => row.id === id)
    return declared === undefined ? undefined : { source: declared.source ?? IPFS_DECLARATION.name, note: declared.note, ...(declared.offer === undefined ? {} : { offer: declared.offer }), ...(declared.yes === undefined ? {} : { yes: declared.yes }) }
  }
  return [{ row: NODE_ROW_ID, handle: NODE_HANDLE, words: wordsOf(NODE_ROW) }, { row: GATEWAYS_ROW_ID, handle: GATEWAYS_HANDLE, words: wordsOf(GATEWAYS_ROW) }]
    .map(({ words, ...each }) => ({ ...each, record: IPFS_RECORD, scheme: 'ipfs', claims: [CLAIM_HANDLE, IPNS_CLAIM_HANDLE], name: IPFS_READER_NAME, ...(reaching && IPFS_DECLARATION.loadRows?.find((row) => row.id === (each.row === NODE_ROW_ID ? NODE_ROW : GATEWAYS_ROW))?.networkOnly !== true ? { reachesNode: true as const } : {}), ...(IPFS_DECLARATION.identity === IPFS_RECORD ? { checksIdentity: true as const } : {}), ...(words === undefined ? {} : { words }) }))
}

/** The claims `followSchemeClaims` makes for the two schemes the reader serves. */
export function ipfsClaims (reaching = false): SchemeClaim[] {
  return SCHEMES.map((scheme) => ({ scheme, followsNames: true, identity: IPFS_RECORD, ...(reaching ? { reachesNode: true as const } : {}), by: { row: CLAIM_HANDLES[scheme], name: IPFS_READER_NAME } }))
}

/** The person's order with the package's two rows where the declaration places them (the node's early, the gateways' late), and the two built-in IPFS rows after the rest, which load nothing. */
export function ipfsOrder (node: LoadMode = 'on', gateways: LoadMode = 'ask', swarm: LoadMode = 'on'): LoadRow[] {
  return [
    { id: 'owner', mode: 'on' },
    { id: NODE_ROW_ID, mode: node },
    { id: 'swarm-node', mode: swarm },
    { id: GATEWAYS_ROW_ID, mode: gateways },
    { id: 'https', mode: 'on' },
    { id: 'http', mode: 'off' },
    ...DEFAULT_LOAD_ORDER.filter((each) => each.id === 'ipfs-node' || each.id === 'ipfs-gateways')
  ]
}

export interface IpfsWorld {
  readonly row: IpfsRow
  /** What a spec puts in its `HostConfig` so the host loads IPFS through the package's rows and serves the two schemes. */
  readonly config: Pick<HostConfig, 'protocolRows' | 'protocolSchemes' | 'loadOrder'>
  /** A `post` for the host's deps: it forwards everything to `forward` but answers the host's calls to the reader, once `attach` has been given the host. */
  readonly post: (forward?: (message: FromHost) => void) => (message: FromHost) => void
  readonly attach: (host: RunningHost) => void
  /** The calls the host made to the reader, in order, as `<row's own word or typed>:<function>`. */
  readonly calls: string[]
  /** The tunnel each call named, in order (`undefined`: none), as `<row's own word or typed>:<function>@<route>`: the instance main asks is the one on that route. */
  readonly routes: string[]
  /** The key of the profile space each `mount` the host asked for was made under, in order: a site read on another route is mounted under another. */
  readonly mounts: string[]
}

/**
 * The reader over `fetch`, with the options `createIpfsRow` takes. `order` is the person's order the host starts with; a spec that changes it tells the host.
 * A call the reader fails with a refusal is answered `invalid`, any other failure `unavailable`, as main answers an integration that threw. `reaching`: the declaration reaches a node (`ipfsRowSources`).
 */
export function ipfsWorld (options: RowOptions & { readonly fetch: Fetch }, order: readonly LoadRow[] = ipfsOrder(), reaching = false): IpfsWorld {
  const row = createIpfsRow(options)
  const calls: string[] = []
  const mounts: string[] = []
  const routes: string[] = []
  const stoppable = new Map<number, AbortController>()
  let running: RunningHost | undefined
  const answer = async (message: Extract<FromHost, { type: 'protocol-call' }>): Promise<void> => {
    // Main drops a call whose party names another scheme than the call is for (`isProtocolAsk`), so one scheme's row is never credited with another's load: here it is told and answered invalid.
    if (!message.onBehalfOf.startsWith(`load of ${message.scheme}://`)) {
      calls.push(`malformed:${message.call.fn}`)
      running?.protocolReply({ type: 'protocol-reply', id: message.id, ok: false, code: 'invalid' })
      return
    }
    const own = OWN.get(message.row)
    const controller = new AbortController()
    stoppable.set(message.id, controller)
    const context = { depth: 1, deadlineAt: Infinity, signal: controller.signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, ...(own === undefined ? {} : { row: own }) } as unknown as IntegrationCallContext
    calls.push(`${own?.own ?? 'typed'}:${message.call.fn}`)
    routes.push(`${own?.own ?? 'typed'}:${message.call.fn}@${message.route ?? 'direct'}`)
    const { call } = message
    if (call.fn === 'mount') mounts.push(call.partition)
    try {
      const value = call.fn === 'canonical'
        ? await row.canonical(context, message.scheme, call.name)
        : call.fn === 'mount'
          ? await row.mount(context, message.scheme, call.name, call.partition)
          : await row.read(context, call.mountId, call.path, call.query, call.offset, call.length, call.form)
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
    routes,
    mounts,
    config: { protocolRows: ipfsRowSources(reaching), protocolSchemes: ipfsClaims(reaching), loadOrder: order },
    post: (forward) => (message) => {
      if (message.type === 'protocol-call') void answer(message)
      else if (message.type === 'protocol-cancel') stoppable.get(message.id)?.abort()
      else forward?.(message)
    },
    attach: (host) => { running = host }
  }
}

/** The one gateway the reader asks in a spec that starts the host over IPFS: the spec's `fetch` serves it. */
const TEST_GATEWAY = 'https://a.gateway'

/**
 * Starts the host over the spec's `config` and `deps` with IPFS loaded through the package's rows, the gateways On and the node Off as a host with no node of its own
 * has them: the reader fetches through `deps.fetch`, and answers the calls the host posts to it. A spec that loads through the node, or in another order, passes `order`.
 */
export async function startHostOverIpfs (config: HostConfig, deps: HostDeps, order: readonly LoadRow[] = ipfsOrder('off', 'on')): Promise<RunningHost> {
  const world = ipfsWorld({ fetch: deps.fetch as Fetch, gateways: [TEST_GATEWAY], nameServices: [] }, order)
  const host = await startHost({ ...config, ...world.config }, { ...deps, post: world.post(deps.post) })
  world.attach(host)
  return host
}
