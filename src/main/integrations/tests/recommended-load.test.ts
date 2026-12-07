import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { ETHFS_DECLARATION } from '../../../packages/ethfs/integration/declaration.js'
import { applyLoadOrder, loadOrderOf, loadingSource } from '../builtins/loading.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PageList } from '../page-rows.js'
import { recommendedLoadOrder } from '../recommended-load.js'
import { IPFS_GATEWAYS_ROW, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket, ipfsPackageNames } from './ipfs-packet.test-helpers.js'
import { installed, profile } from './support.js'

const ETHFS_ORIGIN = 'https://files.example'
const ETHFS_ROW = `${ETHFS_ORIGIN}#${ETHFS_DECLARATION.id}@ethfs`
const OTHER_ORIGIN = 'https://mirror.example'
const caller = { page: 'settings' as const, contents: {} as WebContents }

/** A fresh profile after its first start: the built-in rows, the IPFS package's rows (the node early, the gateways late) and a package of one early row. */
function fresh (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns(loadingSource())
  installIpfsPacket(service)
  for (const facts of declaredRowsOf(ETHFS_DECLARATION)) expect(service.install(installed(ETHFS_DECLARATION, facts.record, ETHFS_ORIGIN, { row: { record: facts.record } })).ok).toBe(true)
  return service
}

const listing = (...origins: string[]) => ({ carried: (origin: string) => origins.includes(origin), listed: () => origins.map((origin) => ({ name: origin, origin })) })

describe('the order the browser recommends for the load order', () => {
  it('has the owner first, the carried rows tried first, those tried after them, then the web servers, packages in the order the build lists them', () => {
    const entries = fresh().entries()
    expect(recommendedLoadOrder(entries, listing(IPFS_PACKET_ORIGIN, ETHFS_ORIGIN))).toEqual(['owner', IPFS_NODE_ROW, ETHFS_ROW, IPFS_GATEWAYS_ROW, 'https', 'http'])
    expect(recommendedLoadOrder(entries, listing(ETHFS_ORIGIN, IPFS_PACKET_ORIGIN))).toEqual(['owner', ETHFS_ROW, IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, 'https', 'http'])
  })

  it('is the order a fresh profile holds, whatever order the person has put the rows in', () => {
    const service = fresh()
    const first = loadOrderOf(service.entries()).map((row) => row.id)
    expect(first).toEqual(recommendedLoadOrder(service.entries(), listing(IPFS_PACKET_ORIGIN, ETHFS_ORIGIN)))
    expect(service.change(applyLoadOrder(loadOrderOf(service.entries()).reverse())).ok).toBe(true)
    expect(loadOrderOf(service.entries()).map((row) => row.id)).not.toEqual(first)
    expect(recommendedLoadOrder(service.entries(), listing(IPFS_PACKET_ORIGIN, ETHFS_ORIGIN))).toEqual(first)
  })

  it('leaves out the rows of a package the build does not carry, and the rows a person installed', () => {
    const service = fresh()
    expect(service.install(installed(ETHFS_DECLARATION, 'ethfs', OTHER_ORIGIN, { row: { record: 'ethfs' } })).ok).toBe(true)
    expect(recommendedLoadOrder(service.entries(), listing(IPFS_PACKET_ORIGIN))).toEqual(['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, 'https', 'http'])
  })

  it('is the built-in rows alone when the build lists no package', () => {
    expect(recommendedLoadOrder(fresh().entries(), {})).toEqual(['owner', 'https', 'http'])
  })

  it('reaches the page as the list reply gives it', async () => {
    const names = ipfsPackageNames()
    const domain = integrationsDomain({ service: fresh(), modules: [], packages: { names, protocols: BUILTIN_PROTOCOLS, ...listing(IPFS_PACKET_ORIGIN) } })
    const reply = await domain.handle({ type: 'list' }, caller) as PageList
    expect(reply.recommendedLoad).toEqual(['owner', IPFS_NODE_ROW, IPFS_GATEWAYS_ROW, 'https', 'http'])
    expect((await integrationsDomain({ service: fresh(), modules: [] }).handle({ type: 'list' }, caller) as PageList).recommendedLoad).toEqual(['owner', 'https', 'http'])
  })
})
