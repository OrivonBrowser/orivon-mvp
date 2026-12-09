import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { OFFER_NOT_READY } from '../../../integrations/host-offer-wire.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createFakeKeyring } from '../../passwords/dev-password-storage.js'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { createCredentialVault } from '../../standards/model-providers/credential-vault.js'
import { CARRY_AREA, HELD_WORDS, WAITING_WORDS } from '../carry-offer.js'
import { clearHostOffers, hostOfferOf } from '../host-offer-hook.js'
import { lendCarries } from '../install-carries.js'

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
