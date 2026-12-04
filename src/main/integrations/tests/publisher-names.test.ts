// The reads a publisher is made of, asked through the real router: who controls the name of a site and what its default record names, answered by the first resolver of
// the name's namespace in the person's order on the route of the site's origin, and read into a publisher only when both were proven.

import { describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { createRegistryProviders } from '../../standards/registry-providers.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../../standards/builtin-providers/environment.js'
import { createEnsNamesProvider, ENS_PROVIDER_ID } from '../../standards/builtin-providers/names.js'
import { createIntegrationsService } from '../integrations-service.js'
import { ENS_ID } from '../builtins/name-resolution.js'
import { createPublisherReader } from '../publisher-reader.js'
import { publisherNamesOver } from '../publisher-names.js'
import { seedBuiltins } from '../seed-builtins.js'
import { profile } from './support.js'

const ORIGIN = 'https://shop.eth'
const OWNER = `0x${'ab'.repeat(20)}`
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const proof = { by: 'Helios', proven: true, block: 21 }

const ownerReply = (provenance: { by: string, proven: boolean, block?: number } = proof): HostReplies['name-owner'] => ({ ok: true, owner: OWNER.toUpperCase().replace('0X', '0x'), wrapped: false, registry: 'v1', entry: 'shop.eth', ipnsKey: KEY, provenance })
const recordsReply = (provenance: { by: string, proven: boolean, block?: number } = proof): HostReplies['name-records'] => ({ ok: true, ownerDefault: { type: 'ipns', value: `ipns://${KEY}` }, records: [], provenance })

function world (owner: HostReplies['name-owner'] = ownerReply(), records: HostReplies['name-records'] = recordsReply()) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const standards = createStandardsService({ now: Date.now })
  const table = createRegistryProviders({ integrations: { ...service, revocationOf: () => undefined }, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
  standards.providers.govern(table)
  const unused = (): never => { throw new Error('unexpected request') }
  const verifierNameOwner = vi.fn(async () => owner)
  const verifierNameRecords = vi.fn(async () => records)
  const verifier = { verifierEthRpc: unused, verifierNamePayTo: unused, verifierNameOwner, verifierNameRecords } as unknown as BuiltinVerifier
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  standards.providers.add(createEnsNamesProvider(verifier, env))
  table.bind(ENS_ID, ENS_PROVIDER_ID)
  const names = publisherNamesOver({ router: standards.router, providers: standards.providers })
  return { service, names, verifierNameOwner, verifierNameRecords, reader: createPublisherReader({ names }) }
}

describe('the reads of a name, through the person\'s resolvers', () => {
  it('know which namespaces a resolver answers who controls a name for', () => {
    const { names, service } = world()
    expect(names.answersOwner('.eth')).toBe(true)
    expect(names.answersOwner('.sol')).toBe(false)
    service.change((entries) => setState(entries, { id: ENS_ID, key: '.eth' }, 'off'))
    expect(names.answersOwner('.eth')).toBe(false)
  })

  it('ask the resolver of the name\'s namespace on the route of the site, and bring back what it proved', async () => {
    const { names, verifierNameOwner, verifierNameRecords } = world()
    expect(await names.owner(ORIGIN, 'shop.eth', 5_000)).toEqual({ owner: OWNER, provenance: proof })
    expect(await names.records(ORIGIN, 'shop.eth', 5_000)).toEqual({ ownerDefault: { type: 'ipns', value: `ipns://${KEY}` }, records: [], provenance: proof })
    expect(verifierNameOwner).toHaveBeenCalledWith(ORIGIN, 'shop.eth', expect.any(Number), expect.anything())
    expect(verifierNameRecords).toHaveBeenCalledWith(ORIGIN, 'shop.eth', expect.any(Number), expect.anything(), undefined)
  })

  it('fail as the resolver does when a name has no resolver of its namespace', async () => {
    const { names } = world()
    await expect(names.owner('https://shop.sol', 'shop.sol', 5_000)).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('the publisher of a name read through them', () => {
  it('is the account in lower case and the IPNS key the default record names, at the earlier block', async () => {
    const { reader } = world(ownerReply({ by: 'Helios', proven: true, block: 30 }), recordsReply({ by: 'Helios', proven: true, block: 21 }))
    expect(await reader(ORIGIN)).toEqual({ ok: true, publisher: { kind: 'owner', owner: OWNER, key: KEY }, block: 21 })
  })

  it('is no answer when either read was not proven: the publisher is never taken from a word nobody proved', async () => {
    const unproven = { by: 'a public node', proven: false }
    expect(await world(ownerReply(unproven), recordsReply()).reader(ORIGIN)).toMatchObject({ ok: false })
    expect(await world(ownerReply(), recordsReply(unproven)).reader(ORIGIN)).toMatchObject({ ok: false })
  })

  it('is no answer when the resolver failed, and cannot be observed for a name of a namespace no resolver answers for', async () => {
    expect(await world({ ok: false, failure: 'unavailable', reason: 'no node answered' }).reader(ORIGIN)).toMatchObject({ ok: false })
    expect(await world().reader('https://shop.sol')).toEqual({ ok: true, publisher: { kind: 'unobservable' } })
  })
})
