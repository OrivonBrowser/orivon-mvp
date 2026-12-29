// A chain that serves the load of a website in a tunnel's profile is asked only of the providers that hold such a call to that tunnel (`servesTunnel`), and
// every provider it reaches is told the tunnel among the parties of the call it serves.

import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ServedParties, StandardRouter } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const VERIFIER = 'internal:verifier'
const LOAD = 'load of bisq.eth'

interface Seen { readonly id: string, readonly parties: ServedParties | undefined }

/** A router over providers that answer 7, and the provider and parties of each call, in order. */
function setup (...made: ReadonlyArray<{ readonly id: string, readonly servesTunnel?: true }>): { readonly router: StandardRouter, readonly seen: Seen[], readonly said: string[] } {
  const seen: Seen[] = []
  const said: string[] = []
  let router: StandardRouter | undefined
  const providers: CodeProvider[] = made.map((one) => ({
    id: one.id, name: one.id, where: 'this computer', codes: [NET], ...(one.servesTunnel === undefined ? {} : { servesTunnel: one.servesTunnel }),
    call: async (_code, _fn, _args, context) => { seen.push({ id: one.id, parties: router?.partiesOf(context) }); return 7 }
  }))
  router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule]).asView(), providers: { providersFor: () => providers, coreFor: () => [] }, now: Date.now, say: (line) => { said.push(line) } })
  return { router, seen, said }
}

async function ended (promise: Promise<unknown>): Promise<string> {
  try {
    return String(await promise)
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('the providers asked for a chain that serves a website in a tunnel\'s profile', () => {
  it('skips a provider that does not hold such a call to the tunnel, and goes on to the next that does', async () => {
    const { router, seen } = setup({ id: 'plain' }, { id: 'holds', servesTunnel: true })
    expect(await ended(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel: 'nym' }))).toBe('7')
    expect(seen.map((one) => one.id)).toEqual(['holds'])
  })

  it('answers unavailable when no provider holds a call to the tunnel, and asks none of them', async () => {
    const { router, seen } = setup({ id: 'plain' })
    expect(await ended(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel: 'socks5' }))).toBe('unavailable')
    expect(seen).toEqual([])
  })

  it('says once for each code and tunnel that no provider holds a call to the tunnel, naming the code and the tunnel and never the party the chain serves', async () => {
    const { router, said } = setup({ id: 'plain' })
    for (const tunnel of ['socks5', 'socks5', 'nym', 'socks5', 'nym'] as const) {
      expect(await ended(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel }))).toBe('unavailable')
    }
    expect(said).toHaveLength(2)
    expect(said.map((line) => [line.includes(NET), line.includes('socks5'), line.includes('nym')])).toEqual([[true, true, false], [true, false, true]])
    expect(said.join('\n'), 'the line names no site, name or party').not.toContain('bisq')
  })

  it('says nothing for a chain that serves no tunnel, for a tunnel a provider holds, or for a code no provider answers', async () => {
    const plain = setup({ id: 'plain' })
    expect(await ended(plain.router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD }))).toBe('7')
    const holds = setup({ id: 'plain' }, { id: 'holds', servesTunnel: true })
    expect(await ended(holds.router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel: 'nym' }))).toBe('7')
    const none = setup()
    expect(await ended(none.router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel: 'nym' }))).toBe('unavailable')
    expect([plain.said, holds.said, none.said]).toEqual([[], [], []])
  })

  it('asks every provider, in the order, for a chain that serves no tunnel', async () => {
    const { router, seen } = setup({ id: 'plain' }, { id: 'holds', servesTunnel: true })
    expect(await ended(router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD }))).toBe('7')
    expect(seen.map((one) => one.id)).toEqual(['plain'])
  })

  it('tells the provider the tunnel among the parties, and no tunnel when there is none', async () => {
    const { router, seen } = setup({ id: 'holds', servesTunnel: true })
    await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD, tunnel: 'integration' })
    await router.callInternal(VERIFIER, NET, 'getBlockHeight', [], { onBehalfOf: LOAD })
    expect(seen.map((one) => one.parties)).toEqual([
      { caller: VERIFIER, onBehalfOf: LOAD, internal: true, tunnel: 'integration' },
      { caller: VERIFIER, onBehalfOf: LOAD, internal: true }
    ])
  })
})
