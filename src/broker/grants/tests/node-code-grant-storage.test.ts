import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../code-grant-ledger.js'
import { codeGrantStorageFor, nodeCodeGrantStorage, privateCodeGrantStorage } from '../node-code-grant-storage.js'
import { nodeLedgerStorage } from '../node-ledger-storage.js'
import { originHash } from '../origin-hash.js'
import { parsePersistedCodeGrants } from '../code-grant-storage.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'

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

  it('throws for a file that is there and is corrupt, of another version or of the wrong shape: its rows are unknown, which is not none', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    mkdirSync(join(root, 'grants', originHash(SITE)), { recursive: true })
    for (const text of ['{not json', '[]', '"x"', JSON.stringify({ version: 2, principal: SITE, grants: [ROW] }), JSON.stringify({ version: 1, principal: SITE, grants: 'x' })]) {
      writeFileSync(codesPath(root, SITE), text)
      expect(() => storage.read(SITE)).toThrow()
    }
  })

  it('says of a file of a newer version only its version, and quotes nothing of the file', () => {
    const root = userData()
    mkdirSync(join(root, 'grants', originHash(SITE)), { recursive: true })
    writeFileSync(codesPath(root, SITE), JSON.stringify({ version: 2, principal: SITE, grants: [ROW] }))
    expect(() => nodeCodeGrantStorage(root).read(SITE)).toThrow('version 2')
    writeFileSync(codesPath(root, SITE), `{"principal": "${SITE}", nope`)
    expect(() => nodeCodeGrantStorage(root).read(SITE)).toThrow(/^(?!.*bisq).*$/s)
  })

  it('reads a principal whose folder or file is missing as holding none', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    expect(storage.read(SITE)).toBeUndefined()
    mkdirSync(join(root, 'grants', originHash(SITE)), { recursive: true })
    expect(storage.read(SITE)).toBeUndefined()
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

  it.skipIf(isRoot)('throws, and does not read empty, when the file cannot be opened', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    storage.write(SITE, [ROW])
    chmodSync(codesPath(root, SITE), 0o000)
    expect(() => storage.read(SITE)).toThrow()
  })
})

describe('codeGrantStorageFor', () => {
  it('gives a private window the copies it may read and any other window the files', () => {
    const root = userData()
    const integration = integrationPrincipal(SITE, 'wallet') ?? ''
    nodeCodeGrantStorage(root).write(integration, [ROW])
    expect(codeGrantStorageFor(root, true).read(integration)).toEqual([ROW])
    expect(codeGrantStorageFor(root, false).read(integration)).toEqual([ROW])
  })

  it('a private window writes nothing, whatever it is given', () => {
    const root = userData()
    const ledger = new CodeGrantLedger({ storage: codeGrantStorageFor(root, true), now: () => 1 })
    ledger.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    ledger.grant(integrationPrincipal(SITE, 'wallet') ?? '', 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    expect(() => readdirSync(join(root, 'grants'))).toThrow()
  })
})

describe('privateCodeGrantStorage', () => {
  const integration = integrationPrincipal(SITE, 'wallet') ?? ''

  it('reads the code grants of an integration it was copied, and nothing of a site', () => {
    const root = userData()
    const files = nodeCodeGrantStorage(root)
    files.write(integration, [ROW])
    files.write(SITE, [ROW])
    const storage = privateCodeGrantStorage(root)
    expect(storage.read(integration)).toEqual([ROW])
    expect(storage.read(SITE)).toBeUndefined()
    expect(storage.listPrincipals()).toEqual([integration])
  })

  it('changes nothing on disk: a write and a delete leave the copy as it was, and are what the window reads back', () => {
    const root = userData()
    nodeCodeGrantStorage(root).write(integration, [ROW])
    const storage = privateCodeGrantStorage(root)
    storage.write(integration, [{ ...ROW, group: 'verdict' }])
    expect(storage.read(integration)?.map((row) => row.group)).toEqual(['verdict'])
    storage.delete(integration)
    expect(storage.read(integration)).toBeUndefined()
    expect(storage.listPrincipals()).toEqual([])
    expect(nodeCodeGrantStorage(root).read(integration)).toEqual([ROW])
    expect(readdirSync(join(root, 'grants'))).toEqual([originHash(integration)])
  })

  it('lists what the window wrote beside what it was copied, once each', () => {
    const root = userData()
    const other = integrationPrincipal(SITE, 'other') ?? ''
    nodeCodeGrantStorage(root).write(integration, [ROW])
    const storage = privateCodeGrantStorage(root)
    storage.write(integration, [ROW])
    storage.write(other, [ROW])
    expect([...storage.listPrincipals()].sort()).toEqual([integration, other].sort())
  })

  it('keeps a grant given there in memory only, on top of the copy', () => {
    const root = userData()
    nodeCodeGrantStorage(root).write(integration, [ROW])
    const ledger = new CodeGrantLedger({ storage: privateCodeGrantStorage(root), now: () => 2 })
    expect(ledger.granted(integration).map((row) => row.group)).toEqual(['read'])
    ledger.grant(integration, 'WEB3_SCORE_0_1', ['verdict'], { duration: 'remembered' })
    expect(ledger.granted(integration).map((row) => row.group).sort()).toEqual(['read', 'verdict'])
    expect(nodeCodeGrantStorage(root).read(integration)?.map((row) => row.group)).toEqual(['read'])
  })

  it('forgetting an integration there leaves the copy in place', () => {
    const root = userData()
    nodeCodeGrantStorage(root).write(integration, [ROW])
    const ledger = new CodeGrantLedger({ storage: privateCodeGrantStorage(root), now: () => 2 })
    ledger.forgetPrincipal(integration)
    expect(ledger.granted(integration)).toEqual([])
    expect(nodeCodeGrantStorage(root).read(integration)).toEqual([ROW])
  })
})

describe('the code grants of an extension', () => {
  const extension = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''

  it('are stored in a directory of their own, beside neither a site\'s nor an integration\'s', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    storage.write(extension, [ROW])
    storage.write(SITE, [ROW])
    expect(storage.read(extension)).toEqual([ROW])
    expect(JSON.parse(readFileSync(codesPath(root, extension), 'utf8'))).toMatchObject({ version: 1, principal: extension })
    expect([...storage.listPrincipals()].sort()).toEqual([extension, SITE].sort())
    storage.delete(extension)
    expect(storage.read(extension)).toBeUndefined()
    expect(storage.read(SITE)).toEqual([ROW])
  })

  it('survive a restart through the ledger as remembered rows, marked as asked at install', () => {
    const root = userData()
    new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 }).grant(extension, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered', askedAtInstall: true })
    const next = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 2 })
    expect(next.granted(extension)).toMatchObject([{ principal: extension, code: 'WEB3_SCORE_0_1', group: 'read', duration: 'remembered', askedAtInstall: true }])
    expect(next.holdsAny(extension)).toBe(true)
  })

  it('go with the extension: forgetting removes the file, and an Only this time row ends with dropPrincipal', () => {
    const root = userData()
    const ledger = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 })
    ledger.grant(extension, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    ledger.grant(extension, 'BTC_0_1', ['read'], { duration: 'this-time' })
    ledger.dropPrincipal(extension)
    expect(ledger.granted(extension).map((row) => row.code)).toEqual(['WEB3_SCORE_0_1'])
    ledger.forgetPrincipal(extension)
    expect(ledger.granted(extension)).toEqual([])
    expect(nodeCodeGrantStorage(root).read(extension)).toBeUndefined()
    expect(new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 2 }).holdsAny(extension)).toBe(false)
  })

  it('are read by a private window from the copy, and a change there stays in memory and is gone in the next one', () => {
    const root = userData()
    nodeCodeGrantStorage(root).write(extension, [ROW])
    const first = new CodeGrantLedger({ storage: privateCodeGrantStorage(root), now: () => 2 })
    expect(first.granted(extension).map((row) => row.group)).toEqual(['read'])
    first.grant(extension, 'WEB3_SCORE_0_1', ['verdict'], { duration: 'remembered' })
    first.revoke(extension, 'WEB3_SCORE_0_1', 'read')
    expect(first.granted(extension).map((row) => row.group)).toEqual(['verdict'])
    expect(nodeCodeGrantStorage(root).read(extension)).toEqual([ROW])
    expect(readdirSync(join(root, 'grants'))).toEqual([originHash(extension)])
    const next = new CodeGrantLedger({ storage: privateCodeGrantStorage(root), now: () => 3 })
    expect(next.granted(extension).map((row) => row.group)).toEqual(['read'])
  })

  it('are not read by a private window when the extension was not copied there', () => {
    const root = userData()
    const storage = privateCodeGrantStorage(root)
    expect(storage.read(extension)).toBeUndefined()
    expect(new CodeGrantLedger({ storage, now: () => 1 }).holdsAny(extension)).toBe(false)
  })
})

describe('a ledger over the files', () => {
  it('keeps a remembered grant across a restart and loses an Only this time one', () => {
    const root = userData()
    const first = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 })
    first.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    first.grant(SITE, 'BTC_0_1', ['read'], { duration: 'this-time' })
    const second = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 2 })
    expect(second.granted(SITE).map((row) => [row.code, row.duration])).toEqual([['WEB3_SCORE_0_1', 'remembered']])
  })

  it('forgetting the site removes its file, so a restart finds nothing', () => {
    const root = userData()
    const first = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 })
    first.grant(SITE, 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    first.forgetOrigin(SITE)
    expect(new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 2 }).granted(SITE)).toEqual([])
  })

  it('never writes a loopback origin', () => {
    const root = userData()
    new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 }).grant('http://127.0.0.1:8080', 'WEB3_SCORE_0_1', ['read'], { duration: 'remembered' })
    expect(() => readdirSync(join(root, 'grants'))).toThrow()
  })
})

describe('parsePersistedCodeGrants', () => {
  it('keeps well-formed rows and drops a row whose code or group does not parse', () => {
    const rows = parsePersistedCodeGrants([ROW, { ...ROW, code: 'score' }, { ...ROW, group: 'Bad Group' }, { ...ROW, code: 'BTC_0_1', group: 'read' }])
    expect(rows?.map((row) => row.code)).toEqual(['WEB3_SCORE_0_1', 'BTC_0_1'])
  })

  it('keeps the transport an unchecked page was loaded over, and reads a plain unchecked, from before it was recorded, as HTTPS', () => {
    const rows = parsePersistedCodeGrants([
      { ...ROW, givenUnder: 'unchecked-http' }, { ...ROW, group: 'a', givenUnder: 'unchecked-https' }, { ...ROW, group: 'b', givenUnder: 'unchecked' }, { ...ROW, group: 'c', givenUnder: 'checked' }
    ])
    expect(rows?.map((row) => row.givenUnder)).toEqual(['unchecked-http', 'unchecked-https', 'unchecked-https', 'checked'])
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

describe('a file written before an integration had no limit by default', () => {
  const integration = integrationPrincipal(SITE, 'wallet') ?? ''
  const extension = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop') ?? ''
  const METERED = { ...ROW, code: 'TOKENS_0_1@tokens.eth', group: 'spend' }

  function legacy (root: string, principal: string, grants: readonly object[]): void {
    mkdirSync(join(root, 'grants', originHash(principal)), { recursive: true })
    writeFileSync(codesPath(root, principal), JSON.stringify({ version: 1, principal, grants }))
  }

  it('reads an integration\'s row at exactly the old default as one the person never chose: it holds no figure', () => {
    const root = userData()
    legacy(root, integration, [{ ...METERED, dailyBudget: 200_000 }])
    const [row] = nodeCodeGrantStorage(root).read(integration) ?? []
    expect(row).toMatchObject({ code: METERED.code, group: 'spend' })
    expect(row).not.toHaveProperty('dailyBudget')
  })

  it('keeps every other figure of an integration, and a row that says no limit', () => {
    const root = userData()
    legacy(root, integration, [{ ...METERED, dailyBudget: 199_999 }, { ...METERED, group: 'other', dailyBudget: 250_000 }, { ...METERED, group: 'free', dailyBudget: 'no limit' }])
    expect(nodeCodeGrantStorage(root).read(integration)?.map((row) => row.dailyBudget)).toEqual([199_999, 250_000, 'no limit'])
  })

  it('leaves the rows of a site and of an extension as they are: their default is that number', () => {
    const root = userData()
    legacy(root, SITE, [{ ...METERED, dailyBudget: 200_000 }])
    legacy(root, extension, [{ ...METERED, dailyBudget: 200_000 }])
    expect(nodeCodeGrantStorage(root).read(SITE)?.[0]?.dailyBudget).toBe(200_000)
    expect(nodeCodeGrantStorage(root).read(extension)?.[0]?.dailyBudget).toBe(200_000)
  })

  it('writes the mark that says every figure in the file is the person\'s, so a figure chosen later at that number stays', () => {
    const root = userData()
    const storage = nodeCodeGrantStorage(root)
    legacy(root, integration, [{ ...METERED, dailyBudget: 200_000 }])
    const rows = storage.read(integration) ?? []
    storage.write(integration, rows.map((row) => ({ ...row, dailyBudget: 200_000 })))
    expect(JSON.parse(readFileSync(codesPath(root, integration), 'utf8'))).toMatchObject({ version: 1, chosenBudgets: true })
    expect(storage.read(integration)?.[0]?.dailyBudget).toBe(200_000)
  })

  it('reads a file without the mark again as before every time, until the browser writes it', () => {
    const root = userData()
    legacy(root, integration, [{ ...METERED, dailyBudget: 200_000 }])
    const storage = nodeCodeGrantStorage(root)
    expect(storage.read(integration)?.[0]).not.toHaveProperty('dailyBudget')
    expect(storage.read(integration)?.[0]).not.toHaveProperty('dailyBudget')
  })

  it('drives a ledger on the old file to no limit with no change by the person, and keeps a figure the person set', () => {
    const root = userData()
    const other = integrationPrincipal(SITE, 'other') ?? ''
    legacy(root, integration, [{ ...METERED, dailyBudget: 200_000 }])
    legacy(root, other, [{ ...METERED, dailyBudget: 50_000 }])
    const ledger = new CodeGrantLedger({ storage: nodeCodeGrantStorage(root), now: () => 1 })
    expect(ledger.granted(integration)[0]).not.toHaveProperty('dailyBudget')
    expect(ledger.granted(other)[0]?.dailyBudget).toBe(50_000)
  })

  it('reads the copy a private window is given the same way', () => {
    const root = userData()
    legacy(root, integration, [{ ...METERED, dailyBudget: 200_000 }])
    expect(privateCodeGrantStorage(root).read(integration)?.[0]).not.toHaveProperty('dailyBudget')
  })
})
