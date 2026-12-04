import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX } from '../../../../../integrations/host-offer-wire.js'
import { withOffer } from '../../../../../main/integration-host/host-offer.js'
import type { OfferMaker } from '../../../../../main/integration-host/host-offer.js'
import { importOffered } from '../../../node/import-offered.js'
import { addressOfKey, keptKeyFor, sealKey } from '../../../node/keystore.js'
import { keySecretOf } from '../../../node/secret.js'
import type { SecretsApi } from '../../../node/secret.js'
import { createMemoryStore } from '../../../integration/page-store.js'
import type { PageStore } from '../../../integration/page-store.js'
import { MOVE_STATE_FILE, NOT_MOVED_WORDS, NotReady, PREVIOUS_FOLDER, PREVIOUS_KEY_FILE, notCarried, previousNodeOffer } from '../previous-node.js'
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

interface Seen { says: string[], refusals: string[], noted: string[], sealed: Uint8Array[] }
const seenOf = (): Seen => ({ says: [], refusals: [], noted: [], sealed: [] })

function depsOf (seen: Seen, over: Partial<PreviousNodeDeps> = {}): PreviousNodeDeps {
  return {
    folder,
    vault: () => ({ has: (id) => id === PREVIOUS_KEY_ID, get: async () => PASSWORD }),
    seal: async (plain) => { seen.sealed.push(plain.slice()); return xor(plain, 0x5a) },
    open: async (sealed) => xor(sealed, 0x5a),
    note: (secret) => { seen.noted.push(secret) },
    say: (line) => { seen.says.push(line) },
    refuse: (why) => { seen.refusals.push(why) },
    generate: () => NEW_PASSWORD,
    ...over
  }
}

/** The page's `orivonIntegration.secrets`: it opens what the browser sealed for the page's principal, which `mask` stands for. */
const secretsOf = (mask = 0x5a): SecretsApi => ({ available: async () => true, encrypt: async (plain) => xor(plain, mask), decrypt: async (sealed) => xor(sealed, mask) })

interface Page { readonly store: PageStore, readonly kept: Map<string, string> }
const freshPage = (): Page => ({ store: createMemoryStore(), kept: new Map() })

/** What the page does with the offer of one start: the real offer door over the maker, and the page's own import. `listed` is what the door's list said. */
async function pageStart (make: OfferMaker, page: Page, over: { secrets?: SecretsApi, onWord?: () => void, listed?: string[] } = {}): Promise<string> {
  const offer = await make()
  if (offer === undefined) return 'no offer'
  const handler = withOffer(async () => new Response(null, { status: 404 }), ORIGIN, offer)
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
    expect(notCarried(folder)).toBe(false)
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

  it('keeps every earlier file, starts nothing new and reports when the page does not hold what it was offered', async () => {
    await earlierProfile()
    const seen = seenOf()
    const failing: PageStore = { ...createMemoryStore(), put: async (path) => { if (path.startsWith('postage/')) throw new Error('the storage is full') } }
    expect(await pageStart(previousNodeOffer(depsOf(seen)), { store: failing, kept: new Map() })).toBe('failed')
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(existsSync(at('postage', `${BATCH}.bin`))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
    expect(stateOf()).toEqual({ state: 'failed', why: 'page-did-not-import' })
    expect(seen.refusals).toEqual(['page-did-not-import'])
    expect(notCarried(folder)).toBe(true)
    expect(seen.says.join('\n')).not.toContain(PASSWORD)
  })

  it('keeps every earlier file when the key does not open on the page, however the files were copied', async () => {
    await earlierProfile()
    const seen = seenOf()
    expect(await pageStart(previousNodeOffer(depsOf(seen)), freshPage(), { secrets: secretsOf(0x33) })).toBe('failed')
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(seen.refusals).toEqual(['page-did-not-import'])
  })

  it('keeps them too when the page says it holds other files than were offered', async () => {
    await earlierProfile()
    const seen = seenOf()
    const offer = await previousNodeOffer(depsOf(seen))()
    await expect(offer?.imported({ ok: true, files: [{ path: 'keys/swarm.key', size: 1 }] })).rejects.toThrow()
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    expect(seen.refusals).toEqual(['page-files-differ'])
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

describe('a first start that cannot seal yet', () => {
  it('leaves the funded key where it is and records nothing; a later start that can moves it, and the node never ran on an empty store in between', async () => {
    await earlierProfile()
    const seen = seenOf()
    let ready = false
    const make = previousNodeOffer(depsOf(seen, { seal: async (plain) => { if (!ready) throw new NotReady(); return xor(plain, 0x5a) } }))
    expect(await make()).toBeUndefined()
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(seen.refusals).toEqual([])
    expect(existsSync(at('keys', 'swarm.key'))).toBe(true)
    ready = true
    const page = freshPage()
    expect(await page.store.keys()).toEqual([])
    expect(await pageStart(make, page)).toBe('imported')
    expect(await nodeAddress(page)).toEqual({ address: addressOfKey(KEY), setAside: false, kept: true })
    expect(existsSync(repository())).toBe(false)
  })

  it('waits for a password the secret store holds and cannot give back yet, and records nothing', async () => {
    await earlierProfile()
    const seen = seenOf()
    const make = previousNodeOffer(depsOf(seen, { vault: () => ({ has: () => true, get: async () => undefined }) }))
    expect(await make()).toBeUndefined()
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(seen.refusals).toEqual([])
  })
})

describe('a move that cannot go on', () => {
  async function refusedWith (arrange: () => Promise<void> | void): Promise<{ why: unknown, seen: Seen }> {
    await arrange()
    const seen = seenOf()
    expect(await previousNodeOffer(depsOf(seen))()).toBeUndefined()
    return { why: (stateOf() as { why?: unknown }).why, seen }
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
    expect(await previousNodeOffer(depsOf(seen, { vault: () => ({ has: () => true, get: async () => 'short' }) }))()).toBeUndefined()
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
