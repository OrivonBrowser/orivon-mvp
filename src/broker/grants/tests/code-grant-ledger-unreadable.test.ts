// A stored file that is there and cannot be read holds rows nobody knows. The ledger holds none of them in the run, says that its rows are not known to the one caller that judges a record by them
// (`grantedKnown`), and writes nothing over the file, so that what it holds is still there when it reads again.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../code-grant-storage.js'
import { nodeCodeGrantStorage } from '../node-code-grant-storage.js'
import { originHash } from '../origin-hash.js'
import { integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const INTEGRATION = integrationPrincipal(SITE, 'bisq-wallet') ?? ''
const SCORE = 'WEB3_SCORE_0_1'
const ROW: PersistedCodeGrant = { code: SCORE, group: 'read', grantedAt: 5, askedAtInstall: true }

/** A storage whose file for `unreadable` is there and cannot be read, and whose writes and deletes are counted. */
function storageWith (unreadable: string, stored: ReadonlyMap<string, readonly PersistedCodeGrant[]> = new Map()): CodeGrantStorage & { readonly touched: string[] } {
  const touched: string[] = []
  return {
    touched,
    read: (principal) => {
      if (principal === unreadable && !touched.includes(`delete ${principal}`)) throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${principal}'`), { code: 'EBUSY' })
      return stored.get(principal)
    },
    write: (principal) => { touched.push(`write ${principal}`) },
    delete: (principal) => { touched.push(`delete ${principal}`) },
    listPrincipals: () => [unreadable]
  }
}

function ledgerOver (storage: CodeGrantStorage, lines: string[]): CodeGrantLedger {
  return new CodeGrantLedger({ storage, now: () => 10, log: (line) => { lines.push(line) } })
}

describe('a ledger over a stored file it could not read', () => {
  it('holds no row from it, and says its rows are not known to a caller that judges a record by them', () => {
    const lines: string[] = []
    const ledger = ledgerOver(storageWith(INTEGRATION), lines)
    expect(ledger.granted(INTEGRATION)).toEqual([])
    expect(ledger.has(INTEGRATION, SCORE, 'read')).toBe(false)
    expect(() => ledger.grantedKnown(INTEGRATION)).toThrow(expect.objectContaining({ code: 'internal' }))
  })

  it('says so once, naming the file\'s folder and the error code and nothing of the principal', () => {
    const lines: string[] = []
    const ledger = ledgerOver(storageWith(INTEGRATION), lines)
    ledger.granted(INTEGRATION)
    ledger.has(INTEGRATION, SCORE, 'read')
    expect(() => ledger.grantedKnown(INTEGRATION)).toThrow()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain(originHash(INTEGRATION))
    expect(lines[0]).toContain('EBUSY')
    expect(lines[0]).not.toContain('bisq')
  })

  it('writes and deletes nothing over the file for a remembered grant, an Only this time grant and a revoke, and throws internal after applying the change in memory', () => {
    const storage = storageWith(INTEGRATION)
    const ledger = ledgerOver(storage, [])
    expect(() => { ledger.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' }) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(ledger.has(INTEGRATION, SCORE, 'read')).toBe(true)
    expect(() => { ledger.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'this-time' }) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => ledger.revoke(INTEGRATION, SCORE, 'read')).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(storage.touched).toEqual([])
  })

  it('still ends with the integration: forgetting it deletes the file', () => {
    const storage = storageWith(INTEGRATION)
    const ledger = ledgerOver(storage, [])
    ledger.granted(INTEGRATION)
    ledger.forgetPrincipal(INTEGRATION)
    expect(storage.touched).toEqual([`delete ${INTEGRATION}`])
    expect(ledger.grantedKnown(INTEGRATION)).toEqual([])
  })

  it('leaves another principal whose file reads untouched: its rows are held and its writes are made', () => {
    const storage = storageWith(INTEGRATION, new Map([[SITE, [ROW]]]))
    const ledger = ledgerOver(storage, [])
    expect(ledger.grantedKnown(SITE)).toMatchObject([{ code: SCORE, group: 'read' }])
    ledger.grant(SITE, 'BTC_0_1', ['read'], { duration: 'remembered' })
    expect(storage.touched).toEqual([`write ${SITE}`])
  })

  it('reads a principal with no file as holding none, and writes its first grant', () => {
    const storage = storageWith(INTEGRATION)
    const lines: string[] = []
    const ledger = ledgerOver(storage, lines)
    expect(ledger.grantedKnown(SITE)).toEqual([])
    ledger.grant(SITE, SCORE, ['read'], { duration: 'remembered' })
    expect(storage.touched).toEqual([`write ${SITE}`])
    expect(lines).toEqual([])
  })
})

describe('a ledger over the files on disk', () => {
  const files = (): string => mkdtempSync(join(tmpdir(), 'orivon-unreadable-'))
  const pathOf = (root: string, principal: string): string => join(root, 'grants', originHash(principal), 'codes.json')

  it('keeps the rows of a file of a newer version as they are when a grant is asked, and holds none of them', () => {
    const root = files()
    mkdirSync(join(root, 'grants', originHash(INTEGRATION)), { recursive: true })
    const newer = JSON.stringify({ version: 2, principal: INTEGRATION, grants: [ROW, { ...ROW, group: 'write' }] })
    writeFileSync(pathOf(root, INTEGRATION), newer)
    const lines: string[] = []
    const ledger = ledgerOver(nodeCodeGrantStorage(root), lines)
    expect(() => ledger.grantedKnown(INTEGRATION)).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { ledger.grant(INTEGRATION, 'BTC_0_1', ['read'], { duration: 'remembered' }) }).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(readFileSync(pathOf(root, INTEGRATION), 'utf8')).toBe(newer)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('version 2')
  })

  it('reads a file that is missing as holding none, and the next start reads the file it wrote', () => {
    const root = files()
    const first = ledgerOver(nodeCodeGrantStorage(root), [])
    expect(first.grantedKnown(INTEGRATION)).toEqual([])
    first.grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered', askedAtInstall: true })
    expect(ledgerOver(nodeCodeGrantStorage(root), []).grantedKnown(INTEGRATION)).toMatchObject([{ code: SCORE, group: 'read' }])
  })
})

describe('removing a standard while a stored file cannot be read', () => {
  const files = (): string => mkdtempSync(join(tmpdir(), 'orivon-unreadable-'))
  const pathOf = (root: string, principal: string): string => join(root, 'grants', originHash(principal), 'codes.json')
  const stored = (): string => {
    const root = files()
    ledgerOver(nodeCodeGrantStorage(root), []).grant(INTEGRATION, SCORE, ['read'], { duration: 'remembered' })
    return root
  }
  // A folder where the file should be: there, and reading it fails.
  const hold = (root: string): (() => void) => {
    const path = pathOf(root, INTEGRATION)
    const text = readFileSync(path, 'utf8')
    rmSync(path)
    mkdirSync(path)
    return () => { rmSync(path, { recursive: true }); writeFileSync(path, text) }
  }

  it('says it failed rather than that the code is gone, for a principal not touched in this run, and finishes once the file reads', () => {
    const root = stored()
    const release = hold(root)
    const ledger = ledgerOver(nodeCodeGrantStorage(root), [])
    expect(() => ledger.forgetCode(SCORE)).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => ledger.integrationPrincipals()).toThrow(expect.objectContaining({ code: 'internal' }))
    expect(() => { ledger.forgetAllSites() }).toThrow(expect.objectContaining({ code: 'internal' }))
    release()
    expect(ledger.forgetCode(SCORE)).toEqual([INTEGRATION])
    expect(ledgerOver(nodeCodeGrantStorage(root), []).granted(INTEGRATION)).toEqual([])
  })

  it('reads the file again on the next removal for a principal it had already tried', () => {
    const root = stored()
    const release = hold(root)
    const ledger = ledgerOver(nodeCodeGrantStorage(root), [])
    expect(ledger.granted(INTEGRATION)).toEqual([])
    expect(() => ledger.forgetCode(SCORE)).toThrow(expect.objectContaining({ code: 'internal' }))
    release()
    expect(ledger.forgetCode(SCORE)).toEqual([INTEGRATION])
  })

  it('is not held up by a folder with no file of standard codes', () => {
    const root = stored()
    mkdirSync(join(root, 'grants', 'something-else'), { recursive: true })
    writeFileSync(join(root, 'grants', 'a-stray-file'), '')
    expect(ledgerOver(nodeCodeGrantStorage(root), []).forgetCode(SCORE)).toEqual([INTEGRATION])
  })
})
