import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { ModuleFacts, PageList } from '../page-rows.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const MODULES: readonly ModuleFacts[] = [{ code: 'IPFS_0_1', title: 'IPFS', kind: 'network-node' }]

function withMine (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1'), builtIn('swarm-node', 'network-node', 'IPFS_0_1'), builtIn('ens', 'name-resolution', '.eth')])
  expect(service.install(installed(nodeDeclaration('mine', ['IPFS_0_1']), 'IPFS_0_1')).ok).toBe(true)
  return service
}

async function listOver (service: IntegrationsService, extra: Partial<IntegrationsDomainDeps> = {}): Promise<PageList> {
  const domain = integrationsDomain({ service, modules: MODULES, ...extra })
  return await domain.handle({ type: 'list' }, caller) as PageList
}

const rowOf = (list: PageList, id: string) => list.rows.find((row) => row.id === id)

describe('the integrations domain: the mark of each row', () => {
  it('lists the mark the Web3 Score providers earned each integration, asked row by row, and none on a row without marks in a build without them', async () => {
    const service = withMine()
    const markOf = vi.fn((entry: { id: string }) => entry.id === 'builtin:ipfs-node' ? { level: 4 as const, by: 'Attila' } : { level: null, why: 'no-score' as const })
    const marked = await listOver(service, { marks: { markOf } })
    expect(rowOf(marked, 'builtin:ipfs-node')?.mark).toEqual({ level: 4, by: 'Attila' })
    expect(rowOf(marked, 'builtin:ens')?.mark).toEqual({ level: null, why: 'no-score' })
    expect(marked.rows.every((row) => row.mark !== undefined)).toBe(true)
    expect(rowOf(await listOver(service), 'builtin:ipfs-node')).not.toHaveProperty('mark')
  })

  it('lists every row of a built-in and of an installed integration by the same rule', async () => {
    const service = withMine()
    const seen: string[] = []
    await listOver(service, { marks: { markOf: (entry) => { seen.push(`${entry.builtIn ? 'built-in' : 'installed'} ${entry.id}`); return undefined } } })
    expect(seen).toContain('built-in builtin:ipfs-node')
    expect(seen.some((each) => each.startsWith('installed '))).toBe(true)
  })
})
