// An extension's own page calling `use.*` over the control channel: the caller is the extension's principal, derived from the
// sending frame in main and never from the payload, and every other method and every other frame is refused as before. The broker
// half (what the principal holds) is the real use capability over the real ledger; the router and the question are doubles.

import { describe, expect, it } from 'vitest'
import type { ControlMethod } from '../ipc-validation.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { fail } from '../../errors.js'
import { createUseCapability } from '../../capabilities/use.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { extensionPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer, UseCall, UseCtx } from '../../use-contracts.js'
import { handleControlRequest } from '../ipc.js'
import { APP, envelope, fakePortPair, fakeTransport, frameFor, stubBroker, subframeFor } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const PRINCIPAL = extensionPrincipal(ID) ?? ''
const NET = 'BTC_NET_0_1'

/** The broker's own `canonical`: it refuses everything that is not a web origin, the extension's principal included. */
const canonical = (origin: string): string => {
  if (!/^https?:\/\//.test(origin)) throw fail('internal', 'broker method called with a string that is not an origin')
  return origin
}

function world () {
  const calls: BrokerCall[] = []
  const ledger = new CodeGrantLedger({ now: Date.now })
  const registry = createStandardRegistry([moduleJson() as StandardModule])
  const real = createUseCapability({ ledger, standards: registry, now: Date.now, canonical })
  const broker = stubBroker(calls, { use: real })
  const transport = fakeTransport(fakePortPair().pair)
  const routed: UseCall[] = []
  const asked: string[] = []
  const heldAsked: string[] = []
  const ctx: UseCtx & { requestGrant: undefined } = {
    requestGrant: undefined,
    heldUse: { needed: (origin) => { heldAsked.push(origin); return true }, ask: async (origin) => { heldAsked.push(origin); return { refused: false, takenBack: [] } } },
    askCodeGrant: async (origin): Promise<CodeGrantAnswer> => { asked.push(origin); return { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] } },
    standards: { useRouter: { hasProvider: () => true, call: async (call) => { routed.push(call); return 7 } } }
  }
  const grantRead = (principal: string): void => { real.grant(principal, real.plan(principal, [NET]), { decision: 'remembered', groups: [{ code: NET, groups: ['read'] }] }, { askedAtInstall: true }) }
  return { calls, ledger, broker, transport, routed, asked, heldAsked, ctx, grantRead }
}

const running = (id: string): boolean => id === ID
const popup = (): ReturnType<typeof frameFor> => frameFor(PRINCIPAL)
const send = async (w: ReturnType<typeof world>, event: ReturnType<typeof frameFor>, method: string, payload: unknown, isRunning: ((id: string) => boolean) | null = running) =>
  await handleControlRequest(w.broker, event, envelope(method, payload), w.transport, undefined, w.ctx, undefined, undefined, undefined, isRunning ?? undefined)

describe('use.* from the page of an extension', () => {
  it('answers the handle of a code the extension holds, and asks nobody', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    const response = await send(w, popup(), 'use.request', { codes: [NET] })

    expect(response).toEqual({ id: 'req-1', ok: true, result: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    expect(w.asked).toEqual([])
    expect(w.heldAsked, 'an extension is not asked again about a grant it was asked about at install').toEqual([])
  })

  it('answers null for a code it holds nothing of, never asks, and keeps no grant from the asking', async () => {
    const w = world()

    const response = await send(w, popup(), 'use.request', { codes: [NET] })

    expect(response).toEqual({ id: 'req-1', ok: true, result: [null] })
    expect(w.asked).toEqual([])
    expect(w.ledger.granted(PRINCIPAL)).toEqual([])
  })

  it('narrows to the groups it asks for, and answers null for a group it was not given', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    expect(await send(w, popup(), 'use.request', { codes: [NET], groups: ['broadcast'] })).toMatchObject({ ok: true, result: [null] })
  })

  it('routes a call as the extension at depth 1, with a deadline the browser set', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    const response = await send(w, popup(), 'use.call', { code: NET, fn: 'getBlockHeight', args: [] })

    expect(response).toMatchObject({ ok: true, result: 7 })
    expect(w.routed).toHaveLength(1)
    expect(w.routed[0]).toMatchObject({ caller: PRINCIPAL, depth: 1, code: NET, fn: 'getBlockHeight' })
    expect(w.routed[0]?.deadlineAt).toBeGreaterThan(Date.now())
  })

  it('refuses a call of a function in a group it was not given, and reaches no provider', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    const response = await send(w, popup(), 'use.call', { code: NET, fn: 'broadcast', args: [] })

    expect(response).toMatchObject({ ok: false })
    expect(w.routed).toEqual([])
  })

  it('does not lend it what a website holds, and does not lend a website what it holds', async () => {
    const w = world()
    w.grantRead(APP)
    expect(await send(w, popup(), 'use.request', { codes: [NET] })).toMatchObject({ result: [null] })

    const other = world()
    other.grantRead(PRINCIPAL)
    expect(await send(other, frameFor(APP), 'use.request', { codes: [NET] }, running)).toMatchObject({ ok: true })
    expect(other.asked).toEqual([APP])
  })

  it('refuses an extension that is not running, and a transport that is told of none', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    expect(await send(w, popup(), 'use.request', { codes: [NET] }, () => false)).toMatchObject({ ok: false, code: 'denied' })
    expect(await send(w, popup(), 'use.request', { codes: [NET] }, null)).toMatchObject({ ok: false, code: 'denied' })
  })

  it('refuses a frame that is not the top frame of its WebContents', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)

    expect(await send(w, subframeFor(PRINCIPAL), 'use.request', { codes: [NET] })).toMatchObject({ ok: false, code: 'denied' })
  })

  it('refuses a frame whose origin is another extension\'s, an opaque one, or a website claiming the extension\'s', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)
    const opaque = frameFor(PRINCIPAL)
    ;(opaque.senderFrame as { origin: string }).origin = 'null'
    const claimed = frameFor(APP)
    ;(claimed.senderFrame as { origin: string }).origin = PRINCIPAL
    const other = frameFor(`chrome-extension://${'p'.repeat(32)}`)

    for (const event of [opaque, claimed, other]) expect(await send(w, event, 'use.request', { codes: [NET] })).toMatchObject({ ok: false, code: 'denied' })
  })

  it('takes nothing from the payload: a payload that names a principal is refused unread, and nothing is planned for it', async () => {
    const w = world()
    w.grantRead(PRINCIPAL)
    const other = `chrome-extension://${'p'.repeat(32)}`
    w.grantRead(other)

    for (const extra of [{ origin: other }, { principal: other }, { caller: other }]) {
      expect(await send(w, popup(), 'use.request', { codes: [NET], ...extra })).toMatchObject({ ok: false, code: 'invalid' })
      expect(await send(w, popup(), 'use.call', { code: NET, fn: 'getBlockHeight', args: [], ...extra })).toMatchObject({ ok: false, code: 'invalid' })
    }
    expect(w.calls.filter((entry) => entry.method === 'use.plan' || entry.method === 'use.authorize').map((entry) => entry.origin)).toEqual([])
    expect(await send(w, popup(), 'use.request', { codes: [NET] })).toMatchObject({ ok: true })
    expect(w.calls.filter((entry) => entry.method === 'use.plan').map((entry) => entry.origin)).toEqual([PRINCIPAL])
  })
})

describe('every other method from the page of an extension', () => {
  const OTHER_METHODS: readonly ControlMethod[] = [
    'app.manifest', 'app.grants', 'app.requestGrant', 'app.nextOpenUrl', 'app.requestSchemeHandler', 'app.isSchemeHandler',
    'fs.readFile', 'fs.writeFile', 'fs.mkdir', 'fs.readdir', 'fs.stat', 'fs.rm', 'fs.rename', 'fs.open', 'fs.read', 'fs.write', 'fs.fstat', 'fs.truncate', 'fs.sync', 'fs.close',
    'fs.userSelected', 'fs.dirReaddir', 'fs.dirStat', 'fs.dirMkdir', 'fs.dirRm', 'fs.dirRename', 'fs.dirReadFile', 'fs.dirWriteFile', 'fs.dirOpen',
    'id.publicKey', 'id.sign', 'net.connect', 'net.connectSecure', 'net.udpBind', 'net.listen', 'net.listenSecure', 'net.close', 'net.setNoDelay', 'net.setKeepAlive', 'net.lookup', 'net.cancel',
    'web.openContext', 'web.evaluate', 'web.close', 'web.awaitClose', 'web.setEmbedScript', 'secrets.available', 'secrets.encrypt', 'secrets.decrypt', 'trust.websiteScore', 'trust.mark'
  ]

  it.each(OTHER_METHODS)('refuses %s as an unauthenticated frame, and calls nothing', async (method) => {
    const w = world()
    w.grantRead(PRINCIPAL)
    const before = w.calls.length

    const response = await send(w, popup(), method, {})

    expect(response).toMatchObject({ ok: false, code: 'denied', message: 'no authenticated origin for this frame' })
    expect(w.calls.length).toBe(before)
  })

  it('never lets the broker\'s own origin check meet the extension principal', () => {
    expect(() => canonical(PRINCIPAL)).toThrow(expect.objectContaining({ code: 'internal' }))
  })
})
