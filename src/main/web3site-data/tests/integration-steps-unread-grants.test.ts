import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { integrationSteps } from '../integration-steps.js'

// What a Delete forgets of the integrations of a site when grants.json holds a record this build cannot read: the real registry over a profile
// folder, so the principals the steps spare are the ones the store says the record names.
const ORIGIN = 'https://site.example'
const KEPT = `integration:${ORIGIN}#future`
const RAN = `integration:${ORIGIN}#ran`
const record = (text: string): string => `{"version":1,"grants":[${text}]}`
const FUTURE = `{ "principal": "${KEPT}",  "origin": "${ORIGIN}", "declarationId": "future", "type": "teleport", "big": 12345678901234567890 }`

function stepsOver (grants: string) {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-grants-'))
  mkdirSync(join(userData, 'integrations'))
  writeFileSync(join(userData, 'integrations', 'grants.json'), grants)
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  const forgetCodeFiles = vi.fn(async () => {})
  const connections = { forget: vi.fn(), forgetPrincipals: vi.fn() }
  const steps = integrationSteps({
    chosen: [],
    integrations: () => service,
    principalsKeepingFor: () => [ORIGIN, KEPT, RAN],
    forgetCodeFiles,
    connections: () => connections,
    permissionsFailed: new Set(),
    broker: () => undefined,
    remove: async () => ({ ok: true }),
    releaseIfLast: async () => 'stays'
  })
  return { steps, forgetCodeFiles, connections }
}

describe('what a Delete forgets of a site whose grants.json holds a record this build cannot read', () => {
  it('spares the files and the wallet choices of the principal the record names, and forgets the others', async () => {
    const { steps, forgetCodeFiles, connections } = stepsOver(record(FUTURE))
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0] as unknown)).toEqual([ORIGIN, RAN])
    await steps.walletConnections.run(ORIGIN)
    expect(connections.forget).toHaveBeenCalledExactlyOnceWith(ORIGIN, [KEPT])
  })

  it('spares them as before when the record is read again by a build that can, and the integration is installed', async () => {
    const { steps, forgetCodeFiles } = stepsOver(record(''))
    await steps.keptFiles.run(ORIGIN)
    expect(forgetCodeFiles.mock.calls.map((call) => call[0] as unknown)).toEqual([ORIGIN, KEPT, RAN])
  })
})
