// What the IPFS package's section of the bug report says of the node's API port, read from the broker's listeners as the package starts (`installIpfsPackage`): the node's own page holds it, another principal's page does,
// or no integration's page does. A program outside the browser is not a listener the broker knows, so it reads as the last.
import type { App } from 'electron'
import { afterEach, describe, expect, it } from 'vitest'
import type { Broker } from '../../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { clearReportSections, packageSections } from '../../../../main/diagnostics/package-sections.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { createSubsystemContext, publishBroker } from '../../../../main/registry.js'
import { IPFS_PACKET } from '../../listing.js'
import { IPFS_NODE_DECLARATION_ID, NODE_API_PORT } from '../../node/declaration.js'
import { installIpfsPackage } from '../index.js'

afterEach(() => { clearReportSections() })

const NODE = integrationPrincipal(originOf(IPFS_PACKET), IPFS_NODE_DECLARATION_ID) as string
const ANOTHER = integrationPrincipal('https://another.example', 'listens') as string

/** A broker that knows only who listens on which port. */
function brokerWith (listening: Array<[string, number]>): Broker {
  const portsOf = (keep: (principal: string) => boolean): ReadonlySet<number> => new Set(listening.filter(([principal]) => keep(principal)).map(([, port]) => port))
  return { app: { heldSync: () => true, listenPortsSync: (principal: string) => portsOf((key) => key === principal), listenedPortsSync: () => portsOf(() => true) } } as unknown as Broker
}

function reportedWith (listening: Array<[string, number]> | undefined): unknown {
  const ctx = createSubsystemContext({} as unknown as App, true)
  if (listening !== undefined) publishBroker(ctx, brokerWith(listening))
  installIpfsPackage(ctx, { folder: undefined, isPrivate: true })
  return packageSections().ipfs?.['apiPort']
}

describe('the node\'s API port in the IPFS package\'s section of the report', () => {
  it('states held while the node\'s own page listens on it', () => {
    expect(reportedWith([[NODE, NODE_API_PORT]])).toBe('held')
  })

  it('states taken while another principal\'s page listens on it, and the node\'s page does not', () => {
    expect(reportedWith([[ANOTHER, NODE_API_PORT]])).toBe('taken')
  })

  it('states not-held while no integration\'s page listens on it, whatever else does', () => {
    expect(reportedWith([])).toBe('not-held')
    expect(reportedWith([[ANOTHER, NODE_API_PORT + 1]])).toBe('not-held')
  })

  it('states nothing while the broker is not up', () => {
    expect(reportedWith(undefined)).toBeUndefined()
  })
})
