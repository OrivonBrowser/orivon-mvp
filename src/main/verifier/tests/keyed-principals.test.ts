import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { KEYED_PRINCIPALS_FILE, KeyedPrincipals, MAX_KEYED_PER_SITE, MAX_KEYED_PRINCIPALS } from '../keyed-principals.js'
import { VerifierStore } from '../verifier-store.js'

const SITE = 'https://garden.example'
const INTEGRATION = 'integration:https://garden.example#feed'
const OTHER = 'https://other.example'
const dirs: string[] = []

function fresh (): { dir: string, keyed: KeyedPrincipals, file: string, log: string[] } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-keyed-')), 'verifier')
  dirs.push(dir)
  const log: string[] = []
  return { dir, keyed: new KeyedPrincipals(dir, (line) => { log.push(line) }), file: join(dir, KEYED_PRINCIPALS_FILE), log }
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

/** Makes every write of the record fail on any system: the temporary file it is written through is where a folder already is. */
function breakWrites (file: string): void {
  mkdirSync(join(file, '..'), { recursive: true })
  mkdirSync(`${file}.${String(process.pid)}.tmp`)
}
function mendWrites (file: string): void { rmSync(`${file}.${String(process.pid)}.tmp`, { recursive: true, force: true }) }

describe('the principals that made a key', () => {
  it('records a site and an integration, and lists those of one origin and no other', () => {
    const { keyed } = fresh()
    keyed.note(SITE)
    keyed.note(INTEGRATION)
    keyed.note(OTHER)
    keyed.note('integration:https://other.example#feed')
    expect(keyed.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(keyed.principalsOf(OTHER)).toEqual([OTHER, 'integration:https://other.example#feed'])
    expect(keyed.principalsOf('https://never-keyed.example')).toEqual([])
  })

  it('writes the principal before it answers, so a key made after it can always be found again', () => {
    const { keyed, file } = fresh()
    keyed.note(SITE)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1, principals: [SITE] })
    expect(new KeyedPrincipals(join(file, '..')).principalsOf(SITE)).toEqual([SITE])
  })

  it('throws, and records nothing, when it cannot be written, so a key that Delete could not find again is never made', () => {
    const { file, keyed } = fresh()
    expect(keyed.reading().principals).toBe(0)
    breakWrites(file)
    expect(() => { keyed.note(SITE) }).toThrow()
    expect(keyed.principalsOf(SITE)).toEqual([])
    mendWrites(file)
    keyed.note(SITE)
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
  })

  it('refuses a principal that no Delete can name: an internal caller, or text that is no principal', () => {
    const { keyed } = fresh()
    expect(() => { keyed.note('internal:browser') }).toThrow()
    expect(() => { keyed.note('not a principal') }).toThrow()
    expect(keyed.reading().principals).toBe(0)
  })

  it('is not emptied by clearing cached data: the partition salt is replaced, the record of who kept something goes, and this stays', () => {
    const { dir } = fresh()
    const store = new VerifierStore(dir)
    store.codePartitions.noteKept(SITE)
    store.keyedPrincipals.note(SITE)
    store.keyedPrincipals.note(INTEGRATION)
    store.rotatePartitionSalt()
    expect(store.codePartitions.hasKept(SITE)).toBe(false)
    expect(store.keyedPrincipals.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(new VerifierStore(dir).keyedPrincipals.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
  })

  it('leaves the set only when told its keys are gone, and says whether that was kept', () => {
    const { dir, keyed } = fresh()
    keyed.note(SITE)
    keyed.note(INTEGRATION)
    expect(keyed.drop(SITE)).toBe(true)
    expect(keyed.principalsOf(SITE)).toEqual([INTEGRATION])
    expect(new KeyedPrincipals(dir).principalsOf(SITE)).toEqual([INTEGRATION])
    expect(keyed.drop(SITE)).toBe(true)
  })

  it('stays in the set, in memory as in the file, when the drop could not be written', () => {
    const { dir, file, keyed } = fresh()
    keyed.note(SITE)
    breakWrites(file)
    expect(keyed.drop(SITE)).toBe(false)
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
    mendWrites(file)
    expect(new KeyedPrincipals(dir).principalsOf(SITE)).toEqual([SITE])
  })

  it('drops nobody past its cap, at read or at write: a file past it is read whole and the next principal is refused', () => {
    const { dir, file } = fresh()
    mkdirSync(dir, { recursive: true })
    const many = Array.from({ length: MAX_KEYED_PRINCIPALS + 3 }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(file, JSON.stringify({ version: 1, principals: many, owed: [] }))
    const keyed = new KeyedPrincipals(dir)
    expect(keyed.reading().principals).toBe(MAX_KEYED_PRINCIPALS + 3)
    expect(keyed.principalsOf('https://site0.example')).toEqual(['https://site0.example'])
    expect(() => { keyed.note('https://newest.example') }).toThrow(/holds .* for every site/)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { principals: string[] }
    expect(stored.principals).toEqual(many)
  })

  it('refuses a principal past the room of every site together, with nothing dropped, whether or not any is owed', () => {
    const { dir, file } = fresh()
    mkdirSync(dir, { recursive: true })
    const many = Array.from({ length: MAX_KEYED_PRINCIPALS }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(file, JSON.stringify({ version: 1, principals: many, owed: ['https://site0.example'] }))
    const keyed = new KeyedPrincipals(dir)
    expect(() => { keyed.note('https://newest.example') }).toThrow()
    expect(keyed.principalsOf('https://site0.example')).toEqual(['https://site0.example'])
    expect(keyed.principalsOf('https://site1.example')).toEqual(['https://site1.example'])
    expect(keyed.owes('https://site0.example')).toBe(true)
    expect(keyed.reading().principals).toBe(MAX_KEYED_PRINCIPALS)
  })

  it('never lets one site\'s principals push out another\'s: past its share the site is refused, and the other site\'s record, and Delete of it, still find it', () => {
    const { keyed, log } = fresh()
    keyed.note(OTHER)
    // One site's origins and integrations, counted by registrable domain: its subdomains are one site.
    const own = Array.from({ length: MAX_KEYED_PER_SITE }, (_, at) => `https://s${String(at)}.busy.example`)
    for (const principal of own) keyed.note(principal)
    expect(() => { keyed.note('https://one-more.busy.example') }).toThrow(/for the site/)
    expect(() => { keyed.note('integration:https://another.busy.example#feed') }).toThrow(/for the site/)
    expect(keyed.principalsOf(OTHER)).toEqual([OTHER])
    expect(keyed.reading().principals).toBe(MAX_KEYED_PER_SITE + 1)
    // A principal of a site that has room is still recorded.
    expect(() => { keyed.note('https://third.example') }).not.toThrow()
    expect(keyed.principalsOf('https://third.example')).toEqual(['https://third.example'])
    expect(log).toEqual([])
  })
})

describe('keys owed for removal', () => {
  it('is written down before it is paid, survives a new store, and ends with the drop', () => {
    const { dir, keyed } = fresh()
    keyed.note(SITE)
    expect(keyed.owe(SITE)).toBe(true)
    expect(keyed.owes(SITE)).toBe(true)
    expect(new KeyedPrincipals(dir).owed()).toEqual([SITE])
    expect(new KeyedPrincipals(dir).owes(SITE)).toBe(true)
    expect(keyed.drop(SITE)).toBe(true)
    expect(keyed.owes(SITE)).toBe(false)
    expect(new KeyedPrincipals(dir).owed()).toEqual([])
  })

  it('is not recorded when the file cannot be written, and says so', () => {
    const { file, keyed } = fresh()
    keyed.note(SITE)
    breakWrites(file)
    expect(keyed.owe(SITE)).toBe(false)
    expect(keyed.owes(SITE)).toBe(false)
  })

  it('cannot be owed for a principal that never made a key', () => {
    const { keyed } = fresh()
    expect(keyed.owe(SITE)).toBe(false)
  })

  it('makes no key for a principal whose keys are owed for removal: the old ones go first', () => {
    const { keyed } = fresh()
    keyed.note(SITE)
    keyed.owe(SITE)
    expect(() => { keyed.note(SITE) }).toThrow(/owed/)
    expect(keyed.drop(SITE)).toBe(true)
    keyed.note(SITE)
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
  })
})

describe('a file this build cannot use', () => {
  it('is set aside with a copy and blocks the record: no key is made and nothing is written over it', () => {
    const { dir, keyed, file, log } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, '{not json')
    expect(keyed.blocked()).toBe(true)
    expect(() => { keyed.note(SITE) }).toThrow(/cannot be read/)
    expect(readFileSync(file, 'utf8')).toBe('{not json')
    expect(readdirSync(dir).filter((name) => name.startsWith(KEYED_PRINCIPALS_FILE)).length).toBe(2)
    expect(log.join('\n')).toContain('copy')
    expect(keyed.drop(SITE)).toBe(false)
    expect(keyed.owe(SITE)).toBe(false)
  })

  it('answers on the side of doubt while blocked: every principal may have made a key, and none can be listed', () => {
    const { dir, keyed, file } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 2, principals: [SITE] }))
    expect(keyed.blocked()).toBe(true)
    expect(keyed.has(SITE)).toBe(true)
    expect(keyed.has(OTHER)).toBe(true)
    expect(keyed.principalsOf(SITE)).toEqual([])
    expect(keyed.reading()).toEqual({ principals: 0, owed: 0, blocked: true })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 2 })
  })

  it('carries the members and elements it does not know through a write', () => {
    const { dir, file } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, JSON.stringify({ version: 1, principals: [SITE, { later: 'kind' }, 'chrome-extension://not-an-id'], owed: [], later: { kept: 1 } }))
    const keyed = new KeyedPrincipals(dir)
    expect(keyed.blocked()).toBe(false)
    keyed.note(OTHER)
    keyed.drop(SITE)
    const stored = JSON.parse(readFileSync(file, 'utf8')) as { principals: unknown[], later: unknown }
    expect(stored.later).toEqual({ kept: 1 })
    expect(stored.principals).toEqual(expect.arrayContaining([{ later: 'kind' }, 'chrome-extension://not-an-id', OTHER]))
    expect(stored.principals).not.toContain(SITE)
  })

  it('is read as empty when there is no file, and writes none until a key is made', () => {
    const { file, keyed } = fresh()
    expect(keyed.blocked()).toBe(false)
    expect(keyed.reading()).toEqual({ principals: 0, owed: 0, blocked: false })
    expect(existsSync(file)).toBe(false)
  })
})
