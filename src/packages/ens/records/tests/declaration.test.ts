// The record page is the one integration of the package that uses the person's keys, so it must be the one that answers no one: an integration that answers sites is never given the keys.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../../contracts/index.js'
import { providesOf } from '../../../../integrations/dependency-graph.js'
import { checkDeclaration } from '../../../../main/integrations/install-plan.js'
import { plannedUses } from '../../../../main/integrations/planned-uses.js'
import type { StandardsRead } from '../../../../main/integrations/planned-uses.js'
import { REACH_CLASS_BY_TYPE } from '../../../../main/integrations/reach-tables.js'
import { standardsWith } from '../../../../main/integrations/tests/plan-support.js'
import { sourcesUnder, ROOT } from '../../../tests/privilege-scan.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { ENS_DECLARATION } from '../../integration/declaration.js'
import { ensManifest } from '../../manifest.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ENTRY, ENS_RECORDS_ID } from '../declaration.js'
import { KEYS_GROUPS, SEND_GROUPS } from '../set-record.js'

const ORIGIN = 'https://ens.orivon.eth'
const standards: StandardsRead = standardsWith([])
const checks = (declaration: Integration): readonly string[] => checkDeclaration(declaration, { origin: ORIGIN, entries: [], standards, revocationFor: () => undefined }).map((refusal) => refusal.code)

describe('the record page', () => {
  it('is a dashboard, which acts as a site does, with a page of its own, and answers no code', () => {
    expect(ENS_RECORDS_DECLARATION).toMatchObject({ type: 'dashboard', id: ENS_RECORDS_ID, entry: ENS_RECORDS_ENTRY })
    expect(REACH_CLASS_BY_TYPE[ENS_RECORDS_DECLARATION.type]).toBe('open')
    expect(providesOf(ENS_RECORDS_DECLARATION)).toEqual([])
  })

  it('uses the nodes to read, and the account and the broadcast only as the person confirms each, both left off until asked', () => {
    expect(ENS_RECORDS_DECLARATION.uses).toMatchObject([{ code: 'ETH_NET_0_1_READONLY' }, { code: 'ETH_0_1', optional: true }, { code: 'ETH_NET_0_1', optional: true }])
    expect(plannedUses(ENS_RECORDS_DECLARATION, standards).map((use) => use.reachesKeys)).toEqual([false, true, false])
  })

  it('passes the checks an install makes, and the rule that refuses an integration which answers others the keys has nothing to refuse of it', () => {
    expect(checks(ENS_RECORDS_DECLARATION)).toEqual([])
  })

  it('is a row of its own: the manifest declares it beside the resolver, which declares no use of the keys', () => {
    const manifest = JSON.parse(ensManifest(['ens.html', 'icon.svg'])) as { integrations: Array<{ id: string, uses: Array<{ code: string }> }> }
    expect(manifest.integrations.map((each) => each.id)).toEqual([ENS_DECLARATION.id, ENS_RECORDS_ID])
    expect(manifest.integrations[0]?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
  })
})

describe('the groups the record page asks for', () => {
  const registry = createOfficialRegistry()

  it('are groups its two optional codes define, and leave out the series, the plan and the batch of the keys code and what only reads the chain', () => {
    expect(ENS_RECORDS_DECLARATION.uses?.filter((use) => use.optional === true).map((use) => use.code)).toEqual(['ETH_0_1', 'ETH_NET_0_1'])
    for (const group of KEYS_GROUPS) expect(registry.groupsFor('ETH_0_1'), group).toContain(group)
    for (const group of SEND_GROUPS) expect(registry.groupsFor('ETH_NET_0_1'), group).toContain(group)
    const keys = [...registry.functionsFor('ETH_0_1', KEYS_GROUPS)]
    expect(keys).toEqual(expect.arrayContaining(['getAddresses', 'signTransaction']))
    expect(keys).not.toEqual(expect.arrayContaining(['sendSeries']))
    expect([...registry.functionsFor('ETH_NET_0_1', SEND_GROUPS)]).toEqual(['sendRawTransaction'])
    // The narrowing is real: the codes define groups the page never asks for.
    expect(registry.groupsFor('ETH_0_1').filter((group) => !KEYS_GROUPS.includes(group)).length).toBeGreaterThan(0)
    expect(registry.groupsFor('ETH_NET_0_1').filter((group) => !SEND_GROUPS.includes(group)).length).toBeGreaterThan(0)
  })
})

describe('the resolver of the package', () => {
  const resolverSources = sourcesUnder('src/packages/ens/integration')

  it('names no code of the keys or of the broadcast, and imports nothing of the record page', () => {
    expect(resolverSources.length).toBeGreaterThan(10)
    const offending = resolverSources.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').flatMap((line) => /\bETH_0_1\b|\bETH_NET_0_1\b|\.\.\/records\//.test(line) ? [`${path}: ${line.trim()}`] : []))
    expect(offending).toEqual([])
  })
})
