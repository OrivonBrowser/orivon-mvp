// Which lookup the check of a CCIP-Read gateway (the light client's and a page's), of a source an integration brought and of a server a record names judges a name by, for each way the host reaches the network.

import { describe, expect, it } from 'vitest'
import type { HostConfig } from '../protocol.js'
import { endpointTransport, pageCcipDeps, recordTransport } from '../protocols.js'
import type { HostDeps } from '../service.js'

const own = async (): Promise<readonly string[]> => ['10.0.0.1']
const relayed = async (): Promise<readonly string[]> => ['93.184.216.34']

function deps (extra: Partial<HostDeps> = {}): HostDeps {
  return { resolveHost: own, fetch: async () => new Response(), ccipFetch: async () => new Response(), ...extra } as unknown as HostDeps
}

describe('the lookup the check of a CCIP-Read gateway uses', () => {
  it('is the one the host was given for the check, when it was given one', () => {
    expect(pageCcipDeps({ ccipDirect: false } as HostConfig, deps({ resolveForCheck: relayed })).resolveHost).toBe(relayed)
  })

  it('is the host\'s own when it was given none', () => {
    expect(pageCcipDeps({ ccipDirect: false } as HostConfig, deps()).resolveHost).toBe(own)
  })

  it('is left to the far end of a tunnel, which looks the name up, however the check was given', () => {
    expect(pageCcipDeps({ ccipDirect: false, front: { port: 1 } } as unknown as HostConfig, deps({ resolveForCheck: relayed })).farEnd).toBe(true)
  })
})

describe('the lookup the check of a source an integration brought and of a server a record names uses', () => {
  it('is the one the host was given for the check, as the check of a CCIP-Read gateway is', () => {
    const config = { ccipDirect: false } as HostConfig
    expect(endpointTransport(config, deps({ resolveForCheck: relayed })).resolveHost).toBe(relayed)
    expect(recordTransport(config, deps({ resolveForCheck: relayed })).resolveHost).toBe(relayed)
  })

  it('is the host\'s own when it was given none', () => {
    const config = { ccipDirect: false } as HostConfig
    expect(endpointTransport(config, deps()).resolveHost).toBe(own)
    expect(recordTransport(config, deps()).resolveHost).toBe(own)
  })
})

describe('the lookup the check of a CCIP-Read request a page caused uses', () => {
  it('is the one the host was given for the check, as the light client\'s own is, so a name is never looked up outside the proxy', () => {
    expect(pageCcipDeps({ ccipDirect: false } as HostConfig, deps({ resolveForCheck: relayed })).resolveHost).toBe(relayed)
  })

  it('is the host\'s own when it was given none', () => {
    expect(pageCcipDeps({ ccipDirect: false } as HostConfig, deps()).resolveHost).toBe(own)
  })
})
