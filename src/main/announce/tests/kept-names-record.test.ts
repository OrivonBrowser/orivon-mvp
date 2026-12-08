import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HeldName } from '../../../protocols/verifier-host/keep-protocol.js'
import { KEPT_NAMES_FILE, keptNamesRecordIn } from '../kept-names-record.js'
import { createKeptNamesStore } from '../kept-names-store.js'

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-kept-names-'))
  path = join(dir, KEPT_NAMES_FILE)
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const ONE: HeldName = { site: 'code:a.example', name: 'k51qzi5uqu5dh9ihj3pzdy9b88njuiyxo2gj0luujl4g1mv4rhtvqsr5hjpyl5', record: 'AQID', every: 3600 }
const TWO: HeldName = { site: 'code:b.example', name: ONE.name, record: 'AQID', every: 7200 }
const copies = (): string[] => readdirSync(dir).filter((name) => name.startsWith(`${KEPT_NAMES_FILE}.unreadable`))

describe('the names sites keep put again, saved in the profile', () => {
  it('reads none before anything is saved, and keeps what was saved for the next run', () => {
    expect(keptNamesRecordIn(dir).read()).toEqual({ held: [], blocked: false })
    expect(keptNamesRecordIn(dir).write([ONE, TWO])).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, held: [ONE, TWO] })
    expect(keptNamesRecordIn(dir).read()).toEqual({ held: [ONE, TWO], blocked: false })
  })

  it('writes nothing when the list did not change', () => {
    const record = keptNamesRecordIn(dir)
    expect(record.write([])).toBe(true)
    expect(readdirSync(dir)).toEqual([])
  })

  it('copies a file that is not JSON, byte for byte, before it starts over, and reads none from it', () => {
    const damaged = Buffer.from([0x7b, 0x7b, 0xff, 0xfe, 0x00])
    writeFileSync(path, damaged)
    const record = keptNamesRecordIn(dir)
    expect(record.read()).toEqual({ held: [], blocked: false })
    expect(copies()).toHaveLength(1)
    expect(readFileSync(join(dir, copies()[0] ?? ''))).toEqual(damaged)
    expect(record.write([ONE])).toBe(true)
  })

  it('never writes over a file of a version it does not know, and says it is blocked', () => {
    writeFileSync(path, JSON.stringify({ version: 2, held: [ONE] }))
    const record = keptNamesRecordIn(dir)
    expect(record.read()).toEqual({ held: [], blocked: true })
    expect(record.write([TWO])).toBe(false)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 2, held: [ONE] })
  })

  it('sets aside a list with an entry that is not a name a site kept, rather than reading part of it', () => {
    writeFileSync(path, JSON.stringify({ version: 1, held: [ONE, { site: 5 }] }))
    expect(keptNamesRecordIn(dir).read()).toEqual({ held: [], blocked: true })
    expect(copies()).toHaveLength(1)
  })

  it('carries a member it does not know when it writes', () => {
    writeFileSync(path, JSON.stringify({ version: 1, held: [], later: 'x' }))
    const record = keptNamesRecordIn(dir)
    expect(record.write([ONE])).toBe(true)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, held: [ONE], later: 'x' })
  })
})

describe('what main knows of them', () => {
  it('hands the host what an earlier run saved, then what the host last said, and counts names and sites without naming one', () => {
    writeFileSync(path, JSON.stringify({ version: 1, held: [ONE] }))
    const store = createKeptNamesStore(() => {})
    store.open(dir, false)
    expect(store.held()).toEqual([ONE])
    const told: number[] = []
    store.onChange(() => { told.push(store.count()) })
    store.say([ONE, TWO])
    expect(store.counts()).toEqual({ names: 1, sites: 2 })
    expect(told).toEqual([2])
    expect(JSON.parse(readFileSync(path, 'utf8')).held).toEqual([ONE, TWO])
  })

  it('keeps what the host says for the run alone in a private session, and writes nothing', () => {
    const store = createKeptNamesStore(() => {})
    store.open(dir, true)
    store.say([ONE])
    expect(store.held()).toEqual([ONE])
    expect(readdirSync(dir)).toEqual([])
  })

  it('says once in the log that the names are not kept in the profile when the file is blocked', () => {
    writeFileSync(path, JSON.stringify({ version: 2, held: [] }))
    const lines: string[] = []
    const store = createKeptNamesStore((line) => { lines.push(line) })
    store.open(dir, false)
    store.say([ONE])
    store.say([ONE, TWO])
    expect(lines).toEqual(['[ipfs-announce] kept names: not kept in the profile'])
  })
})
