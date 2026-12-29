// A start judges the record of an installed integration against what the broker's ledger holds. A ledger file that is there and cannot be read holds rows nobody knows: the start leaves the record as it is,
// and grants nothing from the file. Only a file that is missing, or read and found not to hold a group, is a group the ledger lacks, which the start takes out of the record.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantStorage } from '../../../broker/grants/code-grant-storage.js'
import { nodeCodeGrantStorage } from '../../../broker/grants/node-code-grant-storage.js'
import { originHash } from '../../../broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createInstallRunner } from '../install-runner.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const file = tradeFile()
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''
const LISTED = [{ code: 'LLM_0_1', groups: ['respond'] }]

/** An integration installed with one group, and a start whose ledger reads its file from `storage`, a fresh ledger as a new run has. */
async function startOver (storage: CodeGrantStorage) {
  const made = createRig({ site: { integrations: [standardDeclaration(file, { uses: [{ code: 'LLM_0_1', why: 'To answer.', optional: true }] })], files: { 'trade.json': file } } })
  rigs.push(made)
  expect(await createInstallRunner({ ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  expect(made.integrations.grants.get(principal)?.uses).toEqual(LISTED)
  const lines: string[] = []
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  const ledger = new CodeGrantLedger({ storage, now: () => 1000, log: (line) => { lines.push(line) } })
  const use = createUseCapability({ ledger, standards: made.registry.view, now: () => 1000, canonical: (origin) => origin })
  const rules = { integrations: { entries: made.integrations.entries, grants: made.integrations.grants, change: made.integrations.change, privateSession: false }, standards: { view: made.registry.view }, use, refuseStarts: () => {}, log: (line: string) => { lines.push(line) } }
  return { made, rules, lines, noted, ledger }
}

const profileDir = (): string => mkdtempSync(join(tmpdir(), 'orivon-rules-unreadable-'))

/** A storage whose file is there and cannot be read; each write or delete over it is counted. */
const unreadable = (): CodeGrantStorage & { readonly touched: string[] } => {
  const touched: string[] = []
  return {
    touched,
    read: () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }) },
    write: () => { touched.push('write') },
    delete: () => { touched.push('delete') },
    listPrincipals: () => [principal]
  }
}

describe('a start whose ledger file could not be read', () => {
  it('leaves the record listing its groups, and says in the log that it could not read the permissions', async () => {
    const { made, rules, lines, noted } = await startOver(unreadable())
    recheckInstalledRules(rules)
    expect(made.integrations.grants.get(principal)?.uses).toEqual(LISTED)
    expect(lines.filter((line) => line.includes('could not be read'))).not.toHaveLength(0)
    expect(noted.filter((problem) => problem.code === 'listed-groups-not-held')).toEqual([])
  })

  it('holds no grant from the file, and writes nothing over it', async () => {
    const storage = unreadable()
    const { rules, ledger } = await startOver(storage)
    recheckInstalledRules(rules)
    expect(ledger.granted(principal)).toEqual([])
    expect(storage.touched).toEqual([])
  })

  it('leaves the record listing its groups for a file of a newer version, and the file as it was', async () => {
    const dir = profileDir()
    mkdirSync(join(dir, 'grants', originHash(principal)), { recursive: true })
    const newer = JSON.stringify({ version: 2, principal, grants: [{ code: 'LLM_0_1', group: 'respond', grantedAt: 5, askedAtInstall: true }] })
    const path = join(dir, 'grants', originHash(principal), 'codes.json')
    writeFileSync(path, newer)
    const { made, rules } = await startOver(nodeCodeGrantStorage(dir))
    recheckInstalledRules(rules)
    expect(made.integrations.grants.get(principal)?.uses).toEqual(LISTED)
    expect(readFileSync(path, 'utf8')).toBe(newer)
  })

  it('takes the group out of the record for a file that is missing, which is a ledger that holds none', async () => {
    const dir = profileDir()
    const { made, rules } = await startOver(nodeCodeGrantStorage(dir))
    recheckInstalledRules(rules)
    expect(made.integrations.grants.get(principal)?.uses).toEqual([{ code: 'LLM_0_1', groups: [] }])
  })
})
