// A private window keeps the node's rows as the profile's own window does: where the package is allowed there, its node rows follow the person's node row. These start the package
// as the browser's standards do (`installIpfsPackage`), in a private session made from a profile that holds the packet.
import { readdirSync } from 'node:fs'
import type { App } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import { setPrivateWindows, setState } from '../../../../integrations/registry-edit.js'
import { clearNodeSettings } from '../../../../main/announce/node-settings-hook.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import type { IntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { builtinEnv, seedBuiltins } from '../../../../main/integrations/seed-builtins.js'
import { IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../../../main/integrations/tests/ipfs-packet.test-helpers.js'
import { installed, profile } from '../../../../main/integrations/tests/support.js'
import { createSubsystemContext, publishIntegrations } from '../../../../main/registry.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { installIpfsPackage } from '../index.js'

afterEach(() => { clearNodeSettings() })

const nodeRows = (service: IntegrationsService) => service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id)

/** A profile that holds the packet, with the person's node row set as `mode`, and the package allowed in private windows. */
function profileWithPacket (mode: 'on' | 'off'): string {
  const dir = profile()
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv())
  for (const code of IPFS_NODE_DECLARATION.codes) expect(service.install(installed(IPFS_NODE_DECLARATION, code, IPFS_PACKET_ORIGIN)).ok).toBe(true)
  installIpfsPacket(service)
  expect(service.change((rows) => setState(rows, { id: IPFS_NODE_ROW, key: 'ipfs' }, mode)).ok).toBe(true)
  for (const id of [`${IPFS_PACKET_ORIGIN}#ipfs`, `${IPFS_PACKET_ORIGIN}#${IPFS_NODE_DECLARATION.id}`]) expect(service.change((rows) => setPrivateWindows(rows, id, true)).ok).toBe(true)
  for (const node of nodeRows(service)) expect(service.change((rows) => setState(rows, node, 'on')).ok).toBe(true)
  return dir
}

describe('the node\'s rows in a private window', () => {
  it('follow the person\'s node row: with it Off, a private session whose package is allowed there has its node rows Off', () => {
    const dir = profileWithPacket('off')
    const session = createIntegrationsService({ userData: dir, privateSession: true, log: () => {} })
    expect(nodeRows(session).map((row) => row.state), 'the private session starts with the rows as the profile holds them').toEqual(['on', 'on', 'on'])
    const ctx = createSubsystemContext({} as unknown as App, true)
    publishIntegrations(ctx, session)
    installIpfsPackage(ctx, { folder: undefined, isPrivate: true, callInternal: () => undefined })
    expect(nodeRows(session).map((row) => row.state)).toEqual(['off', 'off', 'off'])
  })

  it('leaves the rows On when the person\'s node row is on, and writes nothing to the profile', () => {
    const dir = profileWithPacket('on')
    const before = readdirSync(dir, { recursive: true }).map(String).sort()
    const session = createIntegrationsService({ userData: dir, privateSession: true, log: () => {} })
    const ctx = createSubsystemContext({} as unknown as App, true)
    publishIntegrations(ctx, session)
    installIpfsPackage(ctx, { folder: undefined, isPrivate: true, callInternal: () => undefined })
    expect(nodeRows(session).map((row) => row.state)).toEqual(['on', 'on', 'on'])
    expect(readdirSync(dir, { recursive: true }).map(String).sort()).toEqual(before)
  })
})
