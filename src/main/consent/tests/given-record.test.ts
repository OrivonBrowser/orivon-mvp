import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GivenRecord } from '../given-record.js'

const SITE = 'https://listed.eth'
const OTHER = 'https://other.eth'

let dir: string
let file: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'given-record-')); file = join(dir, 'given-permissions.json') })
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks() })

describe('GivenRecord', () => {
  it('keeps each group of each site over a restart, and nothing for a profile that has no file', () => {
    const record = new GivenRecord(file)
    expect(record.has(SITE, 'IPFS_0_3', 'read')).toBe(false)
    record.add(SITE, [{ code: 'IPFS_0_3', group: 'read' }])
    record.add(OTHER, [{ code: 'NAMES_0_1', group: 'resolve' }])

    const again = new GivenRecord(file)
    expect(again.has(SITE, 'IPFS_0_3', 'read')).toBe(true)
    expect(again.has(SITE, 'NAMES_0_1', 'resolve')).toBe(false)
    expect(again.has(OTHER, 'NAMES_0_1', 'resolve')).toBe(true)
  })

  it('forgets one site, or all of them, on disk too', () => {
    const record = new GivenRecord(file)
    record.add(SITE, [{ code: 'IPFS_0_3', group: 'read' }])
    record.add(OTHER, [{ code: 'IPFS_0_3', group: 'read' }])
    record.forget(SITE)
    expect(new GivenRecord(file).has(SITE, 'IPFS_0_3', 'read')).toBe(false)
    expect(new GivenRecord(file).has(OTHER, 'IPFS_0_3', 'read')).toBe(true)
    record.forget()
    expect(new GivenRecord(file).has(OTHER, 'IPFS_0_3', 'read')).toBe(false)
  })

  it('counts every group as recorded while its file cannot be read, and leaves that file alone until a reset', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    writeFileSync(file, '{ damaged')
    const record = new GivenRecord(file)
    expect(record.has(SITE, 'IPFS_0_3', 'read')).toBe(true)
    record.add(SITE, [{ code: 'NAMES_0_1', group: 'resolve' }])
    expect(readFileSync(file, 'utf8')).toBe('{ damaged')
    record.forget()
    expect(record.has(SITE, 'IPFS_0_3', 'read')).toBe(false)
    expect(new GivenRecord(file).has(SITE, 'IPFS_0_3', 'read')).toBe(false)
  })

  it('keeps nothing on disk for a private session', () => {
    const record = new GivenRecord()
    record.add(SITE, [{ code: 'IPFS_0_3', group: 'read' }])
    expect(record.has(SITE, 'IPFS_0_3', 'read')).toBe(true)
  })
})
