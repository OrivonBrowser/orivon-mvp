import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Imported } from '../../../../integrations/host-offer-wire.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { SiteIds, siteIdOf } from '../../../../main/verifier/site-ids.js'
import { KEPT_NAMES_CARRY_PATH, KEPT_NAMES_CARRY_STATE, KEPT_NAMES_FILE } from '../../kept-names-file.js'
import { KEPT_NAMES_CARRY_FAILED, keptNamesCarryOffer } from '../kept-names-carry.js'

const SALT = 'ab'.repeat(32)
const GARDEN = 'https://garden.example'
const SHOP = 'https://shop.example'
const STRANGER = 'https://stranger.example'

let folder = ''
let ids: SiteIds
const folders: string[] = []
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-kept-names-'))
  folders.push(folder)
  ids = new SiteIds(folder, () => SALT, () => {})
})
afterEach(() => {
  for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
})

/** The scope an earlier version kept a site's names under is the id of generation 0, as the id function makes it. */
const earlierSite = (principal: string): string => siteIdOf(SALT, principal, 0)
const entry = (principal: string, name: string, every = 3600): { site: string, name: string, record: string, every: number } => ({ site: earlierSite(principal), name, record: `record-of-${name}`, every })
const writeEarlier = (held: unknown[], rest: Record<string, unknown> = {}): void => { writeFileSync(join(folder, KEPT_NAMES_FILE), JSON.stringify({ ...rest, version: 1, held })) }
const earlierNames = (): string[] => (JSON.parse(readFileSync(join(folder, KEPT_NAMES_FILE), 'utf8')) as { held: Array<{ name: string }> }).held.map((one) => one.name)
const stateOf = (): unknown => JSON.parse(readFileSync(join(folder, KEPT_NAMES_CARRY_STATE), 'utf8'))
// The id a call for the principal is handed now, named as the browser names it: `idOf` records it for no host, `siteIdOf` for the page's host, and `recorded` lists the principals it was asked for.
const owners = (known: readonly string[], recorded: string[] = []) => {
  const idOf = (principal: string): string | undefined => known.includes(principal) ? siteIdOf(SALT, principal, ids.generationOf(principal)) : undefined
  return { principals: async () => known, idOf, siteIdOf: (principal: string) => { recorded.push(principal); return idOf(principal) } }
}

function offerOf (known: readonly string[] = [GARDEN, SHOP]) {
  const said: string[] = []
  const refused: string[] = []
  const recorded: string[] = []
  const make = keptNamesCarryOffer({ folder, ...owners(known, recorded), say: (line) => { said.push(line) }, refuse: (why) => { refused.push(why) } })
  return { make, said, refused, recorded }
}
async function text (offer: HostOffer): Promise<string> {
  const stream = await offer.read(KEPT_NAMES_CARRY_PATH)
  return await new Response(stream).text()
}
const confirm = (offer: HostOffer, size?: number): Imported => ({ ok: true, files: [{ path: KEPT_NAMES_CARRY_PATH, size: size ?? offer.offered.files[0]?.size ?? -1 }] })

describe('the browser moving the names sites kept put again into the node\'s page', () => {
  it('offers the names of the ids the browser carries now, each under that id, and leaves those of an id nobody carries', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(SHOP, 'k51two', 7200), entry(STRANGER, 'k51three')])
    const { make } = offerOf()
    const offer = await make() as HostOffer
    expect(offer.offered.files).toEqual([{ path: KEPT_NAMES_CARRY_PATH, size: new TextEncoder().encode(await text(offer)).length }])
    expect(JSON.parse(await text(offer))).toEqual({ v: 1, held: [
      { site: siteIdOf(SALT, GARDEN, 0), name: 'k51one', record: 'record-of-k51one', every: 3600 },
      { site: siteIdOf(SALT, SHOP, 0), name: 'k51two', record: 'record-of-k51two', every: 7200 }
    ] })
    expect(earlierNames()).toEqual(['k51one', 'k51two', 'k51three'])
  })

  it('takes the carried names out of the earlier file once the page says it holds them, keeps the rest and the members it does not know, and records the end', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(STRANGER, 'k51three')], { future: 'kept' })
    const { make, said } = offerOf()
    const offer = await make() as HostOffer
    await offer.imported(confirm(offer))
    expect(earlierNames()).toEqual(['k51three'])
    expect(JSON.parse(readFileSync(join(folder, KEPT_NAMES_FILE), 'utf8'))).toMatchObject({ future: 'kept', version: 1 })
    expect(stateOf()).toEqual({ state: 'done' })
    expect(said.join('\n')).toContain('1 kept names were moved')
    // Nothing is offered once it is done.
    expect(await make()).toBeUndefined()
  })

  it('removes the earlier file when every name in it was carried', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(SHOP, 'k51two')])
    const offer = await offerOf().make() as HostOffer
    await offer.imported(confirm(offer))
    expect(existsSync(join(folder, KEPT_NAMES_FILE))).toBe(false)
  })

  it('leaves everything where it is, and offers it again at the next start, when the page did not keep what it was offered', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    const { make, refused, said } = offerOf()
    const offer = await make() as HostOffer
    for (const word of [{ ok: false } as Imported, confirm(offer, 1), { ok: true, files: [] } as Imported, { ok: true, files: [{ path: 'other.json', size: offer.offered.files[0]?.size ?? 0 }] } as Imported]) {
      await offer.imported(word)
    }
    expect(earlierNames()).toEqual(['k51one'])
    expect(existsSync(join(folder, KEPT_NAMES_CARRY_STATE))).toBe(false)
    expect(refused).toEqual(['kept-names-not-kept', 'kept-names-not-kept', 'kept-names-not-kept', 'kept-names-not-kept'])
    expect(said).toHaveLength(4)
    expect(await make()).toBeDefined()
  })

  it('finishes a move the browser was cut short in, once the page held the names: they are taken out of the file and nothing is offered again', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(STRANGER, 'k51three')])
    writeFileSync(join(folder, KEPT_NAMES_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    const { make } = offerOf()
    expect(await make()).toBeUndefined()
    expect(earlierNames()).toEqual(['k51three'])
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('does not carry the names of a site whose id moved on: a Delete ended the id the earlier file names', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(SHOP, 'k51two')])
    ids.end(GARDEN)
    const offer = await offerOf().make() as HostOffer
    expect((JSON.parse(await text(offer)) as { held: Array<{ name: string }> }).held.map((one) => one.name)).toEqual(['k51two'])
    expect(siteIdOf(SALT, GARDEN, ids.generationOf(GARDEN))).not.toBe(earlierSite(GARDEN))
  })

  it('offers nothing, and touches nothing, when there is no earlier file, it is no file this build wrote, or no site it names is known', async () => {
    expect(await offerOf().make()).toBeUndefined()
    for (const bytes of ['not json', JSON.stringify({ version: 2, held: [] }), JSON.stringify({ version: 1, held: [{ site: 4 }] }), JSON.stringify([])]) {
      writeFileSync(join(folder, KEPT_NAMES_FILE), bytes)
      expect(await offerOf().make()).toBeUndefined()
      expect(readFileSync(join(folder, KEPT_NAMES_FILE), 'utf8')).toBe(bytes)
    }
    writeEarlier([entry(STRANGER, 'k51three')])
    expect(await offerOf().make()).toBeUndefined()
    expect(earlierNames()).toEqual(['k51three'])
    expect(existsSync(join(folder, KEPT_NAMES_CARRY_STATE))).toBe(false)
  })

  it('never offers when a state file of a done move is there, or one it cannot read', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    writeFileSync(join(folder, KEPT_NAMES_CARRY_STATE), 'garbage')
    expect(await offerOf().make()).toBeUndefined()
    writeFileSync(join(folder, KEPT_NAMES_CARRY_STATE), JSON.stringify({ state: 'done' }))
    expect(await offerOf().make()).toBeUndefined()
    expect(earlierNames()).toEqual(['k51one'])
  })
})

describe('the move of names, kept apart from what changes while it runs', () => {
  it('removes at the end only the names the page was offered, whoever became known or lost an id since', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(SHOP, 'k51two')])
    const { make } = offerOf()
    const offer = await make() as HostOffer
    expect((JSON.parse(await text(offer)) as { held: unknown[] }).held).toHaveLength(2)
    // The page holds them and the browser quits before the file is cleaned; the person then deletes the garden's site, whose id moves on.
    writeFileSync(join(folder, KEPT_NAMES_CARRY_STATE), JSON.stringify({ state: 'imported', carried: [`${earlierSite(GARDEN)}\0k51one`] }))
    ids.end(SHOP)
    expect(await offerOf().make()).toBeUndefined()
    expect(earlierNames()).toEqual(['k51two'])
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('writes the names it offered beside the word that the page has them', async () => {
    writeEarlier([entry(GARDEN, 'k51one'), entry(STRANGER, 'k51three')])
    const offer = await offerOf().make() as HostOffer
    await offer.imported(confirm(offer))
    expect(earlierNames()).toEqual(['k51three'])
  })

  it('records an id for the page only for a site that has a name to carry', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    const { make, recorded } = offerOf([GARDEN, SHOP, STRANGER])
    expect(await make()).toBeDefined()
    expect(recorded).toEqual([GARDEN])
    rmSync(join(folder, KEPT_NAMES_FILE))
    const none = offerOf([GARDEN, SHOP])
    expect(await none.make()).toBeUndefined()
    writeEarlier([entry(STRANGER, 'k51three')])
    expect(await none.make()).toBeUndefined()
    expect(none.recorded).toEqual([])
  })

  it('answers no offer, notes it, and leaves the file, when the browser cannot name its principals; the next start tries again', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    const said: string[] = []
    const refused: string[] = []
    const broken = keptNamesCarryOffer({ folder, ...owners([GARDEN]), principals: async () => { throw new Error('the list could not be read') }, say: (line) => { said.push(line) }, refuse: (why) => { refused.push(why) } })
    expect(await broken()).toBeUndefined()
    expect(refused).toEqual([KEPT_NAMES_CARRY_FAILED])
    expect(said).toHaveLength(1)
    expect(earlierNames()).toEqual(['k51one'])
    expect(await offerOf().make()).toBeDefined()
  })

  it('never rejects with the page\'s word, and notes it, when the state cannot be written once the page holds the names; the earlier file stays', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    const { make, refused } = offerOf()
    const offer = await make() as HostOffer
    mkdirSync(join(folder, KEPT_NAMES_CARRY_STATE))
    await expect(offer.imported(confirm(offer))).resolves.toBeUndefined()
    expect(refused).toEqual([KEPT_NAMES_CARRY_FAILED])
    expect(earlierNames()).toEqual(['k51one'])
  })

  it('offers nothing, notes nothing and touches nothing when the earlier file is no file', async () => {
    writeEarlier([entry(GARDEN, 'k51one')])
    rmSync(join(folder, KEPT_NAMES_FILE))
    mkdirSync(join(folder, KEPT_NAMES_FILE))
    const { make, refused } = offerOf()
    expect(await make()).toBeUndefined()
    expect(refused).toEqual([])
  })
})
