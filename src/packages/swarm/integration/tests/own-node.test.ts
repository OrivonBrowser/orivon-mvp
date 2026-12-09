import { describe, expect, it } from 'vitest'
import { NO_NODE, TOKEN_ID, createOwnNodeKeeper, settingOf } from '../own-node.js'
import type { OwnNodeKeeperDeps } from '../own-node.js'
import { KEEP_WORDS, STATE_WORDS } from '../../publisher/own-node/words.js'

const ADDRESS = 'http://127.0.0.1:41633'
const TOKEN = 'tok-9f2c7a1e0001'

interface Seen { readonly url: string, readonly authorization: string | null, readonly body: string }

function world (options: { token?: string, health?: unknown } = {}): { deps: OwnNodeKeeperDeps, seen: Seen[], saved: string[], secrets: Map<string, string> } {
  const seen: Seen[] = []
  const saved: string[] = []
  const secrets = new Map<string, string>()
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
      get: async (id) => secrets.get(id),
      remove: async (id) => { secrets.delete(id) },
      has: (id) => secrets.has(id),
      persistent: async () => true
    },
    send
  }
  return { deps, seen, saved, secrets }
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
})
