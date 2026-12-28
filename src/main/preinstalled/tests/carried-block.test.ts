// A package the build carries takes the summary and the page its manifest gives when the profile's record of it lacks them, and no other package is read or changed.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PACKAGE_NAMES_FILE, createPackageNames } from '../../integrations/package-names.js'
import type { PackageRecord } from '../../integrations/package-names.js'
import { completeCarried } from '../carried-block.js'
import type { CarriedBlock } from '../listed.js'

const folders: string[] = []
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })
const userData = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-carried-block-')); folders.push(made); return made }

const ONE = 'https://one.orivon.eth'
const TWO = 'https://two.orivon.eth'
const OTHER = 'https://prices.example'
const paired = (name: string, origin: string): boolean => (name === 'orivon.one' && origin === ONE) || (name === 'orivon.two' && origin === TWO)
const LIVE = (): boolean => true

const BLOCKS: readonly CarriedBlock[] = [
  { name: 'orivon.one', origin: ONE, info: { summary: 'One says this.', gui: 'one.html' } },
  { name: 'orivon.two', origin: TWO, info: { summary: 'Two says this.', gui: 'two.html' } }
]

/** The profile of an earlier build: two carried packages kept without a block and a third party's with its own. */
function olderProfile (): { dir: string, records: readonly PackageRecord[] } {
  const dir = userData()
  const names = createPackageNames({ userData: dir, paired, log: () => {} })
  const records: PackageRecord[] = [
    { origin: ONE, name: 'orivon.one', title: 'One', version: '1.0.0' },
    { origin: TWO, name: 'orivon.two', title: 'Two', info: { gui: 'earlier.html' }, version: '1.0.0', askedBy: 'https://asker.example' },
    { origin: OTHER, name: 'com.example.prices', title: 'Prices', version: '2.0.0' }
  ]
  for (const record of records) names.keep(record, LIVE)
  return { dir, records }
}
const again = (dir: string) => createPackageNames({ userData: dir, paired, log: () => {} })

describe('a carried package whose record lacks what its manifest gives', () => {
  it('takes the summary and the page the build\'s block has, and nothing else of any record changes', () => {
    const { dir, records } = olderProfile()
    const names = again(dir)
    const said: string[] = []
    expect(completeCarried(BLOCKS, names, (line) => said.push(line))).toEqual(['orivon.one', 'orivon.two'])
    expect(said).toHaveLength(2)
    const [one, two, other] = records as [PackageRecord, PackageRecord, PackageRecord]
    const expected = [{ ...one, info: { summary: 'One says this.', gui: 'one.html' } }, { ...two, info: { gui: 'earlier.html', summary: 'Two says this.' } }, other]
    expect(names.list()).toEqual(expected)
    expect(again(dir).list()).toEqual(expected)
  })

  it('leaves a record that holds its own summary and page, a package the build does not carry, and a record of another name under a carried origin', () => {
    const { dir, records } = olderProfile()
    const names = again(dir)
    const blocks: readonly CarriedBlock[] = [
      { name: 'orivon.one', origin: ONE, info: { summary: 'One says this.', gui: 'one.html' } },
      { name: 'orivon.nothing', origin: TWO, info: { summary: 'Not two.', gui: 'not-two.html' } }
    ]
    expect(completeCarried(blocks, names)).toEqual(['orivon.one'])
    expect(names.of(TWO)).toEqual(records[1])
    expect(names.of(OTHER)).toEqual(records[2])
    expect(completeCarried([{ name: 'orivon.one', origin: ONE, info: { summary: 'Changed.', gui: 'changed.html' } }], names)).toEqual([])
    expect(names.of(ONE)?.info).toEqual({ summary: 'One says this.', gui: 'one.html' })
  })

  it('changes nothing at a second start: the same list, and the same file bytes', () => {
    const { dir } = olderProfile()
    completeCarried(BLOCKS, again(dir))
    const written = readFileSync(join(dir, 'integrations', PACKAGE_NAMES_FILE), 'utf8')
    const second = again(dir)
    const list = second.list()
    expect(completeCarried(BLOCKS, second)).toEqual([])
    expect(second.list()).toEqual(list)
    expect(readFileSync(join(dir, 'integrations', PACKAGE_NAMES_FILE), 'utf8')).toBe(written)
  })
})
