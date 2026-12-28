// The node the person named, kept by the Swarm node's page: which node publishes and the address they gave (in the page's own storage), the token (sealed by the page's `secrets`, in the page's own
// vault), and the requests to it, sent over the connection `orivonIntegration.net` lends the page. An address is kept only after the node answered as a Bee node, the token only in the vault, and which
// node publishes is the person's alone: naming a node does not choose it. Whether the address may be dialled at all is the browser's check at the dial (the use pattern for `localhost:1633`, the question
// at use for any other address). Plain TypeScript for a Chromium page: it runs under plain vitest with a fake send and vault.
import { MAX_UPLOAD_SECONDS } from '../node-protocol/upload-clock.js'
import { OWN_NODE_TOKEN_ID } from './declaration.js'
import { reachesAddress } from './tcp-fetch.js'
import { createNodeApi, isTokenUnread, TOKEN_UNREAD } from '../publisher/node-api.js'
import { parseNodeAddress } from '../publisher/own-node/address.js'
import type { NodeAddress } from '../publisher/own-node/address.js'
import { checkBeeNode } from '../publisher/own-node/bee-check.js'
import { createNodeFetch } from '../publisher/own-node/node-fetch.js'
import type { NodeFetch } from '../publisher/own-node/node-fetch.js'
import { tokenOf } from '../publisher/own-node/token.js'
import type { OwnNodeReply, OwnNodeView } from '../publisher/own-node/view.js'
import { OWN_NODE_PAGE_WORDS } from '../publisher/own-node-page-words.js'
import { CHECK_WORDS, KEEP_WORDS, NODE_WORDS, NO_HTTPS_WORDS, STATE_WORDS, TOKEN_FORM_WORDS } from '../publisher/own-node/words.js'
import type { CheckOutcome } from '../publisher/own-node/words.js'
import type { ReadBack } from '../publisher/own-node/read-back.js'
import type { NodeKind, OwnNodeHandle } from '../publisher/ports.js'
import type { PageVault } from '../publisher/page-vault.js'

/** The id of the node's token in the page's vault: the id the credential file of an earlier version kept it under, so a carried token keeps its name. */
export const TOKEN_ID = OWN_NODE_TOKEN_ID

const REQUEST_MS = 120_000
const UPLOAD_MS = (MAX_UPLOAD_SECONDS + 60) * 1000
const CHECK_MS = 15_000
const READY_MS = 10_000
/** The statuses a Bee node answers `/readiness` with while it is not ready yet. */
const NOT_READY = new Set([400, 425, 429, 502, 503, 504])
const FILE_VERSION = 1

type Kept = NodeAddress & { ok: true }

/** What a request ends with when the token of the node could not be read: fixed text that names neither the node nor the token. */
export class TokenUnread extends Error {
  override readonly name = TOKEN_UNREAD
  constructor () {
    super('the token of the node could not be read just now')
  }
}

/** What outlives a run: which node publishes and the address given. */
export interface OwnNodeSetting { readonly chosen: NodeKind, readonly url: string | undefined }
export const NO_NODE: OwnNodeSetting = { chosen: 'builtin', url: undefined }

export interface OwnNodeKeeperDeps {
  /** Where the setting is kept as text, between starts. */
  readonly storage: { readonly get: () => string | null, readonly set: (text: string) => void, readonly remove: () => void }
  readonly vault: Pick<PageVault, 'put' | 'read' | 'remove' | 'has' | 'persistent' | 'ready'>
  /** One request over the page's own connection; the broker judges the dial. */
  readonly send: NodeFetch
  readonly readBack?: (outcome: ReadBack) => void
  /** Told how each check of an address ended, for the report. */
  readonly checked?: (outcome: CheckOutcome) => void
}

export interface OwnNodeKeeper {
  view: () => Promise<OwnNodeView>
  /** Asks the node at the address typed and, when it answers as a Bee node, keeps it. An empty token keeps the token of the same node, and none for another. */
  check: (input: { readonly url?: unknown, readonly token?: unknown }) => Promise<OwnNodeReply>
  choose: (which: NodeKind) => Promise<OwnNodeReply>
  forget: () => Promise<OwnNodeReply>
  chosen: () => NodeKind
  /** The node as an upload asks it, or undefined while none is named. */
  handle: () => OwnNodeHandle | undefined
  /**
   * Takes the setting and the token an earlier version kept in the profile, which the browser lends once. What the page holds already is the person's later word, so it is never written over
   * (`already`); a text that is no setting, or a token that cannot be kept for good, is `failed` and nothing is changed, so the earlier copies stay.
   */
  carry: (setting: string, token: string | undefined) => Promise<'carried' | 'already' | 'failed'>
  /** Takes back what a `carried` answer wrote, when a later step of the same move failed. */
  uncarry: () => Promise<void>
}

export function settingOf (text: string | null): OwnNodeSetting {
  if (text === null) return NO_NODE
  try {
    const parsed = JSON.parse(text) as { version?: unknown, chosen?: unknown, url?: unknown } | null
    if (typeof parsed !== 'object' || parsed === null || parsed.version !== FILE_VERSION) return NO_NODE
    return { chosen: parsed.chosen === 'own' ? 'own' : 'builtin', url: typeof parsed.url === 'string' ? parsed.url : undefined }
  } catch {
    return NO_NODE
  }
}

/** Whether `text` is a setting this version wrote: an object with the file's version. */
function isSetting (text: string): boolean {
  try {
    const parsed = JSON.parse(text) as { version?: unknown } | null
    return typeof parsed === 'object' && parsed !== null && parsed.version === FILE_VERSION
  } catch {
    return false
  }
}

/** Why the node cannot take a request now, in the short words a site may be told, or undefined when it can. A token that could not be read is told as that: the node was not asked. */
async function readiness (fetch: NodeFetch, url: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${url}/readiness`, { signal: AbortSignal.timeout(READY_MS) })
    await response.body?.cancel().catch(() => {})
    if (response.status === 200) return undefined
    if (response.status === 401 || response.status === 403) return OWN_NODE_PAGE_WORDS.token
    return NOT_READY.has(response.status) ? OWN_NODE_PAGE_WORDS.notReady : OWN_NODE_PAGE_WORDS.unreachable
  } catch (error) {
    if (isTokenUnread(error)) return NODE_WORDS.tokenRead
    return reachesAddress(url) ? OWN_NODE_PAGE_WORDS.unreachable : NODE_WORDS.https
  }
}

export function createOwnNodeKeeper (deps: OwnNodeKeeperDeps): OwnNodeKeeper {
  const { vault } = deps
  let setting = settingOf(deps.storage.get())
  let checking = false
  let askedThisRun = false
  let built: { readonly url: string, readonly handle: OwnNodeHandle } | undefined
  let queue: Promise<unknown> = Promise.resolve()

  const kept = (): Kept | undefined => {
    if (setting.url === undefined) return undefined
    const parsed = parseNodeAddress(setting.url)
    return parsed.ok ? parsed : undefined
  }
  /**
   * The token of the node, for a request. A read the browser or the store did not answer is never "no token": it ends the request before it is made (`TokenUnread`), so the node is not asked
   * without a token Orivon holds. A token that is kept and cannot be opened reads as none, which the node answers as it answers any request without one.
   */
  const token = async (): Promise<string | undefined> => {
    const held = await vault.read(TOKEN_ID)
    if (held.state === 'refused') throw new TokenUnread()
    return held.state === 'ok' ? held.secret : undefined
  }
  const write = (next: OwnNodeSetting): boolean => {
    try {
      deps.storage.set(JSON.stringify({ version: FILE_VERSION, chosen: next.chosen, ...(next.url === undefined ? {} : { url: next.url }) }))
    } catch {
      return false
    }
    setting = next
    return true
  }
  /**
   * One change at a time: a check, a choice and a forgetting do not interleave. Each starts once the vault has read which secrets the store holds: before that a change of address would not find the
   * token of the node before, and would leave it in the store for the address of another. A vault that could not be read lists none, so it opens none.
   */
  const serial = async <T>(work: () => Promise<T>): Promise<T> => {
    const run = async (): Promise<T> => {
      await vault.ready().catch(() => {})
      return await work()
    }
    const next = queue.then(run, run)
    queue = next.catch(() => undefined)
    return await next
  }
  const fetchFor = (address: Kept, deadlineMs: number, tokenOf: () => Promise<string | undefined> = token): NodeFetch => createNodeFetch({ origin: address.url, send: deps.send, token: tokenOf, deadlineMs })

  function build (address: Kept): OwnNodeHandle {
    // The token belongs to the address it was typed for: a request of an upload that began on this node reads it only while this node is the one kept, so a check of another node, with its own token, while
    // the upload runs never sends that token here. The address is looked at again once the vault has answered, since a change of address may have kept another token in the meantime.
    const own = async (): Promise<string | undefined> => {
      if (kept()?.url !== address.url) return undefined
      const held = await token()
      return kept()?.url === address.url ? held : undefined
    }
    const ordinary = fetchFor(address, REQUEST_MS, own)
    return {
      node: createNodeApi({ endpoint: () => address.url, fetch: ordinary, uploadFetch: fetchFor(address, UPLOAD_MS, own), ...(deps.readBack === undefined ? {} : { readBack: { counted: deps.readBack } }) }),
      ready: async () => await readiness(ordinary, address.url),
      shown: address.display
    }
  }

  async function view (): Promise<OwnNodeView> {
    const address = kept()
    const tokenKept = vault.has(TOKEN_ID)
    const words = checking ? STATE_WORDS.checking : address === undefined ? STATE_WORDS.empty : askedThisRun ? STATE_WORDS.kept : STATE_WORDS.keptUnchecked
    return { chosen: setting.chosen, named: address !== undefined, url: address?.url, shown: address?.display, road: address?.road, tokenKept, tokenLasts: tokenKept && await vault.persistent(), checking, words }
  }
  const reply = async (ok: boolean, words: string): Promise<OwnNodeReply> => ({ ok, words, view: await view() })

  /**
   * Keeps `address` and the token typed for it, or says why not and leaves the node and token held before. No address is written while the vault changes, so no token ever goes to an address it was
   * not typed for.
   */
  async function keep (address: Kept, typed: string | undefined, same: boolean): Promise<string | undefined> {
    if (same) return typed !== undefined && !(await vault.put(TOKEN_ID, typed)) ? KEEP_WORDS.token : undefined
    const before = setting
    const earlier = await vault.read(TOKEN_ID)
    if (!write({ chosen: before.chosen, url: undefined })) return KEEP_WORDS.setting
    if (!(await replaceToken(typed))) {
      write(before)
      return KEEP_WORDS.token
    }
    if (write({ chosen: before.chosen, url: address.url })) return undefined
    if (await replaceToken(earlier.state === 'ok' ? earlier.secret : undefined)) write(before)
    return KEEP_WORDS.setting
  }

  /** Puts `secret` where the token is kept, or removes the token for none. A put that fails leaves the token that was there. */
  async function replaceToken (secret: string | undefined): Promise<boolean> {
    try {
      if (secret === undefined) {
        await vault.remove(TOKEN_ID)
        return true
      }
      if (!(await vault.put(TOKEN_ID, secret))) return false
      // A secret kept for this run only leaves the sealed one in the store, where a later start would read it as this address's.
      if (await vault.persistent()) return true
      await vault.remove(TOKEN_ID)
      return await vault.put(TOKEN_ID, secret)
    } catch {
      return false
    }
  }

  async function checkOnce (input: { readonly url?: unknown, readonly token?: unknown }): Promise<{ readonly ok: boolean, readonly words: string }> {
    const address = parseNodeAddress(input.url)
    if (!address.ok) {
      deps.checked?.('address')
      return { ok: false, words: address.words }
    }
    const given = typeof input.token === 'string' && input.token.trim() !== ''
    const typed = given ? tokenOf(input.token) : undefined
    if (given && typed === undefined) {
      deps.checked?.('token')
      return { ok: false, words: TOKEN_FORM_WORDS }
    }
    const same = kept()?.url === address.url
    const held = typed === undefined && same ? await vault.read(TOKEN_ID) : undefined
    // A token that was not read is not a token that was not kept: the node is not asked, and the person is told to try again.
    if (held?.state === 'refused') return { ok: false, words: NODE_WORDS.tokenRead }
    const used = typed ?? (held?.state === 'ok' ? held.secret : undefined)
    const result = await checkBeeNode(fetchFor(address, CHECK_MS, async () => used), address.url)
    deps.checked?.(result.ok ? 'ok' : result.outcome)
    if (!result.ok) return { ok: false, words: result.outcome === 'unreachable' && !reachesAddress(address.url) ? NO_HTTPS_WORDS : CHECK_WORDS[result.outcome] }
    const failure = await keep(address, typed, same)
    if (failure !== undefined) return { ok: false, words: failure }
    askedThisRun = true
    return { ok: true, words: STATE_WORDS.kept }
  }

  return {
    view,
    chosen: () => setting.chosen,
    handle () {
      const address = kept()
      if (address === undefined) return undefined
      if (built?.url !== address.url) built = { url: address.url, handle: build(address) }
      return built.handle
    },
    async check (input) {
      return await serial(async () => {
        checking = true
        let ended: { readonly ok: boolean, readonly words: string }
        try {
          ended = await checkOnce(input)
        } finally {
          checking = false
        }
        // The view that goes with the answer is read once the check has ended, so it never says the node is still being asked.
        return await reply(ended.ok, ended.words)
      })
    },
    async choose (which) {
      return await serial(async () => {
        if (which === 'own' && kept() === undefined) return await reply(false, KEEP_WORDS.nothing)
        if (!write({ ...setting, chosen: which })) return await reply(false, KEEP_WORDS.setting)
        return await reply(true, which === 'own' ? 'Your node publishes.' : 'Orivon\'s own node publishes.')
      })
    },
    async carry (text, carried) {
      return await serial(async () => {
        if (deps.storage.get() !== null || vault.has(TOKEN_ID)) return 'already'
        if (!isSetting(text)) return 'failed'
        // A token that would not outlive this run is not carried: the earlier copy is the only one that does.
        if (carried !== undefined && !(await vault.persistent())) return 'failed'
        if (carried !== undefined && !(await vault.put(TOKEN_ID, carried))) return 'failed'
        if (!write(settingOf(text))) {
          await vault.remove(TOKEN_ID).catch(() => undefined)
          return 'failed'
        }
        built = undefined
        return 'carried'
      })
    },
    async uncarry () {
      await serial(async () => {
        await vault.remove(TOKEN_ID).catch(() => undefined)
        try {
          deps.storage.remove()
        } catch {
          // the setting stays; the move is offered again and finds it already held
        }
        setting = NO_NODE
        built = undefined
      })
    },
    async forget () {
      return await serial(async () => {
        try {
          await vault.remove(TOKEN_ID)
        } catch {
          return await reply(false, KEEP_WORDS.setting)
        }
        if (!write(NO_NODE)) return await reply(false, KEEP_WORDS.setting)
        askedThisRun = false
        built = undefined
        return await reply(true, STATE_WORDS.empty)
      })
    }
  }
}
