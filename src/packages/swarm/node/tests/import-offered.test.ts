import { describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_FAILED, OFFER_FAILED_STATUS, OFFER_FILE, OFFER_INDEX, OFFER_NOT_READY, OFFER_NOT_READY_STATUS } from '../../../../integrations/host-offer-wire.js'
import type { Imported, Offered } from '../../../../integrations/host-offer-wire.js'
import { CARRY_FAILED_WORDS, COPY_WAITS_MS, FIRST_ASK_MS, LONGEST_ASK_MS, nodeMayStart } from '../../../../integrations/offer-wait.js'
import type { CarryFailure } from '../../../../integrations/offer-wait.js'
import { OWN_NODE_FILE, OWN_NODE_TOKEN_SECRET } from '../../integration/declaration.js'
import { createMemoryStore } from '../../integration/page-store.js'
import type { PageStore } from '../../integration/page-store.js'
import { IMPORTING_MARK, KEY_SECRET_NAME, NO_SECRET_STORE, WAITING_CONDITION_WORDS, beforeNodeStarts, carryEarlierNode, importOffered } from '../import-offered.js'
import type { ImportDeps } from '../import-offered.js'
import { addressOfKey, ensureKeystore, sealKey } from '../keystore.js'
import type { SecretsApi } from '../secret.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const PASSWORD = 'ab'.repeat(24)
const KEY = Uint8Array.from(Buffer.from('11'.repeat(32), 'hex'))
const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const secrets: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }
const SEALED = Buffer.from(xor(Uint8Array.from(Buffer.from(PASSWORD, 'hex')))).toString('base64')

interface Lent {
  /** The door's answer to the list: an offer, a bare status (`OFFER_NOT_READY_STATUS` carries the door's word), or `'busy'`, a 503 that is not the door's word. */
  offered: Offered | number | 'garbage' | 'busy' | `failed:${string}` | 'failed-garbled'
  files: Record<string, Uint8Array>
  readonly words: Imported[]
  /** The status the word is answered with. */
  answers?: number
}

/** The browser's end of the offer, as the page's fetch sees it. */
function fetchOf (lent: Lent): ImportDeps['fetch'] {
  return async (input, init) => {
    const respond = (status: number, body: BodyInit | null = null): Response => new Response(body, { status })
    if (input === OFFER_INDEX) {
      if (lent.offered === OFFER_NOT_READY_STATUS) return respond(OFFER_NOT_READY_STATUS, JSON.stringify({ state: OFFER_NOT_READY }))
      if (lent.offered === 'busy') return respond(OFFER_NOT_READY_STATUS, '{"state":"overloaded"}')
      if (typeof lent.offered === 'string' && lent.offered.startsWith('failed:')) return respond(OFFER_FAILED_STATUS, JSON.stringify({ state: OFFER_FAILED, why: lent.offered.slice('failed:'.length) }))
      if (lent.offered === 'failed-garbled') return respond(OFFER_FAILED_STATUS, 'not json')
      return typeof lent.offered === 'number' ? respond(lent.offered) : lent.offered === 'garbage' ? respond(200, '{"files": 3}') : respond(200, JSON.stringify(lent.offered))
    }
    if (input.startsWith(OFFER_FILE)) {
      const bytes = lent.files[decodeURIComponent(input.slice(input.indexOf('=') + 1))]
      return bytes === undefined ? respond(404) : respond(200, bytes as BodyInit)
    }
    if (input === OFFER_DONE && init?.method === 'POST') {
      lent.words.push(JSON.parse(init.body ?? '{}') as Imported)
      return respond(lent.answers ?? 204)
    }
    return respond(404)
  }
}

interface Page { readonly store: PageStore, readonly kept: Map<string, string>, readonly deps: (lent: Lent, over?: Partial<ImportDeps>) => ImportDeps }
function page (): Page {
  const store = createMemoryStore()
  const kept = new Map<string, string>()
  return { store, kept, deps: (lent, over = {}) => ({ fetch: fetchOf(lent), store, secrets, keep: (name, value) => { kept.set(name, value) }, forget: (name) => { kept.delete(name) }, ...over }) }
}

async function keystoreFile (): Promise<Uint8Array> { return text(await sealKey(KEY, PASSWORD)) }
const keystoreOf = async (lent: Lent): Promise<Uint8Array | undefined> => lent.files['keys/swarm.key']
async function lentWithKey (): Promise<Lent> {
  const keystore = await keystoreFile()
  return {
    offered: { files: [{ path: 'keys/swarm.key', size: keystore.length }, { path: 'postage/b.bin', size: 3 }], values: { [KEY_SECRET_NAME]: SEALED } },
    files: { 'keys/swarm.key': keystore, 'postage/b.bin': text('xyz') },
    words: []
  }
}

describe('importing what the browser offers', () => {
  it('copies the files, keeps the sealed password, opens the keystore with it, and then tells the browser what it holds', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    expect(await importOffered(deps(lent))).toBe('imported')
    expect(new TextDecoder().decode(await store.get('postage/b.bin'))).toBe('xyz')
    expect(kept.get(KEY_SECRET_NAME)).toBe(SEALED)
    expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    expect(lent.words).toEqual([{ ok: true, files: (lent.offered as Offered).files }])
    // The node's own start then opens the same wallet, with the password the page kept.
    expect((await ensureKeystore(store, PASSWORD)).address).toBe(addressOfKey(KEY))
  })

  it('says nothing is lent when the door answers 404', async () => {
    const { store, deps } = page()
    const lent: Lent = { offered: 404, files: {}, words: [] }
    expect(await importOffered(deps(lent))).toBe('none')
    expect(await store.keys()).toEqual([])
    expect(lent.words).toEqual([])
  })

  it('says it must wait, and touches nothing, when the door says the browser cannot offer yet', async () => {
    const { store, kept, deps } = page()
    const lent: Lent = { offered: OFFER_NOT_READY_STATUS, files: {}, words: [] }
    expect(await importOffered(deps(lent))).toBe('waiting')
    expect(await store.keys()).toEqual([])
    expect(kept.size).toBe(0)
    expect(lent.words).toEqual([])
  })

  it('leaves the node down, writes nothing and says nothing back, when the door says the browser refused the earlier node, with the door\'s code as the reason', async () => {
    const { store, kept, deps } = page()
    const lent: Lent = { offered: 'failed:key-not-opened', files: {}, words: [] }
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect(why).toEqual(['refused-key-not-opened'])
    expect(await store.keys()).toEqual([])
    expect(kept.size).toBe(0)
    expect(lent.words).toEqual([])
  })

  it('makes a door\'s reason that is no code "refused", and reads a "failed" status without the door\'s word as no answer it can use: both leave the node down', async () => {
    const { store, deps } = page()
    const why: CarryFailure[] = []
    expect(await importOffered(deps({ offered: 'failed:/home/person/.config', files: {}, words: [] }, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    const lent: Lent = { offered: 'failed-garbled', files: {}, words: [] }
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect(why).toEqual(['refused-refused', 'offer-unreadable'])
    expect(await store.keys()).toEqual([])
  })

  it('keeps the node from starting after a refusal by the door, with the reason in the words the person reads', async () => {
    const { deps } = page()
    const conditions: string[] = []
    const carry = carryEarlierNode({ ...deps({ offered: 'failed:no-key-found', files: {}, words: [] }), sleep: async () => {}, waiting: () => {}, failed: (words) => { conditions.push(words) } })
    await expect(beforeNodeStarts(carry, (words) => new Error(words))).rejects.toThrow(`${CARRY_FAILED_WORDS}: refused-no-key-found`)
    expect(conditions).toEqual([`${CARRY_FAILED_WORDS}: refused-no-key-found`])
  })

  it('does not take a 503 that is not the door\'s word for "not ready": it keeps nothing and says it did not import', async () => {
    const { store, deps } = page()
    const lent: Lent = { offered: 'busy', files: {}, words: [] }
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect(await store.keys()).toEqual([])
    expect(lent.words).toEqual([{ ok: false }])
    expect(why).toEqual(['offer-unreadable'])
  })

  it('keeps nothing and says so when a file cannot be copied, so the browser keeps the earlier ones', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    delete lent.files['postage/b.bin']
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect(await store.keys()).toEqual([])
    expect(kept.size).toBe(0)
    expect(lent.words).toEqual([{ ok: false }])
    expect(why).toEqual(['copy-failed'])
  })

  it('keeps nothing and does not say it holds the files when the keystore does not open with the password it was sealed with', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { secrets: { ...secrets, decrypt: async (sealed) => sealed }, onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect(await store.keys()).toEqual([])
    expect(kept.size).toBe(0)
    expect(lent.words).toEqual([{ ok: false }])
    expect(why).toEqual(['key-does-not-open'])
  })

  it('keeps nothing when the page has no secrets to open the key with', async () => {
    const { store, deps } = page()
    const lent = await lentWithKey()
    expect(await importOffered(deps(lent, { secrets: undefined }))).toBe('failed')
    expect(await store.keys()).toEqual([])
  })

  it('keeps its copy when the browser answers the word with an error, and takes the offer again at the next start', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    lent.answers = 500
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('failed')
    expect([...await store.keys()].sort()).toEqual([IMPORTING_MARK, 'keys/swarm.key', 'postage/b.bin'])
    expect(kept.get(KEY_SECRET_NAME)).toBe(SEALED)
    expect(why).toEqual(['browser-not-told'])
    delete lent.answers
    await store.put('vault/feed', text('kept'))
    expect(await importOffered(deps(lent))).toBe('imported')
    expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin', 'vault/feed'])
  })

  it('runs on its copy when the next start is offered none, and never takes it for an interrupted copy after that', async () => {
    const { store, deps } = page()
    const lent = await lentWithKey()
    lent.answers = 500
    expect(await importOffered(deps(lent))).toBe('failed')
    expect(await importOffered(deps({ offered: 404, files: {}, words: [] }))).toBe('none')
    expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    delete lent.answers
    await store.put('postage/b.bin', text('newer'))
    expect(await importOffered(deps(lent))).toBe('apart')
    expect(new TextDecoder().decode(await store.get('postage/b.bin'))).toBe('newer')
  })

  it('carries into a store that holds only what the page keeps in its vault', async () => {
    const { store, deps } = page()
    await store.put('vault/own-node-token', text('kept'))
    expect(await importOffered(deps(await lentWithKey()))).toBe('imported')
    expect(await store.get('vault/own-node-token')).toEqual(text('kept'))
  })

  it('keeps nothing when what the browser offered is not a list', async () => {
    const second = page()
    expect(await importOffered(second.deps({ offered: 'garbage', files: {}, words: [] }))).toBe('failed')
    expect(await importOffered(second.deps({ offered: 500, files: {}, words: [] }))).toBe('failed')
  })

  it('never writes to a store that holds a wallet: the earlier one stays with the browser, which is told so, and the node may start', async () => {
    const { store, kept, deps } = page()
    await store.put('keys/swarm.key', text('the page\'s own wallet'))
    const lent = await lentWithKey()
    const why: CarryFailure[] = []
    expect(await importOffered(deps(lent, { onFailure: (reason) => { why.push(reason) } }))).toBe('apart')
    expect(why).toEqual([])
    expect(new TextDecoder().decode(await store.get('keys/swarm.key'))).toBe('the page\'s own wallet')
    expect(kept.size).toBe(0)
    expect(lent.words).toEqual([{ ok: false, apart: true }])
  })

  it('takes the earlier wallet into a store that holds only what runs with a key of their own left there', async () => {
    const { store, deps } = page()
    for (const path of ['swarm-node.yaml', 'peers.json']) await store.put(path, text('left by a run'))
    const lent = await lentWithKey()
    expect(await importOffered(deps(lent))).toBe('imported')
    expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    expect(lent.words).toHaveLength(1)
    expect(lent.words[0]).toMatchObject({ ok: true })
  })

  it('leaves the earlier node with the browser and lets this one start when no secret store can seal its password, and stays down for any other refusal', async () => {
    const { store, kept, deps } = page()
    const lent = (why: string): Lent => ({ offered: `failed:${why}`, files: {}, words: [] })
    const unsealed = lent(NO_SECRET_STORE)
    expect(await importOffered(deps(unsealed))).toBe('apart')
    expect(await importOffered(deps(lent('key-not-opened')))).toBe('failed')
    expect([await store.keys(), kept.size, unsealed.words]).toEqual([[], 0, []])
  })

  it('asks again for a file another program holds, and tells the browser nothing until it has it', async () => {
    const { store, deps } = page()
    const lent = await lentWithKey()
    const given = deps(lent)
    const pauses: number[] = []
    let held = 2
    const fetch: ImportDeps['fetch'] = async (input, init) => input.startsWith(OFFER_FILE) && held-- > 0 ? new Response(null, { status: 404 }) : await given.fetch(input, init)
    expect(await importOffered({ ...given, fetch, sleep: async (ms) => { pauses.push(ms); expect(lent.words).toEqual([]) } })).toBe('imported')
    expect(pauses).toEqual(COPY_WAITS_MS.slice(0, 2))
    expect(await store.get('keys/swarm.key')).toEqual(await keystoreOf(lent))
  })

  it('never takes away what is in a store it could not look at: nothing there is this attempt\'s', async () => {
    const { store, deps } = page()
    await store.put('keys/swarm.key', text('the page\'s own wallet'))
    const lent = await lentWithKey()
    const unreadable: PageStore = { ...store, keys: async () => { throw new Error('the store is not readable') } }
    expect(await importOffered({ ...deps(lent), store: unreadable })).toBe('failed')
    expect(new TextDecoder().decode(await store.get('keys/swarm.key'))).toBe('the page\'s own wallet')
  })

  it('redoes a copy a quit cut short, over what it wrote', async () => {
    const { store, deps } = page()
    await store.put(IMPORTING_MARK, new Uint8Array(0))
    await store.put('postage/b.bin', text('half'))
    const lent = await lentWithKey()
    expect(await importOffered(deps(lent))).toBe('imported')
    expect(new TextDecoder().decode(await store.get('postage/b.bin'))).toBe('xyz')
    expect(await store.get(IMPORTING_MARK)).toBeUndefined()
  })

  it('redoes the copy again when a quit cuts the clearing of an interrupted one short', async () => {
    const { store, deps } = page()
    await store.put(IMPORTING_MARK, new Uint8Array(0))
    await store.put('postage/b.bin', text('half'))
    await store.put('keys/swarm.key', text('half'))
    let deletes = 0
    const cut: PageStore = { ...store, delete: async (path) => { if (++deletes > 1) throw new Error('quit'); await store.delete(path) } }
    expect(await importOffered(deps(await lentWithKey(), { store: cut }))).toBe('failed')
    expect(await importOffered(deps(await lentWithKey()))).toBe('imported')
  })

  describe('beside the node the person named', () => {
    const OWN = JSON.stringify({ version: 1, chosen: 'own', url: 'http://127.0.0.1:1633' })
    const SEALED_TOKEN = Buffer.from(xor(text('tok-9f2c7a1e5b3d'))).toString('base64')
    async function lentBoth (): Promise<Lent> {
      const earlier = await lentWithKey()
      const offered = earlier.offered as Offered
      return {
        offered: { files: [...offered.files, { path: OWN_NODE_FILE, size: OWN.length }], values: { ...offered.values, [OWN_NODE_TOKEN_SECRET]: SEALED_TOKEN } },
        files: { ...earlier.files, [OWN_NODE_FILE]: text(OWN) },
        words: []
      }
    }

    it('keeps the node the person named apart from the earlier node\'s store, and tells the browser it holds every file', async () => {
      const { store, kept, deps } = page()
      const lent = await lentBoth()
      const taken: Array<{ setting: string, token: string | undefined }> = []
      const own = { keep: async (setting: string, token: string | undefined) => { taken.push({ setting, token }); return 'carried' as const }, undo: async () => {} }
      expect(await importOffered(deps(lent, { own }))).toBe('imported')
      expect(taken).toEqual([{ setting: OWN, token: 'tok-9f2c7a1e5b3d' }])
      expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
      expect([...kept.keys()]).toEqual([KEY_SECRET_NAME])
      expect((lent.words[0] as unknown as { files: Array<{ path: string }> }).files.map((file) => file.path).sort()).toEqual(['keys/swarm.key', 'postage/b.bin', OWN_NODE_FILE])
    })

    it('carries the earlier node all the same when the node the person named cannot be kept, and says it holds only the earlier files, so the browser keeps the person\'s file and token', async () => {
      const { store, kept, deps } = page()
      const lent = await lentBoth()
      let held = 0
      const own = { keep: async () => 'failed' as const, undo: async () => { throw new Error('nothing was carried, so nothing is undone') } }
      expect(await importOffered(deps(lent, { own, onOwnHeld: () => { held += 1 } }))).toBe('imported')
      expect(held).toBe(1)
      expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
      expect([...kept.keys()]).toEqual([KEY_SECRET_NAME])
      expect(lent.words).toHaveLength(1)
      expect((lent.words[0] as unknown as { ok: boolean, files: Array<{ path: string }> }).ok).toBe(true)
      expect((lent.words[0] as unknown as { files: Array<{ path: string }> }).files.map((file) => file.path).sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    })

    it('treats a keeper that throws as a node it could not keep, and still carries the earlier node', async () => {
      const { store, deps } = page()
      const lent = await lentBoth()
      const own = { keep: async () => { throw new Error('the page\'s storage is gone') }, undo: async () => {} }
      expect(await importOffered(deps(lent, { own }))).toBe('imported')
      expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
      expect((lent.words[0] as unknown as { files: Array<{ path: string }> }).files.map((file) => file.path)).not.toContain(OWN_NODE_FILE)
    })

    it('does not keep the browser\'s node down for a node of the person\'s own that cannot be kept when no earlier node is owed: the page took nothing, says so, and the node may start', async () => {
      const { store, kept, deps } = page()
      const lent: Lent = { offered: { files: [{ path: OWN_NODE_FILE, size: OWN.length }], values: { [OWN_NODE_TOKEN_SECRET]: SEALED_TOKEN } }, files: { [OWN_NODE_FILE]: text(OWN) }, words: [] }
      const own = { keep: async () => 'failed' as const, undo: async () => { throw new Error('nothing was carried, so nothing is undone') } }
      const end = await importOffered(deps(lent, { own }))
      expect(end).toBe('none')
      expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
      expect(await store.keys()).toEqual([])
      expect(kept.size).toBe(0)
      expect(lent.words).toEqual([{ ok: false }])
    })

    it('lets a token that was offered with no setting go with the move: it names no node, so the earlier node is carried and nothing is kept for it', async () => {
      const { store, deps } = page()
      const lent = await lentWithKey()
      ;(lent.offered as { values: Record<string, string> }).values[OWN_NODE_TOKEN_SECRET] = SEALED_TOKEN
      const taken: unknown[] = []
      const own = { keep: async (...given: unknown[]) => { taken.push(given); return 'carried' as const }, undo: async () => {} }
      expect(await importOffered(deps(lent, { own }))).toBe('imported')
      expect(taken).toEqual([])
      expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    })

    it('still ends as failed when the earlier node itself cannot be carried, whatever the node the person named would have done', async () => {
      const { store, deps } = page()
      const lent = await lentBoth()
      const own = { keep: async () => 'failed' as const, undo: async () => {} }
      const broken = { ...deps(lent, { own }), fetch: async (input: string, init?: { readonly method?: string, readonly body?: string }) => input.includes('postage') ? new Response(null, { status: 500 }) : await fetchOf(lent)(input, init) }
      expect(await importOffered(broken)).toBe('failed')
      expect(await store.keys()).toEqual([])
      expect(lent.words).toEqual([{ ok: false }])
    })

    it('keeps the node it carried when the browser answers the word with an error', async () => {
      const { store, deps } = page()
      const lent = await lentBoth()
      lent.answers = 500
      let undone = 0
      const own = { keep: async () => 'carried' as const, undo: async () => { undone += 1 } }
      expect(await importOffered(deps(lent, { own }))).toBe('failed')
      expect(undone).toBe(0)
      expect(await store.keys()).toContain('keys/swarm.key')
    })

    it('carries the earlier node and keeps nothing of the person\'s when the page has nothing to keep it with', async () => {
      const { store, deps } = page()
      const lent = await lentBoth()
      expect(await importOffered(deps(lent))).toBe('imported')
      expect([...await store.keys()].sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
      expect((lent.words[0] as unknown as { files: Array<{ path: string }> }).files.map((file) => file.path).sort()).toEqual(['keys/swarm.key', 'postage/b.bin'])
    })
  })
})

describe('carrying the earlier node before the node starts', () => {
  /** A door that is not ready for its first `notReady` looks and then lends what `lent` holds. */
  function scripted (notReady: number, lent: Lent): { fetch: ImportDeps['fetch'], looks: () => number } {
    let looks = 0
    const door = fetchOf(lent)
    return { looks: () => looks, fetch: async (input, init) => {
      if (input !== OFFER_INDEX) return await door(input, init)
      looks += 1
      return looks <= notReady ? new Response(JSON.stringify({ state: OFFER_NOT_READY }), { status: OFFER_NOT_READY_STATUS }) : await door(input, init)
    } }
  }

  it('does not start the node on an empty store while the browser cannot offer yet, and moves the key at the look that can, with no restart', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    const door = scripted(2, lent)
    const waits: number[] = []
    const said: boolean[] = []
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const carry = carryEarlierNode({ ...deps(lent, { fetch: door.fetch }), sleep: async (ms) => { waits.push(ms); if (waits.length === 2) await gate }, waiting: (on) => { said.push(on) }, failed: () => {} })
    await carry.looked
    expect(carry.isWaiting()).toBe(true)
    await expect(beforeNodeStarts(carry, (words) => new Error(words))).rejects.toThrow(WAITING_CONDITION_WORDS)
    expect(await store.keys()).toEqual([])
    await untilTrue(() => waits.length === 2)
    expect(door.looks()).toBe(2)
    expect(await store.keys()).toEqual([])
    release()
    expect(await carry.settled).toBe('imported')
    await beforeNodeStarts(carry, (words) => new Error(words))
    expect(waits).toEqual([FIRST_ASK_MS, FIRST_ASK_MS * 2])
    expect(said).toEqual([true, false])
    expect(kept.get(KEY_SECRET_NAME)).toBe(SEALED)
    expect((await ensureKeystore(store, PASSWORD)).outcome).toBe('opened')
  })

  it('starts at once when nothing is lent', async () => {
    const none = page()
    const first = carryEarlierNode({ ...none.deps({ offered: 404, files: {}, words: [] }), sleep: async () => {}, waiting: () => {}, failed: () => {} })
    expect(await first.settled).toBe('none')
    await beforeNodeStarts(first, (words) => new Error(words))
    expect(first.isWaiting()).toBe(false)
    expect(await none.store.keys()).toEqual([])
  })

  it('leaves the node down after a carry that failed, with the condition and the reason, and writes nothing to the store', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    delete lent.files['postage/b.bin']
    const conditions: string[] = []
    const carry = carryEarlierNode({ ...deps(lent), sleep: async () => {}, waiting: () => {}, failed: (words) => { conditions.push(words) } })
    expect(await carry.settled).toBe('failed')
    expect(carry.why()).toBe('copy-failed')
    expect(conditions).toEqual([`${CARRY_FAILED_WORDS}: copy-failed`])
    // The node's start is refused, every time it is asked, so no wallet is made beside the earlier one.
    for (let ask = 0; ask < 2; ask++) await expect(beforeNodeStarts(carry, (words) => new Error(words))).rejects.toThrow(`${CARRY_FAILED_WORDS}: copy-failed`)
    expect(await store.keys()).toEqual([])
    expect(kept.size).toBe(0)
  })

  it('leaves the node down after a carry that failed once the browser stopped being not ready, and clears the waiting words before it says so', async () => {
    const { deps } = page()
    const lent = await lentWithKey()
    delete lent.files['postage/b.bin']
    const door = scripted(1, lent)
    const said: string[] = []
    const carry = carryEarlierNode({
      ...deps(lent, { fetch: door.fetch }),
      sleep: async () => {},
      waiting: (on) => { said.push(on ? 'waiting' : 'not waiting') },
      failed: () => { said.push('failed') }
    })
    expect(await carry.settled).toBe('failed')
    expect(said).toEqual(['waiting', 'not waiting', 'failed'])
    await expect(beforeNodeStarts(carry, (words) => new Error(words))).rejects.toThrow(CARRY_FAILED_WORDS)
  })

  it('carries the earlier node once at the next start after a carry that failed, and the node is started only then', async () => {
    const { store, kept, deps } = page()
    const lent = await lentWithKey()
    const missing = lent.files['postage/b.bin']
    delete lent.files['postage/b.bin']
    const first = carryEarlierNode({ ...deps(lent), sleep: async () => {}, waiting: () => {}, failed: () => {} })
    expect(await first.settled).toBe('failed')
    await expect(beforeNodeStarts(first, (words) => new Error(words))).rejects.toThrow(CARRY_FAILED_WORDS)
    expect(await store.keys()).toEqual([])
    // The next start: the browser still lends the earlier files (it recorded nothing), and the copy now finishes.
    if (missing !== undefined) lent.files['postage/b.bin'] = missing
    const second = carryEarlierNode({ ...deps(lent), sleep: async () => {}, waiting: () => {}, failed: () => {} })
    expect(await second.settled).toBe('imported')
    await beforeNodeStarts(second, (words) => new Error(words))
    expect(lent.words.map((word) => word.ok)).toEqual([false, true])
    expect(kept.get(KEY_SECRET_NAME)).toBe(SEALED)
    expect((await ensureKeystore(store, PASSWORD)).outcome).toBe('opened')
    expect((await ensureKeystore(store, PASSWORD)).address).toBe(addressOfKey(KEY))
  })

  it('takes a door that cannot be reached for no "none": the node stays down, since an earlier node may be owed', async () => {
    const { store, deps } = page()
    const lent = await lentWithKey()
    const words: string[] = []
    const carry = carryEarlierNode({
      ...deps(lent, { fetch: async () => { throw new Error('boom') } }),
      sleep: async () => {},
      waiting: () => {},
      failed: (said) => { words.push(said) }
    })
    expect(await carry.settled).toBe('failed')
    expect(words).toEqual([`${CARRY_FAILED_WORDS}: offer-unreadable`])
    await expect(beforeNodeStarts(carry, (said) => new Error(said))).rejects.toThrow(CARRY_FAILED_WORDS)
    expect(await store.keys()).toEqual([])
  })

  it('takes a wait that throws for a failure too, and never lets the node start', async () => {
    const { deps } = page()
    const lent = await lentWithKey()
    const words: string[] = []
    const carry = carryEarlierNode({
      ...deps(lent, { fetch: scripted(1, lent).fetch }),
      sleep: async () => { throw new Error('boom') },
      waiting: () => {},
      failed: (said) => { words.push(said) }
    })
    expect(await carry.settled).toBe('failed')
    expect(carry.why()).toBe('carry-error')
    expect(words).toEqual([`${CARRY_FAILED_WORDS}: carry-error`])
    await expect(beforeNodeStarts(carry, (said) => new Error(said))).rejects.toThrow(CARRY_FAILED_WORDS)
  })

  it('waits for as long as the browser cannot offer, no longer than fifteen seconds between looks', async () => {
    const { deps } = page()
    const lent = await lentWithKey()
    const door = scripted(7, lent)
    const waits: number[] = []
    const carry = carryEarlierNode({ ...deps(lent, { fetch: door.fetch }), sleep: async (ms) => { waits.push(ms) }, waiting: () => {}, failed: () => {} })
    expect(await carry.settled).toBe('imported')
    expect(waits).toEqual([500, 1_000, 2_000, 4_000, 8_000, 15_000, 15_000])
    expect(Math.max(...waits)).toBe(LONGEST_ASK_MS)
  })
})

/** Waits for a condition the test's own promises set, a few turns at most. */
async function untilTrue (condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 50 && !condition(); turn++) await new Promise((resolve) => { setTimeout(resolve, 0) })
}
