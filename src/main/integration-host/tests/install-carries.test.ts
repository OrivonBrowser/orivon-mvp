import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createFakeKeyring } from '../../passwords/dev-password-storage.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { createCredentialVault } from '../../keyring/credential-vault.js'
import { CARRY_AREA, HELD_WORDS, WAITING_WORDS, carryOffer } from '../carry-offer.js'
import { clearHostOffers, hostOfferOf } from '../host-offer-hook.js'
import { lendCarries } from '../install-carries.js'
import type { RetiredSettingsPort } from '../install-carries.js'

vi.mock('electron', async () => ({ safeStorage: (await import('../../passwords/dev-password-storage.js')).createFakeKeyring() }))

const ORIGIN = 'https://fixture.example'
const PAGE = 'page'
const principal = integrationPrincipal(ORIGIN, PAGE)!
const VAULT = 'fixture-credentials.json'

/** A packet whose listing carries a folder, a vault value and a file to a page of its own, and says nothing of any real package. */
const PACKET: PacketListing = {
  name: 'fixture',
  address: ORIGIN,
  ids: [PAGE],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [
    { file: 'earlier-data', to: PAGE, state: 'earlier-data-move.json' },
    { file: 'settings/one.json', to: PAGE },
    { secret: `${VAULT}#the-key`, to: PAGE, encoding: 'hex' },
    { file: 'elsewhere', to: 'another' }
  ]
}
const broker = (): undefined => undefined
const live = { secrets: { encrypt: async (_principal: string, plain: Uint8Array) => plain.map((byte) => byte ^ 0x5a), decrypt: async (_principal: string, sealed: Uint8Array) => sealed.map((byte) => byte ^ 0x5a) } } as unknown as ReturnType<Parameters<typeof lendCarries>[0]['broker']>

let folder: string | undefined
afterEach(() => {
  clearHostOffers()
  setProblemNoter(() => undefined)
  if (folder !== undefined) rmSync(folder, { recursive: true, force: true })
  folder = undefined
})

function profile (): string {
  folder = mkdtempSync(join(tmpdir(), 'orivon-install-carries-'))
  mkdirSync(join(folder, 'earlier-data'), { recursive: true })
  writeFileSync(join(folder, 'earlier-data', 'blocks.db'), 'blocks')
  mkdirSync(join(folder, 'settings'), { recursive: true })
  writeFileSync(join(folder, 'settings', 'one.json'), '{"a":1}')
  return folder
}

describe('lending what a packet says its page takes over', () => {
  it('lends one offer to the principal of each declaration a carry goes to, and to no other', () => {
    lendCarries({ folder: '/profile', isPrivate: false, broker, packets: [PACKET] })
    expect(hostOfferOf(principal)).toBeTypeOf('function')
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'another')!)).toBeTypeOf('function')
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'third')!)).toBeUndefined()
  })

  it('moves nothing in a private session, and nothing without a profile folder', () => {
    lendCarries({ folder: '/profile', isPrivate: true, broker, packets: [PACKET] })
    lendCarries({ folder: undefined, isPrivate: false, broker, packets: [PACKET] })
    expect(hostOfferOf(principal)).toBeUndefined()
  })

  it('lends no carry whose path or vault name the door would refuse', () => {
    const odd: PacketListing = { ...PACKET, carries: [{ file: '../outside', to: PAGE }, { file: '/absolute', to: PAGE }, { secret: 'not-a-vault', to: PAGE }, { secret: 'a/b.json#x', to: PAGE }] }
    lendCarries({ folder: '/profile', isPrivate: false, broker, packets: [odd] })
    expect(hostOfferOf(principal)).toBeUndefined()
  })

  it('lends the folder under its own path, the file beside it, and the sealed value under the name the listing wrote, once the browser can seal', async () => {
    const dir = profile()
    expect(await createCredentialVault({ path: join(dir, VAULT), storage: createFakeKeyring() }).put('the-key', 'ab'.repeat(24))).toBe(true)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    let ready: typeof live
    lendCarries({ folder: dir, isPrivate: false, broker: () => ready, packets: [PACKET] })
    const make = hostOfferOf(principal)!
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(noted).toEqual([{ area: CARRY_AREA, code: 'waiting', summary: WAITING_WORDS }])
    ready = live
    const offer = await make()
    expect(offer).toMatchObject({ offered: { files: [{ path: 'earlier-data/blocks.db', size: 6 }, { path: 'settings/one.json', size: 7 }] } })
    expect(Object.keys((offer as { offered: { values: object } }).offered.values)).toEqual([`${VAULT}#the-key`])
  })

  it('reports a copy the page could not finish in fixed words and a closed code, records nothing, and lends the same again', async () => {
    const dir = profile()
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    const make = hostOfferOf(principal)!
    const offer = await make()
    await (offer as { imported: (said: { ok: false }) => Promise<void> }).imported({ ok: false })
    // The fixture's page takes over two moves (two state files), and each reports the word it was told: once each.
    expect(noted).toEqual([{ area: CARRY_AREA, code: 'page-did-not-import', summary: HELD_WORDS }, { area: CARRY_AREA, code: 'page-did-not-import', summary: HELD_WORDS }])
    expect(HELD_WORDS).not.toMatch(/\/|\\|[0-9a-f]{32}/)
    expect(await make()).toMatchObject({ offered: { files: [{ path: 'earlier-data/blocks.db', size: 6 }, { path: 'settings/one.json', size: 7 }] } })
  })

  it('keeps a part the page left to the next start when its word lists the files of another part lent beside it, and refuses a word that lists some of a part\'s files and not all', async () => {
    const dir = profile()
    writeFileSync(join(dir, 'earlier-data', 'second.db'), 'two')
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    const make = hostOfferOf(principal)!
    const { existsSync } = await import('node:fs')
    type Said = { ok: true, files: Array<{ path: string, size: number }> }
    const offer = await make() as unknown as { offered: { files: Array<{ path: string, size: number }> }, imported: (said: Said) => Promise<void> }
    // The page took the settings part and left the folder part: the folder part is taken as the page's "not now", no error, and the settings part is let go as moved.
    await offer.imported({ ok: true, files: offer.offered.files.filter((file) => file.path.startsWith('settings/')) })
    expect(existsSync(join(dir, 'settings', 'one.json'))).toBe(false)
    expect(existsSync(join(dir, 'earlier-data', 'blocks.db'))).toBe(true)
    expect(noted).toEqual([{ area: CARRY_AREA, code: 'page-did-not-import', summary: HELD_WORDS }])
    // The next start lends the folder part again, and a word that lists only some of its files is the page holding other files than were lent.
    const again = await make() as unknown as { offered: { files: Array<{ path: string, size: number }> }, imported: (said: Said) => Promise<void> }
    expect(again.offered.files.map((file) => file.path).sort()).toEqual(['earlier-data/blocks.db', 'earlier-data/second.db'])
    await expect(again.imported({ ok: true, files: again.offered.files.slice(0, 1) })).rejects.toThrow()
    expect(existsSync(join(dir, 'earlier-data', 'blocks.db'))).toBe(true)
  })

  it('removes the folder, the file and the vault entry only after the page says it holds every file, and records the move in the state the listing named', async () => {
    const dir = profile()
    const vault = createCredentialVault({ path: join(dir, VAULT), storage: createFakeKeyring() })
    expect(await vault.put('the-key', 'ab'.repeat(24))).toBe(true)
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    const offer = await hostOfferOf(principal)!() as unknown as { offered: { files: Array<{ path: string, size: number }> }, imported: (said: unknown) => Promise<void> }
    const { existsSync, readFileSync } = await import('node:fs')
    await offer.imported({ ok: true, files: offer.offered.files })
    expect(existsSync(join(dir, 'earlier-data'))).toBe(false)
    expect(existsSync(join(dir, 'settings', 'one.json'))).toBe(false)
    expect(existsSync(join(dir, VAULT))).toBe(false)
    expect(JSON.parse(readFileSync(join(dir, 'earlier-data-move.json'), 'utf8'))).toEqual({ state: 'done' })
    expect(await hostOfferOf(principal)!()).toBeUndefined()
  })

  it('refuses the whole move, leaving every file, when a vault file cannot be read: a secret that cannot be found is never taken for none', async () => {
    const dir = profile()
    writeFileSync(join(dir, VAULT), 'not json')
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    expect(await hostOfferOf(principal)!()).toEqual({ failed: 'key-file-unreadable' })
  })

  it('owes nothing for a readable vault that does not hold the value, and offers the files beside it', async () => {
    const dir = profile()
    writeFileSync(join(dir, VAULT), '{"version":1,"secrets":{}}')
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    const offer = await hostOfferOf(principal)!()
    expect((offer as { offered: { values: object } }).offered.values).toEqual({})
  })

  it('never offers a value that is not hex when the listing says it is', async () => {
    const dir = profile()
    expect(await createCredentialVault({ path: join(dir, VAULT), storage: createFakeKeyring() }).put('the-key', 'not hex')).toBe(true)
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    expect(await hostOfferOf(principal)!()).toEqual({ failed: 'key-unusable' })
  })

  it('keeps the moves of one declaration apart by their state files: one already done does not skip the other', async () => {
    const dir = profile()
    writeFileSync(join(dir, 'earlier-data-move.json'), JSON.stringify({ state: 'done' }))
    lendCarries({ folder: dir, isPrivate: false, broker: () => live, packets: [PACKET] })
    const offer = await hostOfferOf(principal)!()
    expect(offer).toMatchObject({ offered: { files: [{ path: 'settings/one.json', size: 7 }] } })
  })
})

/** A packet that carries two settings of an earlier build's file to a page, in a move of their own, and says nothing of any real package. */
const SETTINGS_PACKET: PacketListing = {
  name: 'fixture',
  address: ORIGIN,
  ids: [PAGE],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [
    { file: 'earlier-data', to: PAGE, state: 'earlier-data-move.json' },
    { setting: 'earlier.switch', to: PAGE, state: 'earlier-settings-move.json' },
    { setting: 'earlier.text', to: PAGE, state: 'earlier-settings-move.json' }
  ]
}

/** The browser's settings file as the door reads it: the keys an earlier build wrote, which the settings no longer hold. */
function fileHolding (initial: Record<string, unknown>, loaded = true): RetiredSettingsPort & { readonly held: Map<string, unknown>, readonly dropped: string[], load: () => void } {
  const held = new Map(Object.entries(initial))
  const dropped: string[] = []
  let ready = loaded
  return { held, dropped, load: () => { ready = true }, retiredValue: (key) => held.get(key), dropRetired: (key) => { dropped.push(key); held.delete(key) }, isLoaded: () => ready }
}

type Lent = { offered: { files: unknown[], values: Record<string, string> }, imported: (said: unknown) => Promise<void> }

describe('lending the settings a packet says its page takes over', () => {
  it('lends the value of no key a setting of this build is, none the registry keeps, and none two carries name: the person\'s own choice reaches no page', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const odd: PacketListing = { ...SETTINGS_PACKET, carries: [
      { setting: 'network.tunnel.everywhere', to: PAGE },
      { setting: 'web3.loadOrder', to: PAGE },
      { setting: 'earlier.twice', to: PAGE },
      { setting: 'earlier.twice', to: 'another' },
      { from: 'row', declaration: PAGE, record: 'fixture', setting: { key: 'earlier.switch', when: true, mode: 'off' } },
      { setting: 'earlier.switch', to: PAGE }
    ] }
    const settings = fileHolding({ 'network.tunnel.everywhere': true, 'web3.loadOrder': '[]', 'earlier.twice': 1, 'earlier.switch': false })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [odd], settings })
    expect(hostOfferOf(principal)).toBeUndefined()
    expect(hostOfferOf(integrationPrincipal(ORIGIN, 'another')!)).toBeUndefined()
    expect(settings.dropped).toEqual([])
  })

  it('offers each value the settings file holds as the JSON text of what it holds, under the key the earlier build wrote, with no file to list', async () => {
    const dir = profile()
    const settings = fileHolding({ 'earlier.switch': false, 'earlier.text': '/ip4/203.0.113.9/tcp/4001', 'unlisted.key': true })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    const offer = await hostOfferOf(principal)!() as unknown as Lent
    expect(offer.offered.values).toEqual({ 'earlier.switch': 'false', 'earlier.text': '"/ip4/203.0.113.9/tcp/4001"' })
    expect(offer.offered.files.map((file) => (file as { path: string }).path).sort()).toEqual(['earlier-data/blocks.db'])
  })

  it('offers a setting the file holds none of to nobody, and records nothing: a default is never carried', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const settings = fileHolding({ 'unlisted.key': true })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    expect(await hostOfferOf(principal)!()).toBeUndefined()
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(dir, 'earlier-settings-move.json'))).toBe(false)
    expect(settings.dropped).toEqual([])
  })

  it('takes the setting out of the file only after the page says it holds what it was offered, and offers the same again until then', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const settings = fileHolding({ 'earlier.switch': false })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    const make = hostOfferOf(principal)!
    const first = await make() as unknown as Lent
    expect(settings.dropped, 'nothing is taken out before the page speaks').toEqual([])
    await first.imported({ ok: false })
    expect(noted).toEqual([{ area: CARRY_AREA, code: 'page-did-not-import', summary: HELD_WORDS }])
    expect(settings.dropped, 'a page that took nothing leaves the setting where it is').toEqual([])
    const again = await make() as unknown as Lent
    expect(again.offered.values).toEqual({ 'earlier.switch': 'false' })
    await again.imported({ ok: true, files: [] })
    expect(settings.dropped, 'each key the listing names is taken out, once').toEqual(['earlier.switch', 'earlier.text'])
    expect(await make()).toBeUndefined()
  })

  it('never carries twice: a key that comes back into the file after the move was done is not offered again', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const settings = fileHolding({ 'earlier.text': 'x' })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    const make = hostOfferOf(principal)!
    await ((await make()) as unknown as Lent).imported({ ok: true, files: [] })
    settings.held.set('earlier.text', 'again')
    expect(await make()).toBeUndefined()
    expect(settings.held.get('earlier.text'), 'the file is left as it is').toBe('again')
  })

  it('answers "not ready" until the settings file is read, recording nothing, and offers the value once it is', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const settings = fileHolding({ 'earlier.switch': false }, false)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return 'note' })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    const make = hostOfferOf(principal)!
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(await make()).toBe(OFFER_NOT_READY)
    expect(noted).toEqual([{ area: CARRY_AREA, code: 'waiting', summary: WAITING_WORDS }])
    const { existsSync } = await import('node:fs')
    expect(existsSync(join(dir, 'earlier-settings-move.json'))).toBe(false)
    settings.load()
    expect((await make() as unknown as Lent).offered.values).toEqual({ 'earlier.switch': 'false' })
  })

  it('moves nothing in a private session, and lends nothing without the settings file', async () => {
    const settings = fileHolding({ 'earlier.switch': false })
    lendCarries({ folder: '/profile', isPrivate: true, broker, packets: [SETTINGS_PACKET], settings })
    expect(hostOfferOf(principal)).toBeUndefined()
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET] })
    expect(hostOfferOf(principal), 'the files move has nothing left, and the settings move has no file to read').toBeTypeOf('function')
    expect(await hostOfferOf(principal)!()).toBeUndefined()
  })

  it('keeps the settings move apart from the files move by its state file: a profile whose files were carried before still gets the settings', async () => {
    const dir = profile()
    writeFileSync(join(dir, 'earlier-data-move.json'), JSON.stringify({ state: 'done' }))
    const settings = fileHolding({ 'earlier.switch': false })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    expect((await hostOfferOf(principal)!() as unknown as Lent).offered.values).toEqual({ 'earlier.switch': 'false' })
  })

  it('offers no value a page could not take, and lets it go: an object, a list, null and a text too long are no setting', async () => {
    const dir = profile()
    rmSync(join(dir, 'earlier-data'), { recursive: true })
    const settings = fileHolding({ 'earlier.switch': { nested: true }, 'earlier.text': 'x'.repeat(5000) })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    expect(await hostOfferOf(principal)!()).toBeUndefined()
    expect(settings.dropped.sort()).toEqual(['earlier.switch', 'earlier.text'])
  })

  it('lends the settings beside the files of another move to the same page, as one offer, and hears the page\'s word for the files and the settings apart', async () => {
    const dir = profile()
    const settings = fileHolding({ 'earlier.switch': false })
    lendCarries({ folder: dir, isPrivate: false, broker, packets: [SETTINGS_PACKET], settings })
    const offer = await hostOfferOf(principal)!() as unknown as Lent
    expect(offer.offered.files).toHaveLength(1)
    expect(offer.offered.values).toEqual({ 'earlier.switch': 'false' })
    const { existsSync } = await import('node:fs')
    await offer.imported({ ok: true, files: offer.offered.files })
    expect(existsSync(join(dir, 'earlier-data'))).toBe(false)
    expect(settings.dropped).toEqual(['earlier.switch', 'earlier.text'])
  })
})

describe('a word the browser cannot write down', () => {
  const deps = (dir: string, files: readonly string[], keys: readonly string[], forgotten: string[]): Parameters<typeof carryOffer>[0] => ({
    folder: dir,
    files,
    secrets: [],
    settings: { keys, read: () => true, forget: (key) => { forgotten.push(key) }, ready: () => true },
    // A state file in a folder that is not there: it reads as not yet written, and every write of it fails.
    state: 'absent/state.json',
    vault: () => { throw new Error('no vault is opened') },
    seal: async (plain) => plain,
    open: async (sealed) => sealed,
    note: () => undefined,
    say: () => undefined,
    refuse: () => undefined,
    held: () => undefined,
    apart: () => {}, waiting: () => undefined
  })
  const offerOf = async (made: Parameters<typeof carryOffer>[0]): Promise<Exclude<Awaited<ReturnType<ReturnType<typeof carryOffer>>>, undefined>> => (await carryOffer(made)())!

  it('is refused when files were lent, which stay where they are', async () => {
    const dir = profile()
    const offer = await offerOf(deps(dir, ['earlier-data'], [], []))
    if (typeof offer === 'string' || 'failed' in offer) throw new Error('no offer')
    await expect(offer.imported({ ok: true, files: offer.offered.files })).rejects.toThrow()
    expect(existsSync(join(dir, 'earlier-data', 'blocks.db'))).toBe(true)
  })

  it('is taken when only settings were lent, which are offered again', async () => {
    const forgotten: string[] = []
    const offer = await offerOf(deps(profile(), [], ['a.switch'], forgotten))
    if (typeof offer === 'string' || 'failed' in offer) throw new Error('no offer')
    await offer.imported({ ok: true, files: [] })
    expect(forgotten).toEqual([])
  })
})
