import { createTcpFetch } from '../tcp-fetch.js'
import { NO_HTTPS_WORDS } from '../../publisher/own-node/words.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NO_NODE, TOKEN_ID, createOwnNodeKeeper, settingOf } from '../own-node.js'
import type { OwnNodeKeeperDeps } from '../own-node.js'
import { KEEP_WORDS, NODE_WORDS, STATE_WORDS } from '../../publisher/own-node/words.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { feedFailedWords, uploadFailedWords } from '../../publisher/words.js'
import type { VaultRead } from '../../publisher/page-vault.js'
import type { SecretsApi } from '../../node/secret.js'
import { createMemoryStore } from '../page-store.js'

const ADDRESS = 'http://127.0.0.1:41633'
const TOKEN = 'tok-9f2c7a1e0001'

interface Seen { readonly url: string, readonly authorization: string | null, readonly body: string }

function world (options: { token?: string, health?: unknown } = {}): { deps: OwnNodeKeeperDeps, seen: Seen[], saved: string[], secrets: Map<string, string>, refusing: { now: boolean } } {
  const seen: Seen[] = []
  const saved: string[] = []
  const secrets = new Map<string, string>()
  /** While `now` is set the vault answers every read as one the browser refused. */
  const refusing = { now: false }
  const send = async (url: string, init?: RequestInit): Promise<Response> => {
    const authorization = new Headers(init?.headers).get('authorization')
    seen.push({ url, authorization, body: typeof init?.body === 'string' ? init.body : '' })
    if (options.token !== undefined && authorization !== `Bearer ${options.token}`) return new Response('no', { status: 401 })
    if (url.endsWith('/health')) return new Response(JSON.stringify(options.health ?? { status: 'ok', version: '2.4.0-abc', apiVersion: '7.2.0' }), { status: 200 })
    if (url.endsWith('/stamps')) return new Response(JSON.stringify({ stamps: [] }), { status: 200 })
    return new Response('{}', { status: 200 })
  }
  const deps: OwnNodeKeeperDeps = {
    storage: { get: () => saved.at(-1) ?? null, set: (text) => { saved.push(text) }, remove: () => { saved.length = 0 } },
    vault: {
      put: async (id, secret) => { secrets.set(id, secret); return true },
      read: async (id) => refusing.now ? { state: 'refused' } : secrets.has(id) ? { state: 'ok', secret: secrets.get(id) ?? '' } : { state: 'none' },
      remove: async (id) => { secrets.delete(id) },
      has: (id) => secrets.has(id),
      persistent: async () => true,
      ready: async () => {}
    },
    send
  }
  return { deps, seen, saved, secrets, refusing }
}

describe('the node the person named, kept by the page', () => {
  it('keeps an address only after the node answered as a Bee node, and says so', async () => {
    const { deps, saved } = world()
    const keeper = createOwnNodeKeeper(deps)
    expect((await keeper.view()).named).toBe(false)
    const reply = await keeper.check({ url: ADDRESS })
    expect(reply).toMatchObject({ ok: true, words: STATE_WORDS.kept, view: { named: true, url: ADDRESS, chosen: 'builtin', road: 'local' } })
    // The view the answer carries is the one after the check: not still "asking".
    expect(reply.view).toMatchObject({ checking: false, words: STATE_WORDS.kept })
    expect(settingOf(saved.at(-1) ?? null)).toEqual({ chosen: 'builtin', url: ADDRESS })
  })

  it('keeps nothing when something else answers, and nothing when the address is refused as written', async () => {
    const { deps, seen, saved } = world({ health: '<html></html>' })
    const keeper = createOwnNodeKeeper(deps)
    const refused = await keeper.check({ url: ADDRESS })
    expect(refused.ok).toBe(false)
    expect(refused.view).toMatchObject({ checking: false, words: STATE_WORDS.empty })
    expect((await keeper.check({ url: 'http://bee.example.com' })).ok).toBe(false)
    expect((await keeper.check({ url: `${ADDRESS}/key-9f2c7a1e` })).ok).toBe(false)
    expect(saved).toEqual([])
    expect(seen.every((each) => each.url.startsWith(ADDRESS))).toBe(true)
  })

  it('sends the token as the one header of a request to the node, seals it in the vault, and puts it in no body, address or answer', async () => {
    const { deps, seen, secrets, saved } = world({ token: TOKEN })
    const keeper = createOwnNodeKeeper(deps)
    expect((await keeper.check({ url: ADDRESS })).ok).toBe(false)
    expect(secrets.size).toBe(0)
    const kept = await keeper.check({ url: ADDRESS, token: TOKEN })
    expect(kept.ok).toBe(true)
    expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
    expect(kept.view.tokenKept).toBe(true)
    expect(JSON.stringify(kept)).not.toContain(TOKEN)
    expect(saved.join('')).not.toContain(TOKEN)
    for (const each of seen) expect(`${each.url} ${each.body}`).not.toContain(TOKEN)
    expect(seen.filter((each) => each.authorization === `Bearer ${TOKEN}`).map((each) => new URL(each.url).pathname)).toEqual(['/health', '/stamps'])
    // The token kept reaches the node again with the box left empty.
    const before = seen.length
    expect((await keeper.check({ url: ADDRESS })).ok).toBe(true)
    expect(seen.slice(before).every((each) => each.authorization === `Bearer ${TOKEN}`)).toBe(true)
  })

  it('drops the token of a node before the address of another is kept, so it never reaches the new one', async () => {
    const { deps, secrets } = world()
    const keeper = createOwnNodeKeeper(deps)
    await keeper.check({ url: ADDRESS, token: TOKEN })
    expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
    await keeper.check({ url: 'http://127.0.0.1:41634' })
    expect(secrets.has(TOKEN_ID)).toBe(false)
  })

  it('leaves the node and the token it held when the token of another cannot be stored, or the setting cannot be saved', async () => {
    const { deps, secrets, saved } = world()
    const fail = { put: false, write: 0, writes: 0 }
    const keeper = createOwnNodeKeeper({
      ...deps,
      storage: { ...deps.storage, set: (text) => { fail.writes += 1; if (fail.writes === fail.write) throw new Error('full'); deps.storage.set(text) } },
      vault: { ...deps.vault, put: async (id, secret) => fail.put ? false : await deps.vault.put(id, secret) }
    })
    await keeper.check({ url: ADDRESS, token: TOKEN })
    const held = async (): Promise<void> => {
      expect(settingOf(saved.at(-1) ?? null).url).toBe(ADDRESS)
      expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
    }
    fail.put = true
    expect(await keeper.check({ url: 'http://127.0.0.1:41634', token: 'tok-other' })).toMatchObject({ ok: false, words: KEEP_WORDS.token })
    await held()
    fail.put = false
    // The first write of a change of address, then the one that names the new address.
    for (const [token, nth] of [['tok-other', 1], ['tok-other', 2], [undefined, 1], [undefined, 2]] as const) {
      fail.writes = 0
      fail.write = nth
      expect(await keeper.check({ url: 'http://127.0.0.1:41634', token })).toMatchObject({ ok: false, words: KEEP_WORDS.setting })
      await held()
    }
  })

  it('leaves no sealed token of the node before behind a new one kept for this run only', async () => {
    const store = createMemoryStore()
    const sealing: SecretsApi = { available: async () => true, encrypt: async (plain) => plain.slice(), decrypt: async (sealed) => sealed.slice() }
    const { deps } = world()
    await createOwnNodeKeeper({ ...deps, vault: createPageVault({ store, secrets: sealing }) }).check({ url: ADDRESS, token: TOKEN })
    expect(await store.keys()).toHaveLength(1)
    const keyless = createOwnNodeKeeper({ ...deps, vault: createPageVault({ store, secrets: { ...sealing, available: async () => false } }) })
    expect((await keyless.check({ url: 'http://127.0.0.1:41634', token: 'tok-other' })).ok).toBe(true)
    expect(await store.keys()).toEqual([])
    expect((await keyless.view()).tokenKept).toBe(true)
  })

  it('never reads a token it could not read as no token: a check is not made, no request is sent, and the token stays kept', async () => {
    const { deps, seen, secrets, refusing } = world({ token: TOKEN })
    const ended: string[] = []
    const keeper = createOwnNodeKeeper({ ...deps, checked: (outcome) => { ended.push(outcome) } })
    expect((await keeper.check({ url: ADDRESS, token: TOKEN })).ok).toBe(true)
    await keeper.choose('own')
    const upload = keeper.handle()
    seen.length = 0
    ended.length = 0
    refusing.now = true
    const refused = await keeper.check({ url: ADDRESS })
    expect(refused).toMatchObject({ ok: false, words: NODE_WORDS.tokenRead, view: { tokenKept: true, named: true } })
    expect(NODE_WORDS.tokenRead.length).toBeLessThanOrEqual(80)
    expect(refused.words).not.toContain(TOKEN)
    // The node was not asked without its token, and the check is not counted as one the node refused.
    expect(seen).toEqual([])
    expect(ended).toEqual([])
    // A request of an upload is not made either: the node would answer a request with no token as one that lacks it. Each is told the token could not be read, never that the node did not answer.
    const signal = new AbortController().signal
    expect(await upload?.node.stamps(signal)).toEqual({ ok: false, because: 'token-unread' })
    expect(await upload?.ready()).toBe(NODE_WORDS.tokenRead)
    expect(await upload?.node.upload({ tar: Uint8Array.of(1), batchId: 'ab'.repeat(32), index: true, error: false, signal })).toEqual({ ok: false, because: 'token-unread' })
    expect(await upload?.node.feedManifest('aa'.repeat(20), 'cd'.repeat(32), 'ab'.repeat(32), signal)).toEqual({ ok: false, because: 'token-unread' })
    expect(uploadFailedWords('token-unread', 'own')).toBe(NODE_WORDS.tokenRead)
    expect(feedFailedWords('token-unread', 'own')).toBe(NODE_WORDS.tokenRead)
    expect(seen).toEqual([])
    refusing.now = false
    expect((await keeper.check({ url: ADDRESS })).ok).toBe(true)
    expect(seen.map((each) => each.authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`])
    expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
  })

  it('reads a token that is kept and cannot be opened as none: the node answers as it answers any request without one', async () => {
    const { deps, seen } = world({ token: TOKEN })
    const ended: string[] = []
    expect((await createOwnNodeKeeper(deps).check({ url: ADDRESS, token: TOKEN })).ok).toBe(true)
    seen.length = 0
    const unopened = createOwnNodeKeeper({ ...deps, vault: { ...deps.vault, read: async () => ({ state: 'unreadable' }) }, checked: (outcome) => { ended.push(outcome) } })
    expect((await unopened.check({ url: ADDRESS })).ok).toBe(false)
    expect(ended).toEqual(['token'])
    expect(seen.every((each) => each.authorization === null)).toBe(true)
  })

  it('chooses a node of the person\'s own only once one is named, and forgets address and token together', async () => {
    const { deps, secrets } = world()
    const keeper = createOwnNodeKeeper(deps)
    expect(await keeper.choose('own')).toMatchObject({ ok: false, words: KEEP_WORDS.nothing })
    await keeper.check({ url: ADDRESS, token: TOKEN })
    expect((await keeper.view()).chosen).toBe('builtin')
    expect(await keeper.choose('own')).toMatchObject({ ok: true, view: { chosen: 'own' } })
    expect(keeper.handle()?.shown).toBe(ADDRESS)
    const gone = await keeper.forget()
    expect(gone).toMatchObject({ ok: true, view: { chosen: 'builtin', named: false, tokenKept: false } })
    expect(secrets.size).toBe(0)
    expect(keeper.handle()).toBeUndefined()
  })

  it('reads the setting it kept after a restart, and an unreadable one as none', () => {
    expect(settingOf(JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS }))).toEqual({ chosen: 'own', url: ADDRESS })
    expect(settingOf('not json')).toEqual(NO_NODE)
    expect(settingOf(JSON.stringify({ version: 2, chosen: 'own' }))).toEqual(NO_NODE)
    expect(settingOf(null)).toEqual(NO_NODE)
  })

  it('asks no other address than the node\'s, whatever a request names', async () => {
    const { deps, seen } = world()
    const keeper = createOwnNodeKeeper(deps)
    await keeper.check({ url: ADDRESS })
    await keeper.choose('own')
    const handle = keeper.handle()
    expect(handle).toBeDefined()
    seen.length = 0
    expect(await handle?.ready()).toBeUndefined()
    expect(seen.map((each) => each.url)).toEqual([`${ADDRESS}/readiness`])
  })

  it('tells how each check ended, by the word the report counts: an address refused as written, a token that is no token, a node that is not one, and one that is', async () => {
    const ended: string[] = []
    const { deps } = world({ health: '<html></html>' })
    const keeper = createOwnNodeKeeper({ ...deps, checked: (outcome) => { ended.push(outcome) } })
    await keeper.check({ url: 'http://bee.example.com' })
    await keeper.check({ url: ADDRESS, token: 'has spaces' })
    await keeper.check({ url: ADDRESS })
    const good = world()
    await createOwnNodeKeeper({ ...good.deps, checked: (outcome) => { ended.push(outcome) } }).check({ url: ADDRESS })
    expect(ended).toEqual(['address', 'token', 'not-a-node', 'ok'])
  })

  it('says a node at an https address cannot be reached yet, never that nothing answered there', async () => {
    const { deps, saved } = world()
    const send = createTcpFetch(async () => { throw new Error('no connection is made for an https address') })
    const keeper = createOwnNodeKeeper({ ...deps, send })
    const answer = await keeper.check({ url: 'https://bee.example.org' })
    expect(answer).toMatchObject({ ok: false, words: NO_HTTPS_WORDS })
    expect(saved).toEqual([])
    await keeper.carry(JSON.stringify({ version: 1, chosen: 'own', url: 'https://bee.example.org' }), undefined)
    expect(await keeper.handle()?.ready()).toBe(NODE_WORDS.https)
  })

  it('carries a setting and a token an earlier version kept, once, and never over what the page holds', async () => {
    const { deps, saved, secrets } = world()
    const keeper = createOwnNodeKeeper(deps)
    const earlier = JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS })
    expect(await keeper.carry(earlier, TOKEN)).toBe('carried')
    expect(await keeper.view()).toMatchObject({ named: true, url: ADDRESS, chosen: 'own', tokenKept: true })
    expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
    expect(await keeper.carry(JSON.stringify({ version: 1, chosen: 'builtin', url: 'https://bee.example.org' }), 'another-token')).toBe('already')
    expect(secrets.get(TOKEN_ID)).toBe(TOKEN)
    expect(settingOf(saved.at(-1) ?? null)).toEqual({ chosen: 'own', url: ADDRESS })
  })

  it('carries nothing from a text that is no setting, nor a token it could not keep for good, and takes back what it carried when told to', async () => {
    const { deps, secrets, saved } = world()
    const keeper = createOwnNodeKeeper(deps)
    expect(await keeper.carry('not json', TOKEN)).toBe('failed')
    expect(await keeper.carry(JSON.stringify({ version: 2, url: ADDRESS }), undefined)).toBe('failed')
    const volatile = world()
    expect(await createOwnNodeKeeper({ ...volatile.deps, vault: { ...volatile.deps.vault, persistent: async () => false } }).carry(JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS }), TOKEN)).toBe('failed')
    expect(volatile.saved).toEqual([])
    expect(secrets.size).toBe(0)
    expect(saved).toEqual([])
    expect(await keeper.carry(JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS }), TOKEN)).toBe('carried')
    await keeper.uncarry()
    expect(await keeper.view()).toMatchObject({ named: false, tokenKept: false, chosen: 'builtin' })
    expect(secrets.size).toBe(0)
  })

  describe('a token goes only to the address it was typed for', () => {
    const OTHER = 'http://127.0.0.1:41634'
    const OTHER_TOKEN = 'tok-9f2c7a1e0002'

    it('does not send the token typed for another node to a node an upload began on: an upload to A, a check of B with a token, and no request to A carries B\'s', async () => {
      const { deps, seen } = world()
      const keeper = createOwnNodeKeeper(deps)
      await keeper.check({ url: ADDRESS, token: TOKEN })
      await keeper.choose('own')
      const upload = keeper.handle()
      expect(upload).toBeDefined()
      // While A is the node kept, a request of the upload carries A's token.
      seen.length = 0
      await upload?.node.stamps(new AbortController().signal)
      expect(seen.map((each) => each.authorization)).toEqual([`Bearer ${TOKEN}`])
      // The person checks B, with its own token, while the upload runs.
      expect((await keeper.check({ url: OTHER, token: OTHER_TOKEN })).ok).toBe(true)
      seen.length = 0
      expect(await upload?.ready()).toBeUndefined()
      await upload?.node.stamps(new AbortController().signal)
      const toA = seen.filter((each) => each.url.startsWith(ADDRESS))
      expect(toA.length).toBeGreaterThan(0)
      expect(toA.map((each) => each.authorization)).toEqual(toA.map(() => null))
      expect(seen.filter((each) => each.authorization === `Bearer ${OTHER_TOKEN}`)).toEqual([])
    })

    it('does not send the token a change of address keeps in the middle of a request that began before it', async () => {
      const { deps, seen, secrets } = world()
      const gate: { open?: () => void } = {}
      let armed = false
      const gated = { ...deps, vault: { ...deps.vault, read: async (id: string): Promise<VaultRead> => { if (armed) await new Promise<void>((resolve) => { gate.open = resolve }); const held = secrets.get(id); return held === undefined ? { state: 'none' } : { state: 'ok', secret: held } } } }
      const keeper = createOwnNodeKeeper(gated)
      await keeper.check({ url: ADDRESS, token: TOKEN })
      await keeper.choose('own')
      const upload = keeper.handle()
      seen.length = 0
      armed = true
      const asking = upload?.node.stamps(new AbortController().signal)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(gate.open).toBeDefined()
      armed = false
      // B is kept, with its token, while A's request waits on the vault; the vault then answers with what it holds now.
      expect((await keeper.check({ url: OTHER, token: OTHER_TOKEN })).ok).toBe(true)
      expect(secrets.get(TOKEN_ID)).toBe(OTHER_TOKEN)
      gate.open?.()
      await asking
      expect(seen.filter((each) => each.url.startsWith(ADDRESS)).map((each) => each.authorization)).toEqual([null])
      expect(seen.filter((each) => each.authorization === `Bearer ${OTHER_TOKEN}` && each.url.startsWith(ADDRESS))).toEqual([])
    })

    it('finds the token of the node before and drops it when a change of address is made in the first instant of the page, before the vault has read its store', async () => {
      const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
      const sealing: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }
      const store = createMemoryStore()
      // A run before this one kept the token of A, sealed in the page's store, and the address of A.
      const before = createPageVault({ store, secrets: sealing })
      await before.ready()
      expect(await before.put(TOKEN_ID, TOKEN)).toBe(true)
      const { deps, seen } = world()
      const vault = createPageVault({ store, secrets: sealing })
      const keeper = createOwnNodeKeeper({ ...deps, storage: { get: () => JSON.stringify({ version: 1, chosen: 'own', url: ADDRESS }), set: () => {}, remove: () => {} }, vault })
      // No `ready()` before the check: the keeper waits for the vault itself.
      expect((await keeper.check({ url: OTHER })).ok).toBe(true)
      await vault.ready()
      expect(vault.has(TOKEN_ID)).toBe(false)
      expect(await store.keys()).toEqual([])
      expect(seen.filter((each) => each.authorization !== null)).toEqual([])
    })
  })

  describe('what the page writes to its log', () => {
    const logged: string[] = []
    afterEach(() => { vi.restoreAllMocks() })

    it('holds nothing of the token: not a check, not an upload through the node, and not a failure of either, whatever words the transport failed with', async () => {
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          logged.push(args.map((arg) => arg instanceof Error ? `${arg.name}: ${arg.message}\n${arg.stack ?? ''}` : typeof arg === 'string' ? arg : JSON.stringify(arg)).join(' '))
        })
      }
      const POSTED = '5c'.repeat(32)
      let failing = false
      const { deps } = world({ token: TOKEN })
      const send = async (url: string, init?: RequestInit): Promise<Response> => {
        const authorization = new Headers(init?.headers).get('authorization')
        // A transport that fails with the request's own header in its words, as some stacks do.
        if (failing) throw new Error(`could not connect to ${url} with ${authorization ?? 'no header'}`)
        if (authorization !== `Bearer ${TOKEN}`) return new Response('no', { status: 401 })
        if (url.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', version: '2.4.0-abc', apiVersion: '7.2.0' }), { status: 200 })
        if (url.endsWith('/bzz')) return new Response(JSON.stringify({ reference: POSTED }), { status: 201 })
        return new Response(JSON.stringify({ stamps: [] }), { status: 200 })
      }
      const keeper = createOwnNodeKeeper({ ...deps, send })
      const replies: unknown[] = []
      replies.push(await keeper.check({ url: ADDRESS }))
      replies.push(await keeper.check({ url: ADDRESS, token: TOKEN }))
      replies.push(await keeper.choose('own'))
      const handle = keeper.handle()
      replies.push(await handle?.ready())
      replies.push(await handle?.node.upload({ tar: new Uint8Array([1, 2, 3]), batchId: 'ab'.repeat(32), index: true, error: false, signal: new AbortController().signal }))
      failing = true
      replies.push(await handle?.ready())
      replies.push(await handle?.node.upload({ tar: new Uint8Array([1, 2, 3]), batchId: 'ab'.repeat(32), index: true, error: false, signal: new AbortController().signal }))
      replies.push(await handle?.node.stamps(new AbortController().signal))
      replies.push(await keeper.check({ url: ADDRESS, token: TOKEN }))
      replies.push(await keeper.view())
      expect(JSON.stringify(replies)).not.toContain(TOKEN)
      expect(replies).toContainEqual({ ok: true, reference: POSTED })
      expect(logged.join('\n')).not.toContain(TOKEN)
    })
  })
})
