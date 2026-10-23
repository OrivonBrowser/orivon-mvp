import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { nodeCodeGrantStorage } from '../node-code-grant-storage.js'
import { nodeLedgerStorage } from '../node-ledger-storage.js'
import { originHash } from '../origin-hash.js'
import { parsePersistedCodeGrants } from '../code-grant-storage.js'
import { integrationPrincipal } from '../../policy/principal.js'

const SITE = 'https://bisq.eth'
const ROW = { code: 'WEB3_SCORE_0_1', group: 'read', grantedAt: 5, askedAtInstall: false }
const isRoot = process.getuid !== undefined && process.getuid() === 0

function userData (): string {
  return mkdtempSync(join(tmpdir(), 'orivon-code-grants-'))
}

function codesPath (root: string, principal: string): string {
  return join(root, 'grants', originHash(principal), 'codes.json')
}

describe('nodeCodeGrantStorage', () => {
  it('reads undefined for a principal never written', () => {
    expect(nodeCodeGrantStorage(userData()).read(SITE)).toBeUndefined()
  })

  it('round-trips rows through userData/grants/<hash>/codes.json, version 1', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    storage.write(SITE, [ROW, { ...ROW, group: 'verdict', givenUnder: 'checked', askedAtInstall: true }])
    expect(storage.read(SITE)).toEqual([ROW, { ...ROW, group: 'verdict', givenUnder: 'checked', askedAtInstall: true }])
    expect(JSON.parse(readFileSync(codesPath(root, SITE), 'utf8'))).toMatchObject({ version: 1, principal: SITE })
  })

  it('gives each principal its own file, an integration apart from its site', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    const integration = integrationPrincipal(SITE, 'wallet') ?? ''
    storage.write(SITE, [ROW])
    storage.write(integration, [{ ...ROW, group: 'sign' }])
    expect(storage.read(SITE)?.map((row) => row.group)).toEqual(['read'])
    expect(storage.read(integration)?.map((row) => row.group)).toEqual(['sign'])
  })

  it('shares a directory with the site ledger without either file disturbing the other', () => {
    const root = userData()
    const ledger = nodeLedgerStorage(root)
    const storage = nodeCodeGrantStorage(root)
    storage.write(SITE, [ROW])
    ledger.writeGrants(SITE, {}, 'Bisq')
    storage.write(SITE, [ROW, { ...ROW, group: 'verdict' }])
    expect(ledger.readPersistedApp(SITE)?.appName).toBe('Bisq')
    expect(storage.read(SITE)).toHaveLength(2)
  })

  it('delete removes the file and is a no-op the second time', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    storage.write(SITE, [ROW])
    storage.delete(SITE)
    storage.delete(SITE)
    expect(storage.read(SITE)).toBeUndefined()
  })

  it('reads a corrupt file, a wrong version and a wrong shape as empty', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    mkdirSync(join(root, 'grants', originHash(SITE)), { recursive: true })
    for (const text of ['{not json', '[]', '"x"', JSON.stringify({ version: 2, principal: SITE, grants: [ROW] }), JSON.stringify({ version: 1, principal: SITE, grants: 'x' })]) {
      writeFileSync(codesPath(root, SITE), text)
      expect(storage.read(SITE)).toBeUndefined()
    }
  })

  it('drops a file that names another principal than the one it was read for', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    mkdirSync(join(root, 'grants', originHash(SITE)), { recursive: true })
    writeFileSync(codesPath(root, SITE), JSON.stringify({ version: 1, principal: 'https://other.eth', grants: [ROW] }))
    expect(storage.read(SITE)).toBeUndefined()
  })

  it('lists the principals it holds, believing only a name that hashes to its directory', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    const integration = integrationPrincipal(SITE, 'wallet') ?? ''
    storage.write(SITE, [ROW])
    storage.write(integration, [ROW])
    mkdirSync(join(root, 'grants', 'ff'.repeat(32)), { recursive: true })
    writeFileSync(join(root, 'grants', 'ff'.repeat(32), 'codes.json'), JSON.stringify({ version: 1, principal: 'https://forged.eth', grants: [ROW] }))
    expect([...storage.listPrincipals()].sort()).toEqual([integration, SITE].sort())
  })

  it('never lists or writes an internal principal', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    expect(() => { storage.write('internal:wallet', [ROW]) }).toThrow()
    expect(readdirSync(root)).toEqual([])
  })

  it('leaves no temp file behind', () => {
    const root = userData()
    nodeCodeGrantStorage(root).write(SITE, [ROW])
    expect(readdirSync(join(root, 'grants', originHash(SITE)))).toEqual(['codes.json'])
  })

  it.skipIf(isRoot)('reads empty, not a throw, when the file cannot be opened', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    storage.write(SITE, [ROW])
    chmodSync(codesPath(root, SITE), 0o000)
    expect(storage.read(SITE)).toBeUndefined()
  })
})

describe('parsePersistedCodeGrants', () => {
  it('keeps well-formed rows and drops a row whose code or group does not parse', () => {
    const rows = parsePersistedCodeGrants([ROW, { ...ROW, code: 'score' }, { ...ROW, group: 'Bad Group' }, { ...ROW, code: 'BTC_0_1', group: 'read' }])
    expect(rows?.map((row) => row.code)).toEqual(['WEB3_SCORE_0_1', 'BTC_0_1'])
  })

  it('drops a row with a wrong field type or an unknown givenUnder', () => {
    const rows = parsePersistedCodeGrants([
      { ...ROW, grantedAt: '5' }, { ...ROW, askedAtInstall: 1 }, { ...ROW, givenUnder: 'maybe' }, 'x', null, [], { ...ROW, group: 'verdict' }
    ])
    expect(rows).toEqual([{ ...ROW, group: 'verdict' }])
  })

  it('collapses a duplicate of the same code and group to the first', () => {
    expect(parsePersistedCodeGrants([ROW, { ...ROW, grantedAt: 9 }])).toEqual([ROW])
  })

  it('keeps only the fields it knows, so a stored row cannot smuggle a duration', () => {
    const [row] = parsePersistedCodeGrants([{ ...ROW, duration: 'this-time', extra: 1 }]) ?? []
    expect(row).toEqual(ROW)
  })

  it('refuses anything that is not a list, and caps a list at the per-principal limit', () => {
    expect(parsePersistedCodeGrants({})).toBeUndefined()
    const many = Array.from({ length: 600 }, (_, index) => ({ ...ROW, group: `g${String(index)}` }))
    expect(parsePersistedCodeGrants(many)).toHaveLength(512)
  })
})
