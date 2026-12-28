// What the specs of `window.nostr` and `orivon.id.requestIdentity` share: a shell launched on the published BIP-39 test phrase, or on the fixture Account and the fixture Nostr Crypto
// (`fixtures`), pages on their own origin that record what they find on `window` before their first script, the ordinary code question answered the way a person who wants the site to
// use the wallet answers it, and the identity handle a page keeps.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'
import { stubNativeDialogs } from '../support/question-support.js'
import type { readQuestion } from '../support/question-support.js'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { allowOnThisSite } from './ethereum-support.js'
import { installNostrCrypto } from './nostr-crypto-support.js'
import { nostr } from './nostr-support.js'
import type { Reply, Where } from './nostr-support.js'
import { KEYS_ORIGIN, installFrom, launchAccountRig } from './third-party-account-support.js'
import { NAMED_HOST_RULES, closeSiteInfo, openSiteInfo, readUses, registerBareSite, startAppServer, underName } from './use-support.js'
import type { AppServer } from './use-support.js'

/** A key that is not the Account's, for a request that names one. */
export const OTHER_KEY = 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'

/** The page's very first script: it records what it finds on `window` the moment it runs. */
const FIRST_SCRIPT = `
const own = Object.getOwnPropertyDescriptor(window, 'nostr')
const provider = window.nostr
const functions = (holder, names) => holder === undefined || holder === null ? [] : names.filter((name) => typeof holder[name] === 'function')
window.__first = {
  present: provider !== undefined,
  writable: own?.writable,
  configurable: own?.configurable,
  methods: functions(provider, ['getPublicKey', 'signEvent', 'getRelays']),
  nip44: functions(provider?.nip44, ['encrypt', 'decrypt']),
  nip04: functions(provider?.nip04, ['encrypt', 'decrypt'])
}
`

interface LaunchedShell {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly close: () => Promise<void>
}

export interface NostrRig {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** A page on its own origin, with the provider's first-script record and a frame below it. `id` registers the origin as a site first, which `orivon.id` and `orivon.use` want. */
  readonly dapp: (id?: string) => Promise<Where>
  /** The ordinary code question answered the way a person who wants the site to use the wallet answers it. */
  readonly connect: (where: Where, path: string, ...args: readonly unknown[]) => Promise<{ reply: Promise<Reply>, said: Awaited<ReturnType<typeof readQuestion>> }>
  /** A server to be closed with the rig. */
  readonly track: (server: AppServer) => void
  readonly close: () => Promise<void>
}

/**
 * Launches the shell the specs of `window.nostr` run in, and native dialogs are recorded. The Account holds the published test phrase and the pages are served under a name; with `fixtures`
 * the built-in Account holds no account, the only Account is the fixture Account of `test/apps/integrations/test-account/`, the Crypto that answers Nostr is the fixture Crypto of
 * `test/apps/integrations/crypto-fixture/`, both installed before any site connects. `testDoor` (with `fixtures`) gives the Crypto's pages the door `TestProviders.CoinProvider` as well.
 */
export async function launchNostrRig (options: { readonly fixtures?: boolean, readonly testDoor?: boolean } = {}): Promise<NostrRig> {
  const launched = options.fixtures === true ? await launchFixtureShell(options.testDoor === true) : await launchBuiltInShell()
  const { app, chrome } = launched
  const servers: AppServer[] = []
  const dapp = async (id?: string): Promise<Where> => {
    const raw = await startAppServer({
      '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>client</title><script src="/first.js"></script><body><iframe src="/frame.html" id="below"></iframe></body>' },
      '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT },
      '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' }
    })
    servers.push(raw)
    const server = underName(raw)
    if (id !== undefined) await registerBareSite(app, server.origin, id)
    return { server, view: await visit(app, chrome, `${server.origin}/`) }
  }
  const connect: NostrRig['connect'] = async (where, path, ...args) => {
    const reply = nostr(where, path, ...args)
    return { reply, said: await allowOnThisSite(app) }
  }
  return {
    app,
    chrome,
    dapp,
    connect,
    track: (server) => { servers.push(server) },
    close: async () => {
      await launched.close()
      await Promise.all(servers.map(async (server) => { await server.close() }))
    }
  }
}

/** The shell whose Account holds the published test phrase, and whose pages are served under a name, with native dialogs recorded. */
async function launchBuiltInShell (): Promise<LaunchedShell> {
  const launched = await launchShell({ args: [NAMED_HOST_RULES], env: { ORIVON_TEST_WALLET_MNEMONIC: PHRASE } })
  await stubNativeDialogs(launched.app)
  return { app: launched.app, chrome: launched.chrome, close: async () => { await closeElectron(launched.app).catch(() => {}) } }
}

/** The shell of the fixture wallet, with native dialogs recorded and the pages served under a name: the fixture Account and the fixture Nostr Crypto installed, the Crypto made the one that answers Nostr, and no account in the built-in Account. */
async function launchFixtureShell (testDoor: boolean): Promise<LaunchedShell> {
  const run = await launchAccountRig({ nostrCrypto: testDoor ? 'door' : true, noBuildAccount: true, args: [NAMED_HOST_RULES] })
  try {
    await stubNativeDialogs(run.app)
    const installed = await installFrom(run.app, KEYS_ORIGIN, ['keys'])
    expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
    await installNostrCrypto(run.app, run.chrome)
  } catch (error) {
    await run.close().catch(() => {})
    throw error
  }
  return { app: run.app, chrome: run.chrome, close: async () => { await run.close().catch(() => {}) } }
}

/** The page's `orivon.id.requestIdentity`, and what it does afterwards, on a handle it keeps. */
export type Step = 'open' | 'other' | 'publicKey' | 'signEvent' | 'closed' | 'close'
export type Outcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string | undefined }

export async function identity (where: Where, step: Step, event?: unknown): Promise<Outcome> {
  return await pageCall(where.server, where.view, async (action: string, given: unknown): Promise<Outcome> => {
    type Handle = { kind: string, publicKey: () => Promise<Uint8Array>, signEvent: (event: object) => Promise<object>, closed: Promise<void>, close: () => Promise<void> }
    const w = window as unknown as { orivon: { id: { requestIdentity: (options: unknown) => Promise<Handle | null> } }, __identity?: Handle | null }
    const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    try {
      if (action === 'open') {
        w.__identity = await w.orivon.id.requestIdentity({ kind: 'nostr' })
        return { ok: true, value: w.__identity === null ? null : { kind: w.__identity.kind, frozen: Object.isFrozen(w.__identity), members: Object.keys(w.__identity).sort() } }
      }
      if (action === 'other') return { ok: true, value: await w.orivon.id.requestIdentity({ kind: 'other' }) }
      const handle = w.__identity
      if (handle === null || handle === undefined) return { ok: false, code: 'no-handle' }
      if (action === 'publicKey') return { ok: true, value: hex(await handle.publicKey()) }
      if (action === 'signEvent') return { ok: true, value: await handle.signEvent(given as object) }
      if (action === 'close') { await handle.close(); return { ok: true, value: null } }
      // `closed` settles one way or the other, or is still waiting after a moment.
      const settled = await Promise.race([
        handle.closed.then(() => 'resolved', (error: { code?: string }) => `rejected:${String(error.code)}`),
        new Promise<string>((resolve) => { setTimeout(() => { resolve('pending') }, 400) })
      ])
      return { ok: true, value: settled }
    } catch (error) {
      return { ok: false, code: (error as { code?: string }).code }
    }
  }, step, event ?? null)
}

export const hostOf = (where: Where): string => new URL(where.server.origin).host

/** The `NOSTR_0_1` rows of the site's Uses page, as `group on|off`. */
async function listedRows (popup: Page): Promise<string[]> {
  return (await readUses(popup)).filter((row) => row.code === 'NOSTR_0_1').map((row) => `${row.group} ${row.on ? 'on' : 'off'}`).sort()
}

/** Opens the site's Uses page, optionally turns one `NOSTR_0_1` row off, reads the rows, and closes the popover. */
export async function usesPage (app: ElectronApplication, chrome: Page, switchOff?: string): Promise<string[]> {
  const popup = await openSiteInfo(app, chrome)
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
  if (switchOff !== undefined) {
    await popup.click(`.use-row[data-code="NOSTR_0_1"][data-group="${switchOff}"] .switch`)
    await popup.waitForSelector(`.use-row[data-code="NOSTR_0_1"][data-group="${switchOff}"].off`)
  }
  const rows = await listedRows(popup)
  await closeSiteInfo(app, popup)
  return rows
}
