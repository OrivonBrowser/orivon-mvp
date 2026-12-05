import { describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import { createChannelHub } from '../channel-hub.js'
import type { HostProcessAdapter } from '../host-process.js'
import type { CheckNetworks } from '../../integrations/node-hosting.js'

const READ = 'ETH_NET_0_1_READONLY'
const OTHER = 'BTC_NET_0_1'
const TESTED = integrationPrincipal('https://crypto.example', 'crypto') as Principal
const DECLARED = { provides: [], uses: [READ, OTHER] }
const view = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[]).asView()

/** The chain a test describes: it answers the id of the chain and refuses every other read. */
const chain: CheckNetworks = {
  [READ]: async (fn) => {
    if (fn === 'chainId') return 1
    throw new Error(`the test chain does not answer ${fn}`)
  }
}

/** `installed`: the host is the installed integration's, a row of the registry that may run. */
function rig (installed = false) {
  const ledger = new CodeGrantLedger({ now: () => Date.now() })
  const use = createUseCapability({ ledger, standards: view, now: () => Date.now(), canonical: (origin) => origin })
  const router = createStandardRouter({ registry: view, providers: { providersFor: () => [], coreFor: () => [] }, now: () => Date.now() })
  const hub = createChannelHub({
    start: async () => ({ ok: false, reason: 'unknown' }),
    principalOfPort: () => undefined,
    routeOfPort: () => undefined,
    broker: () => use,
    router: () => router.forBroker,
    declared: () => installed ? DECLARED : undefined,
    registry: view,
    mayRun: () => installed,
    strike: () => undefined
  })
  const sent: ToIntegration[] = []
  let listener: ((data: unknown) => void) | undefined
  const document = {
    postMessage: (message: ToIntegration) => { sent.push(message) },
    on: (event: string, listen: (data: unknown) => void) => { if (event === 'message') listener = listen; return document },
    opened: Promise.resolve({ ok: true }),
    port: undefined,
    exited: false
  }
  const answered = (id: number): Extract<ToIntegration, { type: 'answer' }> | undefined => sent.find((message): message is Extract<ToIntegration, { type: 'answer' }> => message.type === 'answer' && message.id === id)
  const ask = async (message: unknown, id: number): Promise<Extract<ToIntegration, { type: 'answer' }>> => {
    listener?.(message)
    for (let turn = 0; turn < 50 && answered(id) === undefined; turn += 1) await new Promise((resolve) => setImmediate(resolve))
    const reply = answered(id)
    if (reply === undefined) throw new Error('no answer')
    return reply
  }
  return { hub, document: document as unknown as HostProcessAdapter, ask, use, ledger }
}

describe('the host an install tests, with no grant and nothing answering', () => {
  it('is given no handle for a code it uses when no network is brought: the browser answers a host with no grant nothing', async () => {
    const { hub, document, ask } = rig()
    hub.expecting(TESTED, DECLARED, (code) => view.functionsFor(code))
    hub.attach(TESTED, document)
    expect(await ask({ type: 'use', id: 1, codes: [READ] }, 1)).toMatchObject({ ok: true, value: [null] })
  })

  it('is answered by the network the test brought: a handle on the functions of the code, and the chain the test describes', async () => {
    const { hub, document, ask } = rig()
    hub.expecting(TESTED, DECLARED, (code) => view.functionsFor(code), chain)
    hub.attach(TESTED, document)
    const handle = await ask({ type: 'use', id: 1, codes: [READ] }, 1)
    expect(handle).toMatchObject({ ok: true, value: [{ code: READ, functions: expect.arrayContaining(['chainId', 'getBalance']) as unknown }] })
    expect(handle.ok && (handle.value as Array<{ functions: string[] }>)[0]?.functions).toEqual(view.functionsFor(READ))
    expect(await ask({ type: 'call-code', id: 2, code: READ, fn: 'chainId', args: [] }, 2)).toMatchObject({ ok: true, value: 1 })
  })

  it('is refused unavailable for a read the network does not answer, and denied for a function the code does not have', async () => {
    const { hub, document, ask } = rig()
    hub.expecting(TESTED, DECLARED, (code) => view.functionsFor(code), chain)
    hub.attach(TESTED, document)
    expect(await ask({ type: 'call-code', id: 1, code: READ, fn: 'getBalance', args: ['0x0000000000000000000000000000000000000000', 'latest'] }, 1)).toMatchObject({ ok: false, code: 'unavailable' })
    expect(await ask({ type: 'call-code', id: 2, code: READ, fn: 'broadcastTransaction', args: ['0x00'] }, 2)).toMatchObject({ ok: false, code: 'denied' })
  })

  it('leaves every other code, and a code it does not declare, to the browser', async () => {
    const { hub, document, ask } = rig()
    hub.expecting(TESTED, DECLARED, (code) => view.functionsFor(code), chain)
    hub.attach(TESTED, document)
    expect(await ask({ type: 'use', id: 1, codes: [OTHER] }, 1)).toMatchObject({ ok: true, value: [null] })
    expect(await ask({ type: 'call-code', id: 2, code: 'WEB3_SCORE_0_1', fn: 'websiteScore', args: ['x.eth'] }, 2)).toMatchObject({ ok: false, code: 'denied' })
  })

  it('brings the network to the host expected, never to the host an install left behind', async () => {
    const { hub, document, ask } = rig(true)
    const withdraw = hub.expecting(TESTED, DECLARED, (code) => view.functionsFor(code), chain)
    withdraw()
    hub.attach(TESTED, document)
    expect(await ask({ type: 'use', id: 1, codes: [READ] }, 1)).toMatchObject({ ok: true, value: [null] })
  })
})
