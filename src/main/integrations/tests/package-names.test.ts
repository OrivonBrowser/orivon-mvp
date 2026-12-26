import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PACKAGE_NAMES_FILE, createPackageNames, holderOfName, liveOriginsOf, nameOfOrigin } from '../package-names.js'
import type { PackageRecord } from '../package-names.js'
import { installed, nodeDeclaration, seeded } from './support.js'

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-package-names-')); folders.push(made); return made }
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})
const fileOf = (userData: string): string => join(userData, 'integrations', PACKAGE_NAMES_FILE)

const PRICES: PackageRecord = { origin: 'https://prices.example', name: 'com.example.prices', title: 'Prices' }
const LIVE = (): boolean => true

describe('the names of the packages a profile holds', () => {
  it('keeps the name an origin offers and reads it again at the next start, with the description the manifest gave', () => {
    const userData = folder()
    const info = { summary: 'Coin prices', description: 'Reads feeds.\nSends nothing else.', homepage: 'https://example.com/prices' }
    expect(createPackageNames({ userData, log: () => {} }).keep({ ...PRICES, info }, LIVE)).toBeDefined()
    const again = createPackageNames({ userData, log: () => {} })
    expect(again.usable()).toBe(true)
    expect(again.list()).toEqual([{ ...PRICES, info }])
    expect(again.of('https://prices.example')?.name).toBe('com.example.prices')
    expect(again.of('https://other.example')).toBeUndefined()
  })

  it('keeps a version as long as a manifest may give', () => {
    const userData = folder()
    const version = `1.0.0+${'a'.repeat(250)}`
    expect(createPackageNames({ userData, log: () => {} }).keep({ ...PRICES, version }, LIVE)).toBeDefined()
    expect(createPackageNames({ userData, log: () => {} }).of(PRICES.origin)?.version).toBe(version)
  })

  it('undoes only the record of its own origin, so one kept since stays', () => {
    const names = createPackageNames({ userData: undefined })
    const b = { origin: 'https://b.example', name: 'com.b.tool', title: 'B' }
    const undoFirst = names.keep(PRICES, LIVE)
    names.keep(b, LIVE)
    undoFirst?.()
    expect(names.list()).toEqual([b])
    const undoRenamed = names.keep({ ...b, title: 'B two' }, LIVE)
    undoRenamed?.()
    expect(names.list()).toEqual([b])
  })

  it('holds a name in memory only when it has no folder to write to', () => {
    const names = createPackageNames({ userData: undefined })
    expect(names.keep(PRICES, LIVE)).toBeDefined()
    expect(names.list()).toEqual([PRICES])
  })

  it('replaces the name an origin had with the one it offers now, so an origin holds one name', () => {
    const names = createPackageNames({ userData: undefined })
    names.keep(PRICES, LIVE)
    names.keep({ ...PRICES, name: 'com.example.quotes', title: 'Quotes' }, LIVE)
    expect(names.list()).toEqual([{ ...PRICES, name: 'com.example.quotes', title: 'Quotes' }])
  })

  it('drops the records of origins that hold nothing any more when it keeps another, so a removed package frees its name', () => {
    const names = createPackageNames({ userData: undefined })
    names.keep(PRICES, LIVE)
    names.keep({ origin: 'https://b.example', name: 'com.b.tool', title: 'B' }, (origin) => origin === 'https://b.example')
    expect(names.list().map((record) => record.name)).toEqual(['com.b.tool'])
  })

  it('puts the record back as it was when the keep is taken back', () => {
    const userData = folder()
    const names = createPackageNames({ userData, log: () => {} })
    names.keep(PRICES, LIVE)
    const undo = names.keep({ ...PRICES, name: 'com.example.quotes' }, LIVE)
    undo?.()
    expect(names.list()).toEqual([PRICES])
    expect(createPackageNames({ userData, log: () => {} }).list()).toEqual([PRICES])
    const first = createPackageNames({ userData: folder(), log: () => {} })
    first.keep(PRICES, LIVE)?.()
    expect(first.list()).toEqual([])
  })

  it('holds the packages the build\'s list pairs with an origin whatever its origin holds, and keeps none that a record could not name', () => {
    const NODES = 'https://nodes.orivon.eth'
    const names = createPackageNames({ userData: undefined, listed: () => [
      { name: 'orivon.nodes', origin: NODES, title: 'Nodes' },
      { name: 'orivon.plain', origin: 'https://plain.orivon.eth' },
      { name: 'orivon.nodes', origin: 'https://again.orivon.eth' },
      { name: 'orivon.twin', origin: NODES },
      { name: 'orivon.long', origin: 'https://long.orivon.eth', title: 'x'.repeat(201) },
      { name: 'com.example.prices', origin: 'https://prices.example' },
      { name: 'orivon.odd', origin: 'https://ODD.orivon.eth/' },
      { name: 'orivon.closed', origin: 'https://closed.orivon.invalid' }
    ] })
    expect(names.listed()).toEqual([
      { name: 'orivon.nodes', origin: NODES, title: 'Nodes' },
      { name: 'orivon.plain', origin: 'https://plain.orivon.eth' },
      { name: 'orivon.long', origin: 'https://long.orivon.eth' }
    ])
    // It is a fact of the build, not a record: keeping and dropping records leaves it as it was.
    names.keep({ origin: 'https://b.example', name: 'com.b.tool', title: 'B' }, (origin) => origin === 'https://b.example')
    expect(names.listed().map((each) => each.name)).toEqual(['orivon.nodes', 'orivon.plain', 'orivon.long'])
    expect(createPackageNames({ userData: undefined }).listed()).toEqual([])
  })

  it('gives the words the build embedded for a listed package, which its page shows before it is added, and none past the manifest\'s limits', () => {
    const names = createPackageNames({ userData: undefined, listed: () => [
      { name: 'orivon.nodes', origin: 'https://nodes.orivon.eth', summary: 'Runs nodes.', description: 'Whose terms apply.' },
      { name: 'orivon.long', origin: 'https://long.orivon.eth', summary: 'x'.repeat(121), description: 'x'.repeat(4001) }
    ] })
    expect(names.listed()).toEqual([
      { name: 'orivon.nodes', origin: 'https://nodes.orivon.eth', summary: 'Runs nodes.', description: 'Whose terms apply.' },
      { name: 'orivon.long', origin: 'https://long.orivon.eth' }
    ])
  })

  it('refuses a name no package may have, and never writes the browser\'s own prefix', () => {
    const names = createPackageNames({ userData: undefined })
    expect(names.keep({ ...PRICES, name: 'orivon.ipfs' }, LIVE)).toBeUndefined()
    expect(names.keep({ ...PRICES, name: 'Prices' }, LIVE)).toBeUndefined()
    expect(names.keep({ ...PRICES, origin: 'not an origin' }, LIVE)).toBeUndefined()
    expect(names.list()).toEqual([])
  })

  it('keeps a name under the browser\'s prefix for the one origin the build\'s list pairs it with, reads it again, and gives it to no other', () => {
    const userData = folder()
    const SEARCH = 'https://search.orivon.eth'
    const paired = (name: string, origin: string): boolean => name === 'orivon.search' && origin === SEARCH
    const names = createPackageNames({ userData, paired, log: () => {} })
    expect(names.paired('orivon.search', SEARCH)).toBe(true)
    expect(names.keep({ origin: SEARCH, name: 'orivon.search', title: 'Search' }, LIVE)).toBeDefined()
    expect(names.keep({ ...PRICES, name: 'orivon.search' }, LIVE)).toBeUndefined()
    expect(names.keep({ origin: SEARCH, name: 'orivon.ipfs', title: 'Search' }, LIVE)).toBeUndefined()
    const again = createPackageNames({ userData, paired, log: () => {} })
    expect(again.usable()).toBe(true)
    expect(again.of(SEARCH)?.name).toBe('orivon.search')
    expect(nameOfOrigin(again, SEARCH)).toBe('orivon.search')
  })

  it('forgets a record of a name under the prefix that the build no longer pairs, and stays usable for every other', () => {
    const userData = folder()
    const SEARCH = 'https://search.orivon.eth'
    const before = createPackageNames({ userData, paired: (name, origin) => name === 'orivon.search' && origin === SEARCH, log: () => {} })
    before.keep({ origin: SEARCH, name: 'orivon.search', title: 'Search' }, LIVE)
    before.keep(PRICES, LIVE)
    const after = createPackageNames({ userData, log: () => {} })
    expect(after.usable()).toBe(true)
    expect(after.list()).toEqual([PRICES])
    expect(after.paired('orivon.search', SEARCH)).toBe(false)
    expect(nameOfOrigin(after, SEARCH)).toBe('eth.orivon.search')
    expect(noted).toEqual([])
  })

  it('says it could not keep a record when the folder cannot be written, and keeps the list as it was', () => {
    const userData = folder()
    writeFileSync(join(userData, 'integrations'), 'a file where the folder goes')
    const names = createPackageNames({ userData, log: () => {} })
    expect(names.keep(PRICES, LIVE)).toBeUndefined()
    expect(names.list()).toEqual([])
  })

  it('writes nothing in a private session, which adds no package', () => {
    const userData = folder()
    const names = createPackageNames({ userData, writable: false, log: () => {} })
    expect(names.keep(PRICES, LIVE)).toBeUndefined()
    expect(() => readFileSync(fileOf(userData))).toThrow()
  })

  it('is empty and usable with no file', () => {
    const names = createPackageNames({ userData: folder(), log: () => {} })
    expect(names.usable()).toBe(true)
    expect(names.list()).toEqual([])
  })

  it('starts over bytes that are not JSON once their copy is kept, and tells the report', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(fileOf(userData), '{not json')
    const names = createPackageNames({ userData, log: () => {} })
    expect(names.usable()).toBe(true)
    expect(names.keep(PRICES, LIVE)).toBeDefined()
    expect(noted.map((note) => note.area)).toContain('package-names')
  })

  it('is not usable over a file of a version it does not read, and writes nothing over it', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'))
    const newer = JSON.stringify({ version: 2, packages: [] })
    writeFileSync(fileOf(userData), newer)
    const names = createPackageNames({ userData, log: () => {} })
    expect(names.usable()).toBe(false)
    expect(names.keep(PRICES, LIVE)).toBeUndefined()
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(newer)
    expect(noted.map((note) => note.area)).toContain('package-names')
  })

  it('is not usable when an entry of its own version cannot be read, since the name it held would be forgotten', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(fileOf(userData), JSON.stringify({ version: 1, packages: [PRICES, { origin: 'https://b.example', name: 'B B' }] }))
    const names = createPackageNames({ userData, log: () => {} })
    expect(names.usable()).toBe(false)
    expect(names.keep(PRICES, LIVE)).toBeUndefined()
  })
})

describe('the page that asked for a package', () => {
  const ASKED: PackageRecord = { ...PRICES, askedBy: 'https://store.example', version: '1.2.0' }

  it('is kept with the record, and read again at the next start', () => {
    const userData = folder()
    expect(createPackageNames({ userData, log: () => {} }).keep(ASKED, LIVE)).toBeDefined()
    expect(createPackageNames({ userData, log: () => {} }).of(PRICES.origin)).toEqual(ASKED)
  })

  it('is absent from a record no page asked for', () => {
    const names = createPackageNames({ userData: folder(), log: () => {} })
    names.keep(PRICES, LIVE)
    expect(Object.keys(names.of(PRICES.origin) ?? {})).toEqual(['origin', 'name', 'title'])
  })

  it('makes a file unusable when the origin is not one, or the version is empty or too long, since the record would be forgotten', () => {
    for (const bad of [{ askedBy: 'not an origin' }, { askedBy: 'https://store.example/path' }, { askedBy: 4 }, { version: '' }, { version: 'v'.repeat(257) }, { version: 4 }]) {
      const userData = folder()
      mkdirSync(join(userData, 'integrations'), { recursive: true })
      writeFileSync(fileOf(userData), JSON.stringify({ version: 1, packages: [{ ...PRICES, ...bad }] }))
      const names = createPackageNames({ userData, log: () => {} })
      expect(names.usable(), JSON.stringify(bad)).toBe(false)
    }
  })
})

describe('who holds a package name', () => {
  const rows = seeded(
    installed(nodeDeclaration('prices', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', 'https://prices.example'),
    installed(nodeDeclaration('tool', ['ETH_PRICE_0_1']), 'ETH_PRICE_0_1', 'https://b.example')
  )
  const live = liveOriginsOf({ entries: () => rows, holdsUnreadable: () => false })

  it('is the origin that offers the name now: a name recorded for an origin that holds nothing is free', () => {
    const names = createPackageNames({ userData: undefined })
    names.keep(PRICES, LIVE)
    names.keep({ origin: 'https://gone.example', name: 'com.gone.tool', title: 'Gone' }, LIVE)
    expect(holderOfName(names, live, 'com.example.prices')).toBe('https://prices.example')
    expect(holderOfName(names, live, 'com.gone.tool')).toBeUndefined()
  })

  it('names an installed origin that has no record by its reversed host, so a profile from before names holds those too', () => {
    const names = createPackageNames({ userData: undefined })
    expect(nameOfOrigin(names, 'https://b.example')).toBe('example.b')
    expect(holderOfName(names, live, 'example.b')).toBe('https://b.example')
    expect(holderOfName(names, live, 'example.c')).toBeUndefined()
  })

  it('counts an origin as holding something while a row this build cannot read may be its', () => {
    const unreadable = liveOriginsOf({ entries: () => [], holdsUnreadable: (origin) => origin === 'https://kept.example' })
    expect(unreadable.has('https://kept.example')).toBe(true)
    expect(unreadable.has('https://other.example')).toBe(false)
  })

  it('counts the origin a carried extension came from', () => {
    const carried = liveOriginsOf({ entries: () => [{ id: 'chrome-extension://abc', type: 'extension', key: 'extension', builtIn: false, name: 'X', scope: 'browser', state: 'on', order: 0, installedAt: 0, carrier: { origin: 'https://carrier.example', hash: 'sha256:' + 'a'.repeat(64) } }], holdsUnreadable: () => false })
    expect(carried.has('https://carrier.example')).toBe(true)
    expect(carried.list()).toEqual(['https://carrier.example'])
  })
})

describe('the summary and the page a record lacks', () => {
  const SWARM_ORIGIN = 'https://swarm.orivon.eth'
  const IPFS_ORIGIN = 'https://ipfs.orivon.eth'
  const paired = (name: string, origin: string): boolean => (name === 'orivon.swarm' && origin === SWARM_ORIGIN) || (name === 'orivon.ipfs' && origin === IPFS_ORIGIN)
  const SWARM: PackageRecord = { origin: SWARM_ORIGIN, name: 'orivon.swarm', title: 'Swarm', askedBy: 'https://asker.example', version: '1.0.0' }
  const IPFS: PackageRecord = { origin: IPFS_ORIGIN, name: 'orivon.ipfs', title: 'IPFS', info: { gui: 'node.html', description: 'Its own words.', homepage: 'https://example.com/ipfs' }, version: '1.0.0' }
  const BLOCK = { summary: 'Reads and publishes.', gui: 'gui.html', description: 'The build\'s words.', picture: 'mark.png', homepage: 'https://example.com/build' }
  const kept = (userData: string) => createPackageNames({ userData, paired, log: () => {} })

  it('takes the summary and the page of the build\'s block when the record holds no block, and nothing else of the record or of another changes', () => {
    const userData = folder()
    const names = kept(userData)
    names.keep(SWARM, LIVE)
    names.keep(IPFS, LIVE)
    const before = names.list()
    expect(names.complete(SWARM_ORIGIN, BLOCK)).toBe(true)
    expect(names.of(SWARM_ORIGIN)).toEqual({ ...SWARM, info: { summary: BLOCK.summary, gui: BLOCK.gui } })
    expect(names.of(IPFS_ORIGIN)).toEqual(before.find((record) => record.origin === IPFS_ORIGIN))
    expect(kept(userData).list()).toEqual(names.list())
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8')).packages).toHaveLength(2)
  })

  it('keeps the summary and the page a record holds and takes only the member its block lacks', () => {
    const names = createPackageNames({ userData: undefined, paired })
    names.keep(IPFS, LIVE)
    expect(names.complete(IPFS_ORIGIN, { ...BLOCK, gui: 'build-node.html' })).toBe(true)
    expect(names.of(IPFS_ORIGIN)).toEqual({ ...IPFS, info: { ...IPFS.info, summary: BLOCK.summary } })
    const whole: PackageRecord = { ...SWARM, info: { summary: 'Its own summary.', gui: 'its-own.html' } }
    names.keep(whole, LIVE)
    expect(names.complete(SWARM_ORIGIN, BLOCK)).toBe(false)
    expect(names.of(SWARM_ORIGIN)).toEqual(whole)
  })

  it('takes the declaration that draws the page only together with the page, and keeps one a record holds', () => {
    const names = createPackageNames({ userData: undefined, paired })
    names.keep(SWARM, LIVE)
    expect(names.complete(SWARM_ORIGIN, { ...BLOCK, guiHost: 'node' })).toBe(true)
    expect(names.of(SWARM_ORIGIN)).toEqual({ ...SWARM, info: { summary: BLOCK.summary, gui: BLOCK.gui, guiHost: 'node' } })
    expect(names.complete(SWARM_ORIGIN, { ...BLOCK, guiHost: 'reader' })).toBe(false)
    expect(names.of(SWARM_ORIGIN)?.info?.guiHost).toBe('node')
  })

  it('takes no declaration for a page the record kept as its own, and none for a record that left it out beside its page', () => {
    const names = createPackageNames({ userData: undefined, paired })
    names.keep(IPFS, LIVE)
    expect(names.complete(IPFS_ORIGIN, { ...BLOCK, guiHost: 'node' })).toBe(true)
    expect(names.of(IPFS_ORIGIN)).toEqual({ ...IPFS, info: { ...IPFS.info, summary: BLOCK.summary } })
    expect(names.of(IPFS_ORIGIN)?.info).not.toHaveProperty('guiHost')
    const own: PackageRecord = { ...SWARM, info: { summary: 'Its own summary.', gui: 'its-own.html' } }
    names.keep(own, LIVE)
    expect(names.complete(SWARM_ORIGIN, { ...BLOCK, guiHost: 'node' })).toBe(false)
    expect(names.of(SWARM_ORIGIN)).toEqual(own)
  })

  it('changes nothing at a second ask, in memory or in the file, and for an origin that holds no record or a block with neither member', () => {
    const userData = folder()
    const names = kept(userData)
    names.keep(SWARM, LIVE)
    names.complete(SWARM_ORIGIN, BLOCK)
    const written = readFileSync(fileOf(userData), 'utf8')
    const list = names.list()
    expect(names.complete(SWARM_ORIGIN, BLOCK)).toBe(false)
    expect(names.complete('https://other.example', BLOCK)).toBe(false)
    expect(names.list()).toEqual(list)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(written)
    const bare = createPackageNames({ userData: undefined, paired })
    bare.keep(SWARM, LIVE)
    expect(bare.complete(SWARM_ORIGIN, { picture: 'mark.png' })).toBe(false)
    expect(bare.of(SWARM_ORIGIN)).toEqual(SWARM)
  })

  it('holds the change in memory only in a private session, which writes nothing', () => {
    const userData = folder()
    kept(userData).keep(SWARM, LIVE)
    const written = readFileSync(fileOf(userData), 'utf8')
    const privateNames = createPackageNames({ userData, paired, writable: false, log: () => {} })
    expect(privateNames.complete(SWARM_ORIGIN, BLOCK)).toBe(true)
    expect(privateNames.of(SWARM_ORIGIN)?.info).toEqual({ summary: BLOCK.summary, gui: BLOCK.gui })
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(written)
  })

  it('takes nothing while the file cannot be used, so no record is made from a file this build cannot read', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), JSON.stringify({ version: 1, packages: [{ origin: SWARM_ORIGIN, name: 'orivon.swarm', title: 'Swarm', info: { unknown: 1 } }] }))
    const names = kept(userData)
    expect(names.usable()).toBe(false)
    expect(names.complete(SWARM_ORIGIN, BLOCK)).toBe(false)
  })
})
