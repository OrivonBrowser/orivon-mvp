import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import type { Imported } from '../../../../integrations/host-offer-wire.js'
import type { HostOffer } from '../../../../main/integration-host/host-offer.js'
import { SiteIds, siteIdOf } from '../../../../main/verifier/site-ids.js'
import { KEYED_CARRY_PATH, KEYED_CARRY_STATE, KEYED_PRINCIPALS_FILE } from '../../keyed-principals-file.js'
import { KEYED_CARRY_FAILED, KEYED_NOT_KEPT, keyedCarryOffer } from '../keyed-principals-carry.js'

const SALT = 'ab'.repeat(32)
const GARDEN = 'https://garden.example'
const SHOP = 'https://shop.example'
const WIDGET = integrationPrincipal(GARDEN, 'widget') ?? ''
const NODE = integrationPrincipal('https://node.example', 'node') ?? ''

let folder = ''
let ids: SiteIds
const folders: string[] = []
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-keyed-'))
  folders.push(folder)
  ids = new SiteIds(join(folder, 'verifier'), () => SALT, () => {})
})
afterEach(() => {
  for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
})

const earlier = (): string => join(folder, KEYED_PRINCIPALS_FILE)
const writeEarlier = (principals: unknown[], owed: unknown[] = [], rest: Record<string, unknown> = {}): void => { writeFileSync(earlier(), JSON.stringify({ ...rest, version: 1, principals, owed })) }
const stateOf = (): unknown => JSON.parse(readFileSync(join(folder, KEYED_CARRY_STATE), 'utf8'))
/** What an earlier build's keys sit under: the id of the principal at generation 0 in the shared profile. */
const scopeOf = (principal: string, generation = 0): string => siteIdOf(SALT, principal, generation)

function offerOf () {
  const said: string[] = []
  const refused: string[] = []
  const asked: Array<readonly string[]> = []
  const make = keyedCarryOffer({ folder, idsOf: (principals) => { asked.push(principals); return ids.handEvery(NODE, principals) }, say: (line) => { said.push(line) }, refuse: (why) => { refused.push(why) } })
  return { make, said, refused, asked }
}
const text = async (offer: HostOffer): Promise<string> => await new Response(await offer.read(KEYED_CARRY_PATH)).text()
const confirm = (offer: HostOffer, size?: number): Imported => ({ ok: true, files: [{ path: KEYED_CARRY_PATH, size: size ?? offer.offered.files[0]?.size ?? -1 }] })

describe('the browser moving who made a lasting address into the node\'s page', () => {
  it('records every id of every principal for the page, so the Delete of a site that made an address tells it, and removes a file that owes nothing', async () => {
    writeEarlier([GARDEN, SHOP, WIDGET])
    const { make, said } = offerOf()
    expect(await make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(said.join('\n')).toContain('3 principals')
    // The id the keys sit under is among those recorded: the Delete of the garden ends it and owes it to the page.
    const restarted = new SiteIds(join(folder, 'verifier'), () => SALT, () => {})
    restarted.end(GARDEN, undefined)
    expect(restarted.owedTo(NODE)).toContain(scopeOf(GARDEN))
    expect(restarted.owedTo(NODE)).toHaveLength(1)
    // An integration's keys are under its own id: its removal owes the page that one.
    restarted.endOwn(WIDGET)
    expect(restarted.owedTo(NODE)).toContain(scopeOf(WIDGET))
    expect(await make()).toBeUndefined()
  })

  it('offers the ids of the principals a Delete asked to remove and could not, at every generation they have had, and nothing yet changes', async () => {
    ids.end(GARDEN, undefined)
    writeEarlier([GARDEN, SHOP], [GARDEN])
    const offer = await offerOf().make() as HostOffer
    const ended = (JSON.parse(await text(offer)) as { v: number, ended: string[] }).ended
    expect(JSON.parse(await text(offer))).toMatchObject({ v: 1 })
    expect(ended).toContain(scopeOf(GARDEN, 0))
    expect(ended).toContain(scopeOf(GARDEN, 1))
    expect(ended).not.toContain(scopeOf(SHOP))
    expect(offer.offered).toEqual({ files: [{ path: KEYED_CARRY_PATH, size: new TextEncoder().encode(await text(offer)).length }], values: {} })
    expect(await offer.read('other.json')).toBeUndefined()
    expect(existsSync(earlier())).toBe(true)
    expect(existsSync(join(folder, KEYED_CARRY_STATE))).toBe(false)
  })

  it('removes the earlier file only once the page says it wrote the ids down at their size, then offers nothing', async () => {
    writeEarlier([GARDEN], [GARDEN], { future: 'member' })
    const { make, said } = offerOf()
    const offer = await make() as HostOffer
    await offer.imported(confirm(offer))
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
    expect(said.join('\n')).toContain('ids a Delete owed were moved')
    expect(await make()).toBeUndefined()
  })

  it('leaves the file, and says so for the report, when the page kept nothing, kept another file or kept it at another size', async () => {
    writeEarlier([GARDEN], [GARDEN])
    const { make, refused } = offerOf()
    const offer = await make() as HostOffer
    for (const word of [{ ok: false } as Imported, { ok: true, files: [] } as Imported, { ok: true, files: [{ path: 'other.json', size: offer.offered.files[0]?.size ?? 0 }] } as Imported, confirm(offer, 1)]) {
      await offer.imported(word)
    }
    expect(refused).toEqual([KEYED_NOT_KEPT, KEYED_NOT_KEPT, KEYED_NOT_KEPT, KEYED_NOT_KEPT])
    expect(existsSync(earlier())).toBe(true)
    expect(existsSync(join(folder, KEYED_CARRY_STATE))).toBe(false)
    expect(await offerOf().make()).toBeDefined()
  })

  it('finishes a move the browser was cut short in, once the page held the ids: the file goes and nothing is offered again', async () => {
    writeEarlier([GARDEN], [GARDEN])
    writeFileSync(join(folder, KEYED_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
    expect(stateOf()).toEqual({ state: 'done' })
  })

  it('counts a principal owed only when it is listed, ignores what this build cannot name, and hands the ids of the named ones in the file\'s order', async () => {
    writeEarlier([SHOP, 'not a principal', 7, GARDEN], [GARDEN, 'stranger', 4])
    const { make, asked } = offerOf()
    const offer = await make() as HostOffer
    expect(asked).toEqual([[SHOP, GARDEN]])
    expect((JSON.parse(await text(offer)) as { ended: string[] }).ended).toContain(scopeOf(GARDEN))
    expect((JSON.parse(await text(offer)) as { ended: string[] }).ended).not.toContain(scopeOf(SHOP))
  })

  it('offers nothing, and touches nothing, when there is no earlier file or it is no file this build wrote', async () => {
    expect(await offerOf().make()).toBeUndefined()
    for (const bytes of ['not json', JSON.stringify({ version: 2, principals: [] }), JSON.stringify({ version: 1 }), JSON.stringify([])]) {
      writeFileSync(earlier(), bytes)
      expect(await offerOf().make()).toBeUndefined()
      expect(readFileSync(earlier(), 'utf8')).toBe(bytes)
    }
    expect(existsSync(join(folder, KEYED_CARRY_STATE))).toBe(false)
  })

  it('never offers when a state file of a done move is there, or one it cannot read', async () => {
    writeEarlier([GARDEN], [GARDEN])
    writeFileSync(join(folder, KEYED_CARRY_STATE), 'garbage')
    expect(await offerOf().make()).toBeUndefined()
    writeFileSync(join(folder, KEYED_CARRY_STATE), JSON.stringify({ state: 'done' }))
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(true)
  })
})

describe('a move of who made a lasting address that the browser cannot make', () => {
  it('answers no offer, notes it, and leaves the file, when the ids cannot be recorded; the next start tries again', async () => {
    writeEarlier([GARDEN], [GARDEN])
    const said: string[] = []
    const refused: string[] = []
    const broken = keyedCarryOffer({ folder, idsOf: () => { throw new Error('the file of site ids cannot be read') }, say: (line) => { said.push(line) }, refuse: (why) => { refused.push(why) } })
    expect(await broken()).toBeUndefined()
    expect(refused).toEqual([KEYED_CARRY_FAILED])
    expect(said).toHaveLength(1)
    expect(existsSync(earlier())).toBe(true)
    expect(await offerOf().make()).toBeDefined()
  })

  it('never rejects with the page\'s word, and notes it, when the state cannot be written once the page holds the ids; the earlier file stays', async () => {
    writeEarlier([GARDEN], [GARDEN])
    const { make, refused } = offerOf()
    const offer = await make() as HostOffer
    mkdirSync(join(folder, KEYED_CARRY_STATE))
    await expect(offer.imported(confirm(offer))).resolves.toBeUndefined()
    expect(refused).toEqual([KEYED_CARRY_FAILED])
    expect(existsSync(earlier())).toBe(true)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('answers no offer, notes it, and finishes at the next start, when the removal of a file the page already holds the ids of throws', async () => {
    writeEarlier([GARDEN], [GARDEN])
    writeFileSync(join(folder, KEYED_CARRY_STATE), JSON.stringify({ state: 'imported' }))
    chmodSync(folder, 0o500)
    try {
      const { make, refused } = offerOf()
      expect(await make()).toBeUndefined()
      expect(refused).toEqual([KEYED_CARRY_FAILED])
    } finally {
      chmodSync(folder, 0o700)
    }
    expect(existsSync(earlier())).toBe(true)
    expect(await offerOf().make()).toBeUndefined()
    expect(existsSync(earlier())).toBe(false)
  })
})
