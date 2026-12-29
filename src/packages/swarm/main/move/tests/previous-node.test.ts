import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY } from '../../../../../integrations/host-offer-wire.js'
import { offerFailed } from '../../../../../main/integration-host/host-offer.js'
import { withOffer } from '../../../../../main/integration-host/host-offer.js'
import type { HostOffer, OfferMaker } from '../../../../../main/integration-host/host-offer.js'
import { CARRY_FAILED_WORDS } from '../../../../../integrations/offer-wait.js'
import { NO_SECRET_STORE, beforeNodeStarts, carryEarlierNode, importOffered } from '../../../node/import-offered.js'
import { addressOfKey, keptKeyFor, sealKey } from '../../../node/keystore.js'
import { keySecretOf } from '../../../node/secret.js'
import type { SecretsApi } from '../../../node/secret.js'
import { createMemoryStore } from '../../../integration/page-store.js'
import type { PageStore } from '../../../integration/page-store.js'
import { HELD_WORDS, MOVE_STATE_FILE, NOT_MOVED_WORDS, NotReady, PREVIOUS_FOLDER, PREVIOUS_KEY_FILE, previousNodeOffer } from '../previous-node.js'
import type { PreviousNodeDeps } from '../previous-node.js'
import { PREVIOUS_KEY_ID } from '../previous-key.js'

const ORIGIN = 'https://swarm.example'
const PASSWORD = 'ab'.repeat(24)
const NEW_PASSWORD = 'cd'.repeat(24)
const KEY = Uint8Array.from(Buffer.from('11'.repeat(32), 'hex'))
const OTHER_KEY = Uint8Array.from(Buffer.from('22'.repeat(32), 'hex'))
const BATCH = '9f'.repeat(32)
const xor = (bytes: Uint8Array, mask: number): Uint8Array => bytes.map((byte) => byte ^ mask)

let folder: string
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-swarm-move-')) })
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

const repository = (): string => join(folder, PREVIOUS_FOLDER)
const stateOf = (): unknown => JSON.parse(readFileSync(join(folder, MOVE_STATE_FILE), 'utf8'))
const at = (...parts: string[]): string => join(repository(), ...parts)

/** A profile of the released version: the node's folder with a funded wallet's keystore, a batch's stamp counters, the chequebook, what the node rebuilds, and the password's credential file. */
async function earlierProfile (over: { keystore?: boolean, plain?: Uint8Array, keystorePassword?: string } = {}): Promise<void> {
  mkdirSync(at('keys'), { recursive: true })
  mkdirSync(at('postage'), { recursive: true })
  mkdirSync(at('uploads'), { recursive: true })
  mkdirSync(at('session', 'keys'), { recursive: true })
  if (over.keystore !== false) writeFileSync(at('keys', 'swarm.key'), await sealKey(KEY, over.keystorePassword ?? PASSWORD))
  if (over.plain !== undefined) writeFileSync(at('signing.key'), Buffer.from(over.plain).toString('hex'))
  writeFileSync(at('postage', `${BATCH}.bin`), 'stamp counters of the batch the person bought')
  writeFileSync(at('chequebook.json'), '{"chequebook":"0x00"}')
  writeFileSync(at('chunks.sqlite'), 'a chunk cache')
  writeFileSync(at('chunks.sqlite-wal'), 'its journal')
  writeFileSync(at('peers.json'), '[]')
  writeFileSync(at('swarm-node.yaml'), 'api-addr: 127.0.0.1:1633')
  writeFileSync(at('antd.lock'), '')
  writeFileSync(at('uploads', 'job.json'), '{}')
  writeFileSync(at('session', 'keys', 'swarm.key'), 'a run-only key')
  writeFileSync(join(folder, PREVIOUS_KEY_FILE), '{"version":1,"secrets":{}}')
}

interface Seen { says: string[], refusals: string[], held: string[], noted: string[], sealed: Uint8Array[], waits: number, unsealed: number, apart: number }
const seenOf = (): Seen => ({ says: [], refusals: [], held: [], noted: [], sealed: [], waits: 0, unsealed: 0, apart: 0 })

function depsOf (seen: Seen, over: Partial<PreviousNodeDeps> = {}): PreviousNodeDeps {
  return {
    folder,
    vault: () => ({ has: (id) => id === PREVIOUS_KEY_ID, get: async () => PASSWORD }),
    seal: async (plain) => { seen.sealed.push(plain.slice()); return xor(plain, 0x5a) },
    open: async (sealed) => xor(sealed, 0x5a),
    note: (secret) => { seen.noted.push(secret) },
    say: (line) => { seen.says.push(line) },
    refuse: (why) => { seen.refusals.push(why) },
    held: (why) => { seen.held.push(why) },
    unsealed: () => { seen.unsealed += 1 },
    apart: () => { seen.apart += 1 },
    waiting: () => { seen.waits += 1 },
    generate: () => NEW_PASSWORD,
    ...over
  }
}

/** The page's `orivonIntegration.secrets`: it opens what the browser sealed for the page's principal, which `mask` stands for. */
const secretsOf = (mask = 0x5a): SecretsApi => ({ available: async () => true, encrypt: async (plain) => xor(plain, mask), decrypt: async (sealed) => xor(sealed, mask) })

interface Page { readonly store: PageStore, readonly kept: Map<string, string> }
const freshPage = (): Page => ({ store: createMemoryStore(), kept: new Map() })

/** The host's session over a maker: the maker is asked at the start, and the real offer door answers the page from there, asking it again while it says "not ready" (as `createHostHandler` makes it). */
async function doorOf (make: OfferMaker): Promise<((request: Request) => Promise<Response>) | undefined> {
  const offer = await make()
  return offer === undefined ? undefined : withOffer(async () => new Response(null, { status: 404 }), ORIGIN, offer, make)
}

/** What the page does with the offer of one start: the real offer door over the maker, and the page's own import. `listed` is what the door's list said. */
async function pageStart (make: OfferMaker, page: Page, over: { secrets?: SecretsApi, onWord?: () => void, listed?: string[] } = {}): Promise<string> {
  const handler = await doorOf(make)
  if (handler === undefined) return 'no offer'
  return await importOffered({
    fetch: async (input, init) => {
      if (input === OFFER_DONE) over.onWord?.()
      const answer = await handler(new Request(`${ORIGIN}${input}`, init))
      if (input === OFFER_INDEX) over.listed?.push(await answer.clone().text())
      return answer
    },
    store: page.store,
    secrets: over.secrets ?? secretsOf(),
    keep: (name, value) => { page.kept.set(name, value) },
    forget: (name) => { page.kept.delete(name) }
  })
}

/** The node's own start on the page's store: the password the page kept, the keystore opened with it, and the wallet that results. */
async function nodeAddress (page: Page): Promise<{ address: string | undefined, setAside: boolean | undefined, kept: boolean }> {
  const secret = await keySecretOf(secretsOf(), { get: () => page.kept.get('key-secret') ?? null, set: (value) => { page.kept.set('key-secret', value) } })
  const started = await keptKeyFor(page.store, secret)
  return { address: started.address, setAside: started.setAside, kept: started.secret.kept }
}

describe('moving an earlier Swarm node into the node page', () => {
  it('carries the keystore and the state files; the page opens the key as the earlier wallet; the earlier files go only after the page said it opened it', async () => {
    await earlierProfile()
    const seen = seenOf()
    const page = freshPage()
    const listed: string[] = []
    let thereAtTheWord = false
    const outcome = await pageStart(previousNodeOffer(depsOf(seen)), page, { listed, onWord: () => { thereAtTheWord = existsSync(at('keys', 'swarm.key')) && existsSync(at('postage', `${BATCH}.bin`)) && existsSync(join(folder, PREVIOUS_KEY_FILE)) } })
    expect(outcome).toBe('imported')
    expect(thereAtTheWord).toBe(true)
    expect([...await page.store.keys()].sort()).toEqual(['chequebook.json', 'keys/swarm.key', `postage/${BATCH}.bin`].sort())
    expect(new TextDecoder().decode(await page.store.get(`postage/${BATCH}.bin`))).toBe('stamp counters of the batch the person bought')
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(seen.refusals).toEqual([])
    expect(seen.sealed.map((plain) => Buffer.from(plain).toString('hex'))).toEqual([PASSWORD])
    expect(seen.noted).toEqual([PASSWORD])
  })

  it('never writes the password or the key plain: not in the state, the log, the offer\'s list or the page\'s store', async () => {
    await earlierProfile()
    const seen = seenOf()
    const page = freshPage()
    const listed: string[] = []
    await pageStart(previousNodeOffer(depsOf(seen)), page, { listed })
    const keyHex = Buffer.from(KEY).toString('hex')
    const everything = [readFileSync(join(folder, MOVE_STATE_FILE), 'utf8'), seen.says.join('\n'), listed.join('\n'), [...page.kept.values()].join('\n')]
    for (const text of everything) {
      expect(text).not.toContain(PASSWORD)
      expect(text).not.toContain(keyHex)
    }
    for (const path of await page.store.keys()) {
      const text = Buffer.from((await page.store.get(path)) ?? []).toString('latin1')
      expect(text).not.toContain(PASSWORD)
      expect(text).not.toContain(keyHex)
    }
    expect(page.kept.get('key-secret')).toBe(Buffer.from(xor(Uint8Array.from(Buffer.from(PASSWORD, 'hex')), 0x5a)).toString('base64'))
  })

  it('leaves out what the node rebuilds, and removes it with the rest', async () => {
    await earlierProfile()
    const listed: string[] = []
    await pageStart(previousNodeOffer(depsOf(seenOf())), freshPage(), { listed })
    const paths = (JSON.parse(listed[0] ?? '{}') as { files: Array<{ path: string }> }).files.map((file) => file.path).sort()
    expect(paths).toEqual(['chequebook.json', 'keys/swarm.key', `postage/${BATCH}.bin`].sort())
  })

  it('makes a keystore of a key left in plain hex and carries only that: the plain files are never offered, and go once the page has the keystore', async () => {
    await earlierProfile({ keystore: false, plain: KEY })
    const seen = seenOf()
    const page = freshPage()
    const listed: string[] = []
    expect(await pageStart(previousNodeOffer(depsOf(seen)), page, { listed })).toBe('imported')
    expect(listed.join('')).not.toContain('signing.key')
    expect(listed.join('')).not.toContain(Buffer.from(KEY).toString('hex'))
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(seen.sealed.map((plain) => Buffer.from(plain).toString('hex'))).toEqual([NEW_PASSWORD])
    expect(existsSync(at('signing.key'))).toBe(false)
    expect(existsSync(repository())).toBe(false)
  })

  it('keeps a plain key that is not the carried key, and a keystore set aside, and the folder around them', async () => {
    await earlierProfile({ plain: OTHER_KEY })
    writeFileSync(at('keys', 'swarm.key.unopened'), 'a keystore the password did not open')
    const page = freshPage()
    expect(await pageStart(previousNodeOffer(depsOf(seenOf())), page)).toBe('imported')
    expect(await nodeAddress(page)).toMatchObject({ address: addressOfKey(KEY) })
    expect(readdirSync(repository()).sort()).toEqual(['keys', 'signing.key'])
    expect(readdirSync(at('keys'))).toEqual(['swarm.key.unopened'])
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('takes the password from a plain file when the credential file holds none, and removes that file with the rest', async () => {
    await earlierProfile()
    writeFileSync(at('swarm-node.password'), `${PASSWORD}\n`)
    const page = freshPage()
    const listed: string[] = []
    expect(await pageStart(previousNodeOffer(depsOf(seenOf(), { vault: () => ({ has: () => false, get: async () => undefined }) })), page, { listed })).toBe('imported')
    expect(listed.join('')).not.toContain('swarm-node.password')
    expect(await nodeAddress(page)).toMatchObject({ address: addressOfKey(KEY) })
    expect(existsSync(repository())).toBe(false)
  })

  it('keeps every earlier file, records no failure and reports that the node stays down when the page does not hold what it was offered', async () => {
    await earlierProfile()
    const seen = seenOf()
    const failing: PageStore = { ...createMemoryStore(), put: async (path) => { if (path.startsWith('postage/')) throw new Error('the storage is full') } }
    expect(await pageStart(previousNodeOffer(depsOf(seen)), { store: failing, kept: new Map() })).toBe('failed')
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(existsSync(at('postage', `${BATCH}.bin`))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
    // Nothing is recorded, so a later start offers the earlier node again; the report says why, and that nothing was started over it.
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(seen.held).toEqual(['page-did-not-import'])
    expect(seen.refusals).toEqual([])
    expect(seen.says.join('\n')).not.toContain(PASSWORD)
  })

  it('keeps every earlier file when the key does not open on the page, however the files were copied, and offers them again at the next start', async () => {
    await earlierProfile()
    const seen = seenOf()
    expect(await pageStart(previousNodeOffer(depsOf(seen)), freshPage(), { secrets: secretsOf(0x33) })).toBe('failed')
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(seen.held).toEqual(['page-did-not-import'])
    expect(await pageStart(previousNodeOffer(depsOf(seenOf())), freshPage())).toBe('imported')
    expect(existsSync(repository())).toBe(false)
  })

  it('keeps them too when the page says it holds other files than were offered, and records nothing', async () => {
    await earlierProfile()
    const seen = seenOf()
    const offer = (await previousNodeOffer(depsOf(seen))()) as HostOffer
    await expect(offer.imported({ ok: true, files: [{ path: 'keys/swarm.key', size: 1 }] })).rejects.toThrow()
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(seen.held).toEqual(['page-files-differ'])
    expect(seen.refusals).toEqual([])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
  })

  it('moves nothing at a second start, whether the move was done or failed', async () => {
    await earlierProfile()
    const make = previousNodeOffer(depsOf(seenOf()))
    expect(await pageStart(make, freshPage())).toBe('imported')
    expect(await make()).toBeUndefined()
    await earlierProfile()
    expect(await make()).toBeUndefined()
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
  })

  it('finishes the removal at the next start when an import was confirmed and the removal did not finish, and offers nothing', async () => {
    await earlierProfile()
    writeFileSync(join(folder, MOVE_STATE_FILE), JSON.stringify({ state: 'imported', plainKeys: false }))
    const seen = seenOf()
    expect(await previousNodeOffer(depsOf(seen))()).toBeUndefined()
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('moves nothing when there is nothing in the folder, and nothing when there is no folder', async () => {
    expect(await previousNodeOffer(depsOf(seenOf()))()).toBeUndefined()
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    mkdirSync(repository(), { recursive: true })
    writeFileSync(at('swarm-node.yaml'), 'api-addr: 127.0.0.1:1633')
    expect(await previousNodeOffer(depsOf(seenOf()))()).toBeUndefined()
    expect(existsSync(repository())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })
})

describe('a start that cannot seal yet', () => {
  const notReady = { seal: async (): Promise<Uint8Array> => { throw new NotReady() } }
  const sleepless = async (): Promise<void> => undefined
  /** A pause that never ends: the browser quits while the page waits. */
  const untilQuit = async (): Promise<void> => await new Promise<void>(() => undefined)

  /** The node page's start over the real door: the page carries the earlier node as `host.ts` does, and its node starts only through `beforeNodeStarts`. */
  async function nodePage (make: OfferMaker, page: Page, sleep: (ms: number) => Promise<void> = sleepless): Promise<{ carry: ReturnType<typeof carryEarlierNode>, said: boolean[], pauses: number[], started: () => Promise<boolean> }> {
    const handler = await doorOf(make)
    const said: boolean[] = []
    const pauses: number[] = []
    const carry = carryEarlierNode({
      fetch: async (input, init) => handler === undefined ? new Response(null, { status: 404 }) : await handler(new Request(`${ORIGIN}${input}`, init)),
      store: page.store,
      secrets: secretsOf(),
      keep: (name, value) => { page.kept.set(name, value) },
      forget: (name) => { page.kept.delete(name) },
      sleep: async (ms) => { pauses.push(ms); await sleep(ms) },
      waiting: (on) => { said.push(on) },
      failed: () => undefined
    })
    /** Whether the node's start got through: it does not while the page waits, and it then never touches the store. */
    const started = async (): Promise<boolean> => {
      try {
        await beforeNodeStarts(carry, (words) => new Error(words))
        return true
      } catch (error) {
        expect((error as Error).message).toMatch(/earlier node/)
        return false
      }
    }
    return { carry, said, pauses, started }
  }

  it('answers "not ready", records nothing, and tells the report once however often it is asked', async () => {
    await earlierProfile()
    const seen = seenOf()
    const make = previousNodeOffer(depsOf(seen, notReady))
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(seen.waits).toBe(1)
    expect(seen.says.filter((line) => line.includes('waits'))).toHaveLength(1)
    expect(seen.refusals).toEqual([])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
  })

  it('answers "not ready" too for a password the secret store holds and cannot give back yet, and records nothing', async () => {
    await earlierProfile()
    const seen = seenOf()
    const make = previousNodeOffer(depsOf(seen, { vault: () => ({ has: () => true, get: async () => undefined }) }))
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(seen.refusals).toEqual([])
    expect(seen.waits).toBe(1)
  })

  it('moves the funded key at the next start: the first start left the page\'s store empty and the node unstarted, the second carries it, and the node starts with the earlier address', async () => {
    await earlierProfile()
    // The first start: the page is told "not ready" and is still waiting when the browser quits, so its store is empty, its node never started, and nothing was recorded.
    const firstPage = freshPage()
    const first = await nodePage(previousNodeOffer(depsOf(seenOf(), notReady)), firstPage, untilQuit)
    await first.carry.looked
    expect(first.carry.isWaiting()).toBe(true)
    expect(await first.started()).toBe(false)
    expect(await firstPage.store.keys()).toEqual([])
    expect(firstPage.kept.size).toBe(0)
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    // The second start can seal, on the page's still empty storage.
    const page = freshPage()
    expect(await pageStart(previousNodeOffer(depsOf(seenOf())), page)).toBe('imported')
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('moves it in the same run once the browser can seal: the node does not start while the page waits, and then starts with the earlier address', async () => {
    await earlierProfile()
    const seen = seenOf()
    let ready = false
    const page = freshPage()
    const make = previousNodeOffer(depsOf(seen, { seal: async (plain) => { if (!ready) throw new NotReady(); return xor(plain, 0x5a) } }))
    const { carry, said, pauses, started } = await nodePage(make, page, async () => {
      // While the page waits: its store is empty, its node has not started, nothing is recorded, and every earlier file is where it was.
      expect(await page.store.keys()).toEqual([])
      expect(await started()).toBe(false)
      expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
      expect(existsSync(at('keys', 'swarm.key')) && existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
      if (pauses.length === 3) ready = true
    })
    expect(await carry.settled).toBe('imported')
    expect(pauses).toEqual([500, 1_000, 2_000])
    expect(said).toEqual([true, false])
    expect(seen.waits).toBe(1)
    expect(await started()).toBe(true)
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(seen.refusals).toEqual([])
  })

  it('keeps the earlier files until the page says it opened the key, even after a long wait', async () => {
    await earlierProfile()
    let ready = false
    let thereAtTheWord: boolean | undefined
    const page = freshPage()
    const make = previousNodeOffer(depsOf(seenOf(), { seal: async (plain) => { if (!ready) throw new NotReady(); return xor(plain, 0x5a) } }))
    const handler = (await doorOf(make))!
    let asks = 0
    const outcome = await carryEarlierNode({
      fetch: async (input, init) => {
        if (input === OFFER_INDEX && ++asks === 5) ready = true
        if (input === OFFER_DONE) thereAtTheWord = existsSync(at('keys', 'swarm.key')) && existsSync(at('postage', `${BATCH}.bin`)) && existsSync(join(folder, PREVIOUS_KEY_FILE))
        return await handler(new Request(`${ORIGIN}${input}`, init))
      },
      store: page.store,
      secrets: secretsOf(),
      keep: (name, value) => { page.kept.set(name, value) },
      forget: (name) => { page.kept.delete(name) },
      sleep: sleepless,
      waiting: () => undefined,
      failed: () => undefined
    }).settled
    expect(outcome).toBe('imported')
    expect(asks).toBe(5)
    expect(thereAtTheWord).toBe(true)
    expect(existsSync(repository())).toBe(false)
  })

  it('starts at once for a profile with no earlier node, and for one whose earlier files were taken away after a failed move', async () => {
    const none = freshPage()
    const first = await nodePage(previousNodeOffer(depsOf(seenOf(), notReady)), none, async () => { throw new Error('must not wait') })
    expect(await first.carry.settled).toBe('none')
    expect(await first.started()).toBe(true)
    expect(first.said).toEqual([])
    writeFileSync(join(folder, MOVE_STATE_FILE), '{"state":"failed","why":"prepare-failed"}')
    const gone = await nodePage(previousNodeOffer(depsOf(seenOf(), notReady)), freshPage(), async () => { throw new Error('must not wait') })
    expect(await gone.carry.settled).toBe('none')
    expect(await gone.started()).toBe(true)
  })
})

describe('a carry the page could not finish', () => {
  /** A page store whose copy of the stamp counters fails while `broken` is set, and that is the same store at every start. */
  function flaky (): { page: Page, mend: () => void, base: PageStore } {
    const base = createMemoryStore()
    let broken = true
    const store: PageStore = { ...base, put: async (path, bytes) => { if (broken && path.startsWith('postage/')) throw new Error('the storage is full'); await base.put(path, bytes) } }
    return { page: { store, kept: new Map() }, mend: () => { broken = false }, base }
  }

  /** The node page's start over the real door, as `host.ts` makes it: whether the node's start got through, and the words it was refused with. */
  async function startOf (make: OfferMaker, page: Page): Promise<{ carry: ReturnType<typeof carryEarlierNode>, started: () => Promise<string | true> }> {
    const handler = await doorOf(make)
    const carry = carryEarlierNode({
      fetch: async (input, init) => handler === undefined ? new Response(null, { status: 404 }) : await handler(new Request(`${ORIGIN}${input}`, init)),
      store: page.store,
      secrets: secretsOf(),
      keep: (name, value) => { page.kept.set(name, value) },
      forget: (name) => { page.kept.delete(name) },
      sleep: async () => undefined,
      waiting: () => undefined,
      failed: () => undefined
    })
    return { carry, started: async () => await beforeNodeStarts(carry, (words) => new Error(words)).then(() => true as const, (error: Error) => error.message) }
  }

  it('leaves the node down with the reason, makes no wallet, and keeps every earlier file', async () => {
    await earlierProfile()
    const seen = seenOf()
    const { page, base } = flaky()
    const { carry, started } = await startOf(previousNodeOffer(depsOf(seen)), page)
    expect(await carry.settled).toBe('failed')
    expect(await started()).toBe(`${CARRY_FAILED_WORDS}: copy-failed`)
    expect(await base.keys()).toEqual([])
    expect(page.kept.size).toBe(0)
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
    expect(seen.held).toEqual(['page-did-not-import'])
    expect(HELD_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
  })

  it('carries the earlier node once at the next start, and only then lets the node start, on the earlier wallet', async () => {
    await earlierProfile()
    const seen = seenOf()
    const { page, mend } = flaky()
    const first = await startOf(previousNodeOffer(depsOf(seen)), page)
    expect(await first.started()).toMatch(CARRY_FAILED_WORDS)
    mend()
    // The next start: a new maker over the same profile, and the same page store, which the failed attempt left empty.
    const second = await startOf(previousNodeOffer(depsOf(seen)), page)
    expect(await second.carry.settled).toBe('imported')
    expect(await second.started()).toBe(true)
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(seen.held).toEqual(['page-did-not-import'])
    expect(seen.refusals).toEqual([])
    // A third start finds nothing to carry and starts at once.
    const third = await startOf(previousNodeOffer(depsOf(seen)), page)
    expect(await third.carry.settled).toBe('none')
    expect(await third.started()).toBe(true)
  })

  it('keeps the earlier files until the page confirms, so a carry that fails twice still owes them', async () => {
    await earlierProfile()
    const { page } = flaky()
    for (let start = 0; start < 2; start++) {
      const { carry } = await startOf(previousNodeOffer(depsOf(seenOf())), page)
      expect(await carry.settled).toBe('failed')
      expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
      expect(existsSync(at('postage', `${BATCH}.bin`))).toBe(true)
    }
  })
})

describe('a move that cannot go on', () => {
  async function refusedWith (arrange: () => Promise<void> | void): Promise<{ why: unknown, seen: Seen }> {
    await arrange()
    const seen = seenOf()
    const answer = await previousNodeOffer(depsOf(seen))()
    const why = (stateOf() as { why?: unknown }).why
    // The door is told "failed" with the same code, never "none": the node page stays down.
    expect(answer).toEqual({ failed: why })
    return { why, seen }
  }

  it('says why in a short code and keeps every file: a keystore the password does not open', async () => {
    const { why, seen } = await refusedWith(async () => { await earlierProfile({ keystorePassword: NEW_PASSWORD }) })
    expect(why).toBe('key-not-opened')
    expect(seen.refusals).toEqual(['key-not-opened'])
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
  })

  it('says why in a short code and keeps every file: state files and no key to open them', async () => {
    const { why } = await refusedWith(async () => { await earlierProfile({ keystore: false }) })
    expect(why).toBe('no-key-found')
    expect(existsSync(at('postage', `${BATCH}.bin`))).toBe(true)
  })

  it('says why in a short code and keeps every file: a plain key file that holds no key', async () => {
    const { why } = await refusedWith(async () => { await earlierProfile({ keystore: false }); writeFileSync(at('signing.key'), 'not a key') })
    expect(why).toBe('plain-key-unreadable')
  })

  it('says why in a short code and keeps every file: a password that is not one this build seals', async () => {
    await earlierProfile()
    const seen = seenOf()
    expect(await previousNodeOffer(depsOf(seen, { vault: () => ({ has: () => true, get: async () => 'short' }) }))()).toEqual({ failed: 'password-unusable' })
    expect((stateOf() as { why?: unknown }).why).toBe('password-unusable')
  })

  it('says why in a short code and keeps every file: a link in the folder', async () => {
    const { why } = await refusedWith(async () => { await earlierProfile(); symlinkSync(at('chequebook.json'), at('postage', 'link')) })
    expect(why).toBe('unusual-file')
  })

  it('says the same words a report keeps, with no path and no secret in them', () => {
    expect(NOT_MOVED_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
  })
})

describe('a move the browser refused leaves the node down', () => {
  async function pageOver (make: OfferMaker, page: Page): Promise<{ settled: string, started: string | true, failures: string[] }> {
    const handler = await doorOf(make)
    const failures: string[] = []
    const carry = carryEarlierNode({
      fetch: async (input, init) => handler === undefined ? new Response(null, { status: 404 }) : await handler(new Request(`${ORIGIN}${input}`, init)),
      store: page.store,
      secrets: secretsOf(),
      keep: (name, value) => { page.kept.set(name, value) },
      forget: (name) => { page.kept.delete(name) },
      sleep: async () => undefined,
      waiting: () => undefined,
      failed: (words) => { failures.push(words) }
    })
    const started = await beforeNodeStarts(carry, (words) => new Error(words)).then(() => true as const, (error: Error) => error.message)
    return { settled: await carry.settled, started, failures }
  }

  const earlierFilesRemain = (): boolean => existsSync(at('postage', `${BATCH}.bin`)) && existsSync(join(folder, PREVIOUS_KEY_FILE))

  it('does not start the node, makes no wallet and keeps every earlier file, whatever the browser refused (the owner ruled it: never a fresh node)', async () => {
    const refusals: Array<[string, () => Promise<void>, Partial<PreviousNodeDeps>]> = [
      ['key-not-opened', async () => { await earlierProfile({ keystorePassword: NEW_PASSWORD }) }, {}],
      ['no-key-found', async () => { await earlierProfile({ keystore: false }) }, {}],
      ['plain-key-unreadable', async () => { await earlierProfile({ keystore: false }); writeFileSync(at('signing.key'), 'not a key') }, {}],
      ['password-unusable', async () => { await earlierProfile() }, { vault: () => ({ has: () => true, get: async () => 'short' }) }],
      ['unusual-file', async () => { await earlierProfile(); symlinkSync(at('chequebook.json'), at('postage', 'link')) }, {}],
      ['seal-denied', async () => { await earlierProfile() }, { seal: async () => { throw Object.assign(new Error('denied at /home/person'), { code: 'denied' }) } }]
    ]
    for (const [why, arrange, over] of refusals) {
      rmSync(folder, { recursive: true, force: true })
      mkdirSync(folder, { recursive: true })
      await arrange()
      const seen = seenOf()
      const page = freshPage()
      const first = await pageOver(previousNodeOffer(depsOf(seen, over)), page)
      expect(first.settled, why).toBe('failed')
      expect(first.started, why).toBe(`${CARRY_FAILED_WORDS}: refused-${why}`)
      expect(first.failures, why).toEqual([`${CARRY_FAILED_WORDS}: refused-${why}`])
      expect(await page.store.keys(), why).toEqual([])
      expect(page.kept.size, why).toBe(0)
      expect(earlierFilesRemain(), why).toBe(true)
      // The next start meets the same refusal and answers the same: a recorded failure is no "none".
      const second = await pageOver(previousNodeOffer(depsOf(seenOf(), over)), freshPage())
      expect(second.started, why).toBe(`${CARRY_FAILED_WORDS}: refused-${why}`)
      expect((stateOf() as { why?: unknown }).why, why).toBe(why)
      expect(earlierFilesRemain(), why).toBe(true)
    }
  })

  it('looks again at each start: once what refused is gone the earlier wallet is carried, and only then does the node start, on that wallet', async () => {
    await earlierProfile({ keystorePassword: NEW_PASSWORD })
    const page = freshPage()
    const first = await pageOver(previousNodeOffer(depsOf(seenOf())), page)
    expect(first.started).toBe(`${CARRY_FAILED_WORDS}: refused-key-not-opened`)
    expect(stateOf()).toEqual({ state: 'failed', why: 'key-not-opened' })
    const mended = { vault: () => ({ has: (id: string) => id === PREVIOUS_KEY_ID, get: async () => NEW_PASSWORD }) }
    const second = await pageOver(previousNodeOffer(depsOf(seenOf(), mended)), page)
    expect(second.settled).toBe('imported')
    expect(second.started).toBe(true)
    expect((await nodeAddress(page)).address).toBe(addressOfKey(KEY))
    expect(existsSync(repository())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('tells the report once for each look why the browser kept the earlier node, in fixed words with the code and no path or secret', async () => {
    await earlierProfile({ keystorePassword: NEW_PASSWORD })
    const seen = seenOf()
    await pageOver(previousNodeOffer(depsOf(seen)), freshPage())
    expect(seen.refusals).toEqual(['key-not-opened'])
    expect(NOT_MOVED_WORDS).toMatch(/stays down/)
    expect(seen.says.join('\n')).not.toContain(PASSWORD)
    expect(seen.says.join('\n')).not.toContain(NEW_PASSWORD)
  })

  it('keeps the node down after a state file nobody can read, writes nothing over it and deletes nothing', async () => {
    await earlierProfile()
    writeFileSync(join(folder, MOVE_STATE_FILE), 'garbage')
    const seen = seenOf()
    expect(await previousNodeOffer(depsOf(seen))()).toEqual(offerFailed('state-unreadable'))
    expect(readFileSync(join(folder, MOVE_STATE_FILE), 'utf8')).toBe('garbage')
    expect(earlierFilesRemain()).toBe(true)
    expect(seen.refusals).toEqual(['state-unreadable'])
  })

  it('leaves the node to start when the earlier files were taken away on purpose after a refusal: nothing is owed then', async () => {
    await earlierProfile({ keystorePassword: NEW_PASSWORD })
    expect(await previousNodeOffer(depsOf(seenOf()))()).toEqual({ failed: 'key-not-opened' })
    rmSync(repository(), { recursive: true, force: true })
    rmSync(join(folder, PREVIOUS_KEY_FILE), { force: true })
    const page = freshPage()
    const started = await pageOver(previousNodeOffer(depsOf(seenOf())), page)
    expect(started.settled).toBe('none')
    expect(started.started).toBe(true)
  })
})

describe('an earlier wallet that stays where it is while the node runs', () => {
  it('waits for a secret store: the page is told so, nothing is recorded or removed, and the first start that has one moves it', async () => {
    await earlierProfile()
    const seen = seenOf()
    const seal = async (): Promise<Uint8Array> => { throw Object.assign(new Error('no OS keyring is reachable'), { code: 'unavailable' }) }
    expect(await previousNodeOffer(depsOf(seen, { seal }))()).toEqual({ failed: NO_SECRET_STORE })
    expect([seen.unsealed, seen.refusals, seen.held]).toEqual([1, [], []])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_FOLDER, 'keys', 'swarm.key'))).toBe(true)
    const offer = await previousNodeOffer(depsOf(seenOf()))() as HostOffer
    expect(offer.offered.files.map(({ path }) => path)).toContain('keys/swarm.key')
  })

  it('stays beside a node that has a wallet of its own, start after start, with nothing recorded or removed', async () => {
    await earlierProfile()
    const seen = seenOf()
    for (const _start of [1, 2]) await (await previousNodeOffer(depsOf(seen))() as HostOffer).imported({ ok: false, apart: true })
    expect([seen.apart, seen.held]).toEqual([2, []])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_FOLDER, 'keys', 'swarm.key'))).toBe(true)
  })
})
