// The node the person named, from both sides: what the Swarm package page may do with it (name it, choose it, forget it) and what the publisher asks of it (a
// handle: its API, whether it is ready, how it is shown). An address is kept only after the node answered as a Bee node, its token only in the
// credential vault, and which node publishes is the person's alone: naming a node does not choose it.

import { MAX_UPLOAD_SECONDS } from '../../../../../protocols/swarm-node/upload-clock.js'
import type { OwnNodePlace } from '../../../../../main/sessions/own-node-place.js'
import type { CredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { createNodeApi } from '../../../publisher/node-api.js'
import type { NodeKind, OwnNodeHandle } from '../../../publisher/ports.js'
import type { SwarmPublishStats } from '../../../publisher/stats.js'
import { parseNodeAddress } from './address.js'
import type { NodeAddress, NodeRoad } from './address.js'
import { checkBeeNode } from './bee-check.js'
import { createNodeFetch, NodeRefused } from './node-fetch.js'
import type { NodeFetch, Roads } from './node-fetch.js'
import { NO_NODE } from './store.js'
import type { OwnNodeStore } from './store.js'
import { tokenOf } from '../../../publisher/own-node/token.js'
import { CHECK_WORDS, KEEP_WORDS, NODE_WORDS, STATE_WORDS, TOKEN_FORM_WORDS } from '../../../publisher/own-node/words.js'
import type { CancelKind, CheckOutcome } from '../../../publisher/own-node/words.js'

/** The id of the node's token in the vault. */
export const TOKEN_ID = 'swarm-node-token'

const REQUEST_MS = 120_000
const UPLOAD_MS = (MAX_UPLOAD_SECONDS + 60) * 1000
const CHECK_MS = 15_000
const READY_MS = 10_000
/** The statuses a Bee node answers `/readiness` with while it is not ready yet. */
const NOT_READY = new Set([400, 425, 429, 502, 503, 504])

type Kept = NodeAddress & { ok: true }

export interface OwnNodeDeps {
  readonly store: OwnNodeStore
  readonly vault: Pick<CredentialVault, 'put' | 'get' | 'remove' | 'has' | 'persistent'>
  /** The roads for an ordinary request, and for an upload, whose node answers only once every chunk is taken. */
  readonly roads: Roads
  readonly uploadRoads: Roads
  readonly stats: Pick<SwarmPublishStats, 'checked' | 'readBack' | 'cancelled'>
  /** Told where the node is whenever that changes, and once at the start: only a node on this computer or a home network has a place. */
  readonly placed: (place: OwnNodePlace | undefined) => void
}

/** What the Swarm package page is shown. Nothing a node answered is in it, and the token never is. */
export interface OwnNodeView {
  readonly chosen: NodeKind
  readonly named: boolean
  /** The address as kept, for the person's own box. */
  readonly url: string | undefined
  /** The address as it may be shown anywhere else: a key-like part hidden. */
  readonly shown: string | undefined
  readonly road: NodeRoad | undefined
  readonly tokenKept: boolean
  /** Whether the token is still there after the browser restarts. */
  readonly tokenLasts: boolean
  readonly checking: boolean
  readonly words: string
}

export interface OwnNodeReply {
  readonly ok: boolean
  /** Fixed words: what happened, or why nothing changed. */
  readonly words: string
  readonly view: OwnNodeView
}

export interface OwnNode {
  view: () => Promise<OwnNodeView>
  /** Asks the node at the address typed and, when it answers as a Bee node, keeps it. An empty token keeps the token of the same node, and none for another. */
  check: (input: { readonly url?: unknown, readonly token?: unknown }) => Promise<OwnNodeReply>
  choose: (which: NodeKind) => Promise<OwnNodeReply>
  forget: () => Promise<OwnNodeReply>
  chosen: () => NodeKind
  /** The node as the publisher asks it, or undefined while none is named. */
  handle: () => OwnNodeHandle | undefined
}

function placeOf (kept: Kept | undefined): OwnNodePlace | undefined {
  if (kept === undefined || kept.road !== 'local') return undefined
  return { host: new URL(kept.url).hostname, port: kept.port === '' ? (kept.url.startsWith('https:') ? 443 : 80) : Number(kept.port) }
}

/** Why the node cannot take a request now, in words, or undefined when it can. */
async function readiness (fetch: NodeFetch, url: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${url}/readiness`, { signal: AbortSignal.timeout(READY_MS) })
    await response.body?.cancel().catch(() => {})
    if (response.status === 200) return undefined
    if (response.status === 401 || response.status === 403) return NODE_WORDS.token
    return NOT_READY.has(response.status) ? NODE_WORDS.notReady : NODE_WORDS.unreachable
  } catch (error) {
    return error instanceof NodeRefused ? refusedWords(error) : NODE_WORDS.unreachable
  }
}

/** What a refused request says to the person: the name led inside, connected inside, could not be told, or went by a proxy inside. A refusal for another address is no answer. */
function refusedWords (refusal: NodeRefused): string {
  switch (refusal.kind) {
    case 'inside': return NODE_WORDS.inside
    case 'connected-inside': return NODE_WORDS.connectedInside
    case 'unobserved': return NODE_WORDS.unobserved
    case 'proxy': return NODE_WORDS.proxy
    default: return NODE_WORDS.unreachable
  }
}

export function createOwnNode (deps: OwnNodeDeps): OwnNode {
  const { store, vault, stats } = deps
  let checking = false
  let askedThisRun = false
  let built: { readonly url: string, readonly handle: OwnNodeHandle } | undefined
  let queue: Promise<unknown> = Promise.resolve()

  const kept = (): Kept | undefined => {
    const url = store.read().url
    if (url === undefined) return undefined
    const parsed = parseNodeAddress(url)
    return parsed.ok ? parsed : undefined
  }
  const token = async (): Promise<string | undefined> => await vault.get(TOKEN_ID)
  const cancelled = (kind: CancelKind): void => { stats.cancelled(kind) }
  /** One change at a time: a check, a choice and a forgetting do not interleave. */
  const serial = async <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return await next
  }

  function build (address: Kept): OwnNodeHandle {
    const ordinary = createNodeFetch({ address, roads: deps.roads, token, deadlineMs: REQUEST_MS, cancelled })
    const long = createNodeFetch({ address, roads: deps.uploadRoads, token, deadlineMs: UPLOAD_MS, cancelled })
    return {
      node: createNodeApi({ endpoint: () => address.url, fetch: ordinary, uploadFetch: long, readBack: { counted: (outcome) => { stats.readBack(outcome) } } }),
      ready: async () => await readiness(ordinary, address.url),
      shown: address.display
    }
  }

  function wordsOf (named: boolean): string {
    if (checking) return STATE_WORDS.checking
    if (!named) return STATE_WORDS.empty
    return askedThisRun ? STATE_WORDS.kept : STATE_WORDS.keptUnchecked
  }

  async function view (): Promise<OwnNodeView> {
    const address = kept()
    const tokenKept = vault.has(TOKEN_ID)
    return {
      chosen: store.read().chosen, named: address !== undefined, url: address?.url, shown: address?.display, road: address?.road,
      tokenKept, tokenLasts: tokenKept && await vault.persistent(), checking, words: wordsOf(address !== undefined)
    }
  }

  type Outcome = { readonly ok: boolean, readonly words: string }
  const failed = (words: string): Outcome => ({ ok: false, words })
  const reply = async (ok: boolean, words: string): Promise<OwnNodeReply> => ({ ok, words, view: await view() })

  /** Keeps `address` and the token typed for it, or says why not. The token of the node before is gone before the address of another is written, so it never reaches the new one. */
  async function keep (address: Kept, typed: string | undefined, same: boolean): Promise<string | undefined> {
    if (same) return typed !== undefined && !(await vault.put(TOKEN_ID, typed)) ? KEEP_WORDS.token : undefined
    const before = store.read()
    try {
      await vault.remove(TOKEN_ID)
    } catch {
      return KEEP_WORDS.token
    }
    try {
      await store.write({ chosen: before.chosen, url: address.url })
    } catch {
      return KEEP_WORDS.setting
    }
    if (typed !== undefined && !(await vault.put(TOKEN_ID, typed))) {
      await store.write({ chosen: before.chosen, url: undefined }).catch(() => undefined)
      deps.placed(undefined)
      return KEEP_WORDS.token
    }
    deps.placed(placeOf(address))
    return undefined
  }

  async function checkOnce (input: { readonly url?: unknown, readonly token?: unknown }): Promise<Outcome> {
    const address = parseNodeAddress(input.url)
    if (!address.ok) {
      stats.checked('address')
      return failed(address.words)
    }
    const given = typeof input.token === 'string' && input.token.trim() !== ''
    const typed = given ? tokenOf(input.token) : undefined
    if (given && typed === undefined) {
      stats.checked('token')
      return failed(TOKEN_FORM_WORDS)
    }
    const current = kept()
    const same = current?.url === address.url
    const used = typed ?? (same ? await token() : undefined)
    const result = await checkBeeNode(createNodeFetch({ address, roads: deps.roads, token: async () => used, deadlineMs: CHECK_MS, cancelled }), address.url)
    const outcome: CheckOutcome = result.ok ? 'ok' : result.outcome
    stats.checked(outcome)
    if (!result.ok) return failed(CHECK_WORDS[result.outcome])
    const failure = await keep(address, typed, same)
    if (failure !== undefined) return failed(failure)
    askedThisRun = true
    return { ok: true, words: STATE_WORDS.kept }
  }

  deps.placed(placeOf(kept()))

  return {
    view,
    chosen: () => store.read().chosen,
    handle () {
      const address = kept()
      if (address === undefined) return undefined
      if (built?.url !== address.url) built = { url: address.url, handle: build(address) }
      return built.handle
    },
    async check (input) {
      return await serial(async () => {
        checking = true
        let ended: Outcome
        try {
          ended = await checkOnce(input)
        } finally {
          checking = false
        }
        return await reply(ended.ok, ended.words)
      })
    },
    async choose (which) {
      return await serial(async () => {
        if (which === 'own' && kept() === undefined) return await reply(false, KEEP_WORDS.nothing)
        try {
          await store.write({ ...store.read(), chosen: which })
        } catch {
          return await reply(false, KEEP_WORDS.setting)
        }
        return await reply(true, which === 'own' ? 'Your node publishes.' : 'Orivon\'s own node publishes.')
      })
    },
    async forget () {
      return await serial(async () => {
        try {
          await vault.remove(TOKEN_ID)
          await store.write(NO_NODE)
        } catch {
          return await reply(false, KEEP_WORDS.setting)
        }
        askedThisRun = false
        deps.placed(undefined)
        return await reply(true, STATE_WORDS.empty)
      })
    }
  }
}
