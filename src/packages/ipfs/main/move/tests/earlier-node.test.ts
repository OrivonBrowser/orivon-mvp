import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY } from '../../../../../integrations/host-offer-wire.js'
import { withOffer } from '../../../../../main/integration-host/host-offer.js'
import type { HostOffer, OfferMaker } from '../../../../../main/integration-host/host-offer.js'
import { KEY_SECRET_NAME, importOffered } from '../../../node/import-offered.js'
import type { ImportDeps } from '../../../node/import-offered.js'
import { CARRY_FAILED_WORDS, nodeMayStart } from '../../../../../integrations/offer-wait.js'
import { WAITING_CONDITION, WAITING_CONDITION_WORDS, importWhenReady } from '../../../node/import-when-ready.js'
import { keySecretOf } from '../../../node/secret.js'
import { createPageFs } from '../../../node/storage/page-fs.js'
import { memoryBackend } from '../../../node/tests/memory-backend.test-helpers.js'
import { HELD_WORDS, NOT_MOVED_WORDS, NotReady, carryOffer } from '../../../../../main/integration-host/carry-offer.js'
import type { CarryDeps } from '../../../../../main/integration-host/carry-offer.js'
import { EARLIER_NODE_FOLDER, EARLIER_NODE_KEY, EARLIER_NODE_STATE } from '../../../earlier-node.js'

const PREVIOUS_FOLDER = EARLIER_NODE_FOLDER
const MOVE_STATE_FILE = EARLIER_NODE_STATE
const PREVIOUS_KEY_FILE = EARLIER_NODE_KEY.slice(0, EARLIER_NODE_KEY.indexOf('#'))
const PREVIOUS_KEY_ID = EARLIER_NODE_KEY.slice(EARLIER_NODE_KEY.indexOf('#') + 1)
const previousNodeOffer = carryOffer
type PreviousNodeDeps = CarryDeps

const ORIGIN = 'https://ipfs.example'
const SECRET = 'ab'.repeat(24)
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)

let folder: string
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-previous-node-')) })
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

const repository = (): string => join(folder, PREVIOUS_FOLDER)
const stateOf = (): unknown => JSON.parse(readFileSync(join(folder, MOVE_STATE_FILE), 'utf8'))

/** A profile of an earlier version: the repository with a stale lock folder beside it, and the credential file. */
function earlierProfile (): void {
  mkdirSync(join(repository(), 'blocks.db.lock'), { recursive: true })
  mkdirSync(join(repository(), 'more'), { recursive: true })
  writeFileSync(join(repository(), 'blocks.db'), 'blocks')
  writeFileSync(join(repository(), 'keys.db'), 'keys')
  writeFileSync(join(repository(), 'more', 'extra.bin'), 'extra')
  writeFileSync(join(folder, PREVIOUS_KEY_FILE), '{"version":1,"secrets":{}}')
}

interface Seen { says: string[], refusals: string[], held: string[], noted: string[], sealed: Uint8Array[], waits: number, apart: number }

function depsOf (seen: Seen, over: Partial<PreviousNodeDeps> = {}): PreviousNodeDeps {
  return {
    folder,
    files: [EARLIER_NODE_FOLDER],
    secrets: [{ secret: EARLIER_NODE_KEY, encoding: 'hex' }],
    state: EARLIER_NODE_STATE,
    vault: () => ({ has: (id) => id === PREVIOUS_KEY_ID, get: async () => SECRET, remove: async () => undefined }),
    seal: async (plain) => { seen.sealed.push(plain.slice()); return xor(plain) },
    open: async (sealed) => xor(sealed),
    note: (secret) => { seen.noted.push(secret) },
    say: (line) => { seen.says.push(line) },
    refuse: (why) => { seen.refusals.push(why) },
    held: (why) => { seen.held.push(why) },
    apart: () => { seen.apart += 1 },
    waiting: () => { seen.waits += 1 },
    ...over
  }
}

const seenOf = (): Seen => ({ says: [], refusals: [], held: [], noted: [], sealed: [], waits: 0, apart: 0 })

const bundle = async (): Promise<Response> => new Response(null, { status: 404 })

/** The host's session over a maker: the maker is asked at the start, and the real offer door answers the page from there, as `createHostHandler` makes it. */
async function doorOf (make: OfferMaker): Promise<(request: Request) => Promise<Response>> {
  const offer = await make()
  return offer === undefined ? bundle : withOffer(bundle, ORIGIN, offer, make)
}

/** What the page does with the offer of one start: the real offer door over the maker, and the page's own import into memory. */
async function pageStart (make: OfferMaker, onDone?: () => void): Promise<{ outcome: string, backend: ReturnType<typeof memoryBackend>, kept: Map<string, string> }> {
  const backend = memoryBackend()
  const kept = new Map<string, string>()
  const handler = await doorOf(make)
  const deps: ImportDeps = {
    fetch: async (input, init) => {
      if (input === OFFER_DONE) onDone?.()
      return await handler(new Request(`${ORIGIN}${input}`, init))
    },
    fs: createPageFs(backend),
    keep: (name, value) => { kept.set(name, value) },
    forget: (name) => { kept.delete(name) }
  }
  const outcome = await importOffered(deps)
  return { outcome: outcome === 'none' ? 'no offer' : outcome, backend, kept }
}

describe('moving an earlier node into the node page', () => {
  it('carries the repository and the key; the page opens the key; the earlier files go only after the page said it holds them', async () => {
    earlierProfile()
    const seen = seenOf()
    let stillThereAtTheWord = false
    const { outcome, backend, kept } = await pageStart(previousNodeOffer(depsOf(seen)), () => { stillThereAtTheWord = existsSync(join(repository(), 'blocks.db')) && existsSync(join(folder, PREVIOUS_KEY_FILE)) })
    expect(outcome).toBe('imported')
    expect(stillThereAtTheWord).toBe(true)
    expect([...backend.files.keys()].sort()).toEqual(['blocks.db', 'keys.db', 'more/extra.bin'])
    expect(new TextDecoder().decode(backend.files.get('more/extra.bin'))).toBe('extra')
    // The page opens the carried secret exactly as it opens one it sealed itself, and gets the earlier secret.
    const opened = await keySecretOf({ available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }, { get: () => kept.get(KEY_SECRET_NAME) ?? null, set: () => undefined })
    expect(opened).toEqual({ value: SECRET, kept: true })
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(seen.refusals).toEqual([])
  })

  it('never lends the secret plain: not in the offer, the state, the log or the files the page reads', async () => {
    earlierProfile()
    const seen = seenOf()
    const offer = (await previousNodeOffer(depsOf(seen))()) as HostOffer
    const everything = JSON.stringify(offer.offered) + seen.says.join('\n')
    expect(everything).not.toContain(SECRET)
    expect(everything).not.toContain(Buffer.from(SECRET, 'hex').toString('base64'))
    expect(seen.noted).toEqual([SECRET])
    expect(offer.offered.values[EARLIER_NODE_KEY]).toBe(Buffer.from(xor(Buffer.from(SECRET, 'hex'))).toString('base64'))
    expect(offer.offered.files.map((file) => file.path).sort()).toEqual(['ipfs-node/blocks.db', 'ipfs-node/keys.db', 'ipfs-node/more/extra.bin'])
    // The plain bytes handed to the sealer are cleared after, never kept.
    expect(seen.sealed).toHaveLength(1)
  })

  it('moves a repository that holds no key, and a key with no repository', async () => {
    mkdirSync(repository(), { recursive: true })
    writeFileSync(join(repository(), 'blocks.db'), 'blocks')
    const noKey = await pageStart(previousNodeOffer(depsOf(seenOf())))
    expect(noKey.outcome).toBe('imported')
    expect(noKey.kept.size).toBe(0)
    expect(existsSync(repository())).toBe(false)
    rmSync(join(folder, MOVE_STATE_FILE))
    writeFileSync(join(folder, PREVIOUS_KEY_FILE), '{"version":1,"secrets":{}}')
    const keyOnly = await pageStart(previousNodeOffer(depsOf(seenOf())))
    expect(keyOnly.outcome).toBe('imported')
    expect(keyOnly.kept.has(KEY_SECRET_NAME)).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
  })

  it('keeps the earlier files and says so when the copy fails, records no failure, and offers them again at the next start', async () => {
    earlierProfile()
    const seen = seenOf()
    const make = previousNodeOffer(depsOf(seen))
    const offer = await make()
    // A file vanishes between the list and its reading: the page's copy fails.
    rmSync(join(repository(), 'keys.db'))
    const handler = withOffer(async () => new Response(null, { status: 404 }), ORIGIN, offer!)
    const backend = memoryBackend()
    const outcome = await importOffered({ fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)), fs: createPageFs(backend), keep: () => undefined, forget: () => undefined })
    expect(outcome).toBe('failed')
    expect([...backend.files.keys()]).toEqual([])
    expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
    // Nothing is recorded: the report says the node stays down, and the next start's maker lends the files again.
    expect(seen.held).toEqual(['page-did-not-import'])
    expect(seen.refusals).toEqual([])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(await make()).toBeDefined()
    expect(HELD_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
  })

  it('moves nothing a second time', async () => {
    earlierProfile()
    expect((await pageStart(previousNodeOffer(depsOf(seenOf())))).outcome).toBe('imported')
    earlierProfile()
    expect((await pageStart(previousNodeOffer(depsOf(seenOf())))).outcome).toBe('no offer')
    expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
  })

  it('moves nothing from a profile that never had a node', async () => {
    expect((await pageStart(previousNodeOffer(depsOf(seenOf())))).outcome).toBe('no offer')
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
  })

  it('refuses the whole move, leaving every file, when the key cannot be had or sealed', async () => {
    const cases: [string, Partial<PreviousNodeDeps>][] = [
      ['key-locked', { vault: () => ({ has: () => true, get: async () => undefined, remove: async () => undefined }) }],
      ['key-file-unreadable', { vault: () => ({ has: () => false, get: async () => undefined, remove: async () => undefined }) }],
      ['key-unusable', { vault: () => ({ has: () => true, get: async () => 'not hex', remove: async () => undefined }) }],
      ['seal-denied', { seal: async () => { throw Object.assign(new Error('denied'), { code: 'denied' }) } }],
      ['seal-mismatch', { open: async () => new Uint8Array(24) }],
      ['prepare-failed', { seal: async () => { throw new Error('no') } }]
    ]
    for (const [why, over] of cases) {
      rmSync(join(folder, MOVE_STATE_FILE), { force: true })
      earlierProfile()
      // A vault file this build cannot read is no proof that the key is gone: a readable one without the id owes nothing.
      if (why === 'key-file-unreadable') writeFileSync(join(folder, PREVIOUS_KEY_FILE), 'not json')
      const seen = seenOf()
      expect(await previousNodeOffer(depsOf(seen, over))(), why).toEqual({ failed: why })
      expect(seen.refusals, why).toEqual([why])
      expect(stateOf(), why).toEqual({ state: 'failed', why })
      expect(existsSync(join(repository(), 'blocks.db')), why).toBe(true)
      expect(existsSync(join(folder, PREVIOUS_KEY_FILE)), why).toBe(true)
      expect(seen.says.join('\n'), why).not.toContain(SECRET)
    }
  })

  describe('while the browser cannot seal yet', () => {
    const notReady = { seal: async () => { throw new NotReady() } }
    const sleepless = async (): Promise<void> => undefined

    /** The page's wait over the real door: `deps` fetches through the door of `make`, and the earlier node's carrying is judged in `backend` and `kept`. */
    async function waitingPage (make: OfferMaker, sleep: (ms: number) => Promise<void> = sleepless): Promise<{ outcome: string, backend: ReturnType<typeof memoryBackend>, kept: Map<string, string>, said: Array<string | undefined>, pauses: number[] }> {
      const backend = memoryBackend()
      const kept = new Map<string, string>()
      const said: Array<string | undefined> = []
      const pauses: number[] = []
      const handler = await doorOf(make)
      const outcome = await importWhenReady({
        fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
        fs: createPageFs(backend),
        keep: (name, value) => { kept.set(name, value) },
        forget: (name) => { kept.delete(name) },
        sleep: async (ms) => { pauses.push(ms); await sleep(ms) },
        condition: (id, words) => { said.push(id === WAITING_CONDITION ? words : `other ${id}`) }
      })
      return { outcome, backend, kept, said, pauses }
    }

    it('answers "not ready", recording nothing, and tells the report once however often it is asked', async () => {
      earlierProfile()
      const seen = seenOf()
      const make = previousNodeOffer(depsOf(seen, notReady))
      expect(await make()).toBe(OFFER_NOT_READY)
      expect(await make()).toBe(OFFER_NOT_READY)
      expect(seen.waits).toBe(1)
      expect(seen.refusals).toEqual([])
      expect(seen.says.filter((line) => line.includes('waits'))).toHaveLength(1)
      expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
      expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
    })

    it('moves the node at the next start: the first start left the storage empty, the second carries the identity, the pin and the key', async () => {
      earlierProfile()
      // The first start: the page is told "not ready" and is still waiting when the browser quits, so it has written nothing.
      const first = await doorOf(previousNodeOffer(depsOf(seenOf(), notReady)))
      expect((await first(new Request(`${ORIGIN}${OFFER_INDEX}`))).status).toBe(503)
      expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
      // The second start can seal.
      const { outcome, backend, kept } = await waitingPage(previousNodeOffer(depsOf(seenOf())))
      expect(outcome).toBe('imported')
      expect(new TextDecoder().decode(backend.files.get('keys.db'))).toBe('keys')
      expect(new TextDecoder().decode(backend.files.get('blocks.db'))).toBe('blocks')
      const opened = await keySecretOf({ available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }, { get: () => kept.get(KEY_SECRET_NAME) ?? null, set: () => undefined })
      expect(opened).toEqual({ value: SECRET, kept: true })
      expect(existsSync(repository())).toBe(false)
      expect(stateOf()).toEqual({ state: 'done' })
    })

    it('moves it in the same run, with no restart, once the browser can seal: the page waits, asks again with a growing pause, and says so', async () => {
      earlierProfile()
      const seen = seenOf()
      let ready = false
      let asks = 0
      const { outcome, backend, said, pauses } = await waitingPage(previousNodeOffer(depsOf(seen, { seal: async (plain) => { if (!ready) throw new NotReady(); return xor(plain) } })), async () => {
        asks += 1
        if (asks === 4) ready = true
      })
      expect(outcome).toBe('imported')
      expect(pauses).toEqual([500, 1000, 2000, 4000])
      expect(said).toEqual([WAITING_CONDITION_WORDS, undefined])
      expect([...backend.files.keys()].sort()).toEqual(['blocks.db', 'keys.db', 'more/extra.bin'])
      expect(seen.waits).toBe(1)
      expect(existsSync(repository())).toBe(false)
      expect(stateOf()).toEqual({ state: 'done' })
    })

    it('keeps the pause bounded however long it waits', async () => {
      earlierProfile()
      const pauses: number[] = []
      await waitingPage(previousNodeOffer(depsOf(seenOf(), notReady)), async (ms) => {
        pauses.push(ms)
        if (pauses.length === 8) throw new Error('the page closed')
      }).catch(() => undefined)
      expect(pauses).toEqual([500, 1000, 2000, 4000, 8000, 15000, 15000, 15000])
    })

    it('ends the wait at once for a profile that has no earlier node (the node starts), and for a move the import itself failed (it stays down)', async () => {
      const none = await waitingPage(previousNodeOffer(depsOf(seenOf(), notReady)), async () => { throw new Error('must not wait') })
      expect(none.outcome).toBe('none')
      expect(nodeMayStart('none')).toBe(true)
      expect(none.said).toEqual([])
      earlierProfile()
      // A file that vanishes between the list and its reading: the page's copy fails, which is the import's own word and ends the wait.
      const handler = await doorOf(previousNodeOffer(depsOf(seenOf())))
      rmSync(join(repository(), 'keys.db'))
      const failed = await importWhenReady({
        fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
        fs: createPageFs(memoryBackend()),
        keep: () => undefined,
        forget: () => undefined,
        sleep: async () => { throw new Error('must not wait') },
        condition: () => undefined
      })
      expect(failed).toBe('failed')
      expect(nodeMayStart(failed)).toBe(false)
    })
  })

  describe('a carry the page could not finish', () => {
    /** The page's wait over the real door, on the storage and the kept texts it is given, so that a second start finds what the first left. */
    async function startOn (make: OfferMaker, backend: ReturnType<typeof memoryBackend>, kept: Map<string, string>, said: Array<string | undefined> = []): Promise<string> {
      const handler = await doorOf(make)
      return await importWhenReady({
        fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
        fs: createPageFs(backend),
        keep: (name, value) => { kept.set(name, value) },
        forget: (name) => { kept.delete(name) },
        sleep: async () => undefined,
        condition: (id, words) => { said.push(id === WAITING_CONDITION ? words : `other ${id}`) }
      })
    }

    it('leaves the node down with the reason, leaves the storage empty, and keeps every earlier file', async () => {
      earlierProfile()
      const seen = seenOf()
      const backend = memoryBackend()
      const kept = new Map<string, string>()
      const said: Array<string | undefined> = []
      const make = previousNodeOffer(depsOf(seen))
      const offer = await make()
      rmSync(join(repository(), 'keys.db'))
      const handler = withOffer(bundle, ORIGIN, offer!)
      const outcome = await importWhenReady({
        fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
        fs: createPageFs(backend),
        keep: (name, value) => { kept.set(name, value) },
        forget: (name) => { kept.delete(name) },
        sleep: async () => undefined,
        condition: (id, words) => { said.push(id === WAITING_CONDITION ? words : `other ${id}`) }
      })
      expect(outcome).toBe('failed')
      expect(nodeMayStart(outcome)).toBe(false)
      expect(said).toEqual([`${CARRY_FAILED_WORDS}: copy-failed`])
      expect([...backend.files.keys()]).toEqual([])
      expect([...backend.directories]).toEqual([''])
      expect(kept.size).toBe(0)
      expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
      expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
    })

    it('carries the identity, the pins and the key once at the next start, and only then lets the node start', async () => {
      earlierProfile()
      const seen = seenOf()
      const backend = memoryBackend()
      const kept = new Map<string, string>()
      // The first start: the page's copy fails after the files were listed.
      const first = previousNodeOffer(depsOf(seen))
      const offer = await first()
      const stash = join(folder, 'stash.db')
      writeFileSync(stash, readFileSync(join(repository(), 'keys.db')))
      rmSync(join(repository(), 'keys.db'))
      const handler = withOffer(bundle, ORIGIN, offer!)
      const failed = await importWhenReady({
        fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
        fs: createPageFs(backend),
        keep: (name, value) => { kept.set(name, value) },
        forget: (name) => { kept.delete(name) },
        sleep: async () => undefined,
        condition: () => undefined
      })
      expect(failed).toBe('failed')
      // The next start: the file is back, the browser lends the earlier node again, and the copy finishes.
      writeFileSync(join(repository(), 'keys.db'), readFileSync(stash))
      const said: Array<string | undefined> = []
      expect(await startOn(previousNodeOffer(depsOf(seen)), backend, kept, said)).toBe('imported')
      expect(nodeMayStart('imported')).toBe(true)
      expect([...backend.files.keys()].sort()).toEqual(['blocks.db', 'keys.db', 'more/extra.bin'])
      const opened = await keySecretOf({ available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }, { get: () => kept.get(KEY_SECRET_NAME) ?? null, set: () => undefined })
      expect(opened).toEqual({ value: SECRET, kept: true })
      expect(existsSync(repository())).toBe(false)
      expect(stateOf()).toEqual({ state: 'done' })
      expect(seen.held).toEqual(['page-did-not-import'])
      expect(seen.refusals).toEqual([])
    })
  })

  it('refuses the move when the page holds other files than were offered', async () => {
    earlierProfile()
    const seen = seenOf()
    const offer = (await previousNodeOffer(depsOf(seen))()) as HostOffer
    await expect(offer.imported({ ok: true, files: [{ path: 'ipfs-node/blocks.db', size: 1 }] })).rejects.toThrow()
    expect(seen.held).toEqual(['page-files-differ'])
    expect(seen.refusals).toEqual([])
    expect(existsSync(join(folder, MOVE_STATE_FILE))).toBe(false)
    expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(true)
  })

  it('finishes the removal at the next start when an import was confirmed but the removal did not finish', async () => {
    earlierProfile()
    writeFileSync(join(folder, MOVE_STATE_FILE), '{"state":"imported"}')
    expect((await pageStart(previousNodeOffer(depsOf(seenOf())))).outcome).toBe('no offer')
    expect(existsSync(repository())).toBe(false)
    expect(existsSync(join(folder, PREVIOUS_KEY_FILE))).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('moves nothing when the state cannot be read: when unsure nothing is moved and nothing is deleted', async () => {
    earlierProfile()
    writeFileSync(join(folder, MOVE_STATE_FILE), 'garbage')
    const seen = seenOf()
    const start = await pageStart(previousNodeOffer(depsOf(seen)))
    expect(start.outcome).toBe('failed')
    expect(start.backend.files.size).toBe(0)
    expect(readFileSync(join(folder, MOVE_STATE_FILE), 'utf8')).toBe('garbage')
    expect(seen.refusals).toEqual(['state-unreadable'])
    expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
  })

  it.skipIf(process.platform === 'win32')('refuses a repository that holds a link', async () => {
    earlierProfile()
    symlinkSync(join(folder, PREVIOUS_KEY_FILE), join(repository(), 'link'))
    const seen = seenOf()
    expect(await previousNodeOffer(depsOf(seen))()).toEqual({ failed: 'unusual-file' })
    expect(seen.refusals).toEqual(['unusual-file'])
    expect(existsSync(join(repository(), 'blocks.db'))).toBe(true)
  })
})

describe('a move the browser refused leaves the node down', () => {
  /** The page's start over the real door, as `host.ts` makes it: how the carry ended, what the page's condition says, and what the page holds. */
  async function pageOver (make: OfferMaker): Promise<{ outcome: string, said: Array<string | undefined>, backend: ReturnType<typeof memoryBackend>, kept: Map<string, string> }> {
    const backend = memoryBackend()
    const kept = new Map<string, string>()
    const said: Array<string | undefined> = []
    const handler = await doorOf(make)
    const outcome = await importWhenReady({
      fetch: async (input, init) => await handler(new Request(`${ORIGIN}${input}`, init)),
      fs: createPageFs(backend),
      keep: (name, value) => { kept.set(name, value) },
      forget: (name) => { kept.delete(name) },
      sleep: async () => undefined,
      condition: (id, words) => { if (id === WAITING_CONDITION) said.push(words) }
    })
    return { outcome, said, backend, kept }
  }

  const cases: Array<[string, Partial<PreviousNodeDeps>]> = [
    ['key-locked', { vault: () => ({ has: () => true, get: async () => undefined, remove: async () => undefined }) }],
    ['key-file-unreadable', { vault: () => ({ has: () => false, get: async () => undefined, remove: async () => undefined }) }],
    ['key-unusable', { vault: () => ({ has: () => true, get: async () => 'not hex', remove: async () => undefined }) }],
    ['seal-denied', { seal: async () => { throw Object.assign(new Error('denied at /home/person'), { code: 'denied' }) } }],
    ['seal-mismatch', { open: async () => new Uint8Array(24) }],
    ['prepare-failed', { seal: async () => { throw new Error('no') } }]
  ]

  it('does not start the node, makes no identity and keeps every earlier file, whatever the browser refused (never a fresh node)', async () => {
    for (const [why, over] of cases) {
      rmSync(folder, { recursive: true, force: true })
      mkdirSync(folder, { recursive: true })
      earlierProfile()
      if (why === 'key-file-unreadable') writeFileSync(join(folder, PREVIOUS_KEY_FILE), 'not json')
      const first = await pageOver(previousNodeOffer(depsOf(seenOf(), over)))
      expect(first.outcome, why).toBe('failed')
      expect(nodeMayStart(first.outcome as 'failed'), why).toBe(false)
      expect(first.said, why).toEqual([`${CARRY_FAILED_WORDS}: refused-${why}`])
      expect(first.backend.files.size, why).toBe(0)
      expect(first.kept.size, why).toBe(0)
      expect(existsSync(join(repository(), 'blocks.db')), why).toBe(true)
      expect(existsSync(join(folder, PREVIOUS_KEY_FILE)), why).toBe(true)
      // The next start meets the recorded failure and answers the same: it is no "none".
      const second = await pageOver(previousNodeOffer(depsOf(seenOf(), over)))
      expect(second.outcome, why).toBe('failed')
      expect(second.said, why).toEqual([`${CARRY_FAILED_WORDS}: refused-${why}`])
      expect(second.backend.files.size, why).toBe(0)
      expect(stateOf(), why).toEqual({ state: 'failed', why })
    }
  })

  it('looks again at each start: once what refused is gone the earlier node is carried, and only then does the node start', async () => {
    earlierProfile()
    const locked = { vault: () => ({ has: () => true, get: async () => undefined, remove: async () => undefined }) }
    expect((await pageOver(previousNodeOffer(depsOf(seenOf(), locked)))).outcome).toBe('failed')
    expect(stateOf()).toEqual({ state: 'failed', why: 'key-locked' })
    const { outcome, backend } = await pageOver(previousNodeOffer(depsOf(seenOf())))
    expect(outcome).toBe('imported')
    expect(new TextDecoder().decode(backend.files.get('keys.db'))).toBe('keys')
    expect(existsSync(repository())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('tells the report once for each look why the browser kept the earlier node, in fixed words with the code and no secret', async () => {
    earlierProfile()
    const seen = seenOf()
    await pageOver(previousNodeOffer(depsOf(seen, { vault: () => ({ has: () => true, get: async () => undefined, remove: async () => undefined }) })))
    expect(seen.refusals).toEqual(['key-locked'])
    expect(NOT_MOVED_WORDS).toMatch(/stays down/)
    expect(NOT_MOVED_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
    expect(seen.says.join('\n')).not.toContain(SECRET)
  })

  it('leaves the node to start when the earlier files were taken away on purpose after a refusal: nothing is owed then', async () => {
    earlierProfile()
    expect(await previousNodeOffer(depsOf(seenOf(), { vault: () => ({ has: () => true, get: async () => undefined, remove: async () => undefined }) }))()).toEqual({ failed: 'key-locked' })
    rmSync(repository(), { recursive: true, force: true })
    rmSync(join(folder, PREVIOUS_KEY_FILE), { force: true })
    expect((await pageOver(previousNodeOffer(depsOf(seenOf())))).outcome).toBe('none')
  })
})

it('leaves the earlier repository where it is, start after start, when the page says its node has files of its own', async () => {
  earlierProfile()
  const seen = seenOf()
  for (const _start of [1, 2]) await (await carryOffer(depsOf(seen))() as HostOffer).imported({ ok: false, apart: true })
  expect([seen.apart, seen.held]).toEqual([2, []])
  expect(existsSync(join(folder, EARLIER_NODE_STATE))).toBe(false)
  expect(readFileSync(join(repository(), 'blocks.db'), 'utf8')).toBe('blocks')
})
