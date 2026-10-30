import { describe, expect, it } from 'vitest'
import { hasJspi } from '../../wasi/tests/support/jspi.js'
import { runIntegrationComponent } from '../integration-component.js'
import { bytes, integer, text } from './support/component-logic.js'
import { echoDeps, echoFarEnd, echoStart } from './support/echo-net.js'

const textOf = (outcome: Awaited<ReturnType<ReturnType<typeof echoFarEnd>['call']>>): string => {
  if (!outcome.ok) throw new Error(`failed: ${outcome.failure}`)
  const node = outcome.value.nodes[outcome.value.root]
  if (node?.tag !== 'text') throw new Error(`not text: ${JSON.stringify(node)}`)
  return node.val
}

async function started (egress = true): Promise<ReturnType<typeof echoFarEnd>> {
  const far = echoFarEnd()
  void runIntegrationComponent(echoStart(egress), far.parent, echoDeps())
  await far.waitFor(egress ? 'component-ready' : 'component-failed')
  return far
}

describe.skipIf(!hasJspi)('the committed network component, in a Worker of a run before any grant exists', () => {
  it('starts although its glue names sockets, and sees every socket it opens refused by the document', async () => {
    const far = echoFarEnd()
    void runIntegrationComponent({ ...echoStart(false), offline: true }, far.parent, echoDeps())
    await far.waitFor('component-ready')
    far.bridge.refuse = Object.assign(new Error('x'), { code: 'denied' })
    expect(textOf(await far.call('probe', [text('93.184.216.34'), integer(80)]))).toBe('PermissionDenied')
    expect(far.bridge.sockets).toEqual([])
  })

  it('is still refused its glue when it asks for wasi:http', async () => {
    const far = echoFarEnd()
    void runIntegrationComponent({ ...echoStart(false), offline: true }, far.parent, echoDeps((glue) => `${glue}\n// import 'wasi:http/outgoing-handler'`))
    expect(await far.waitFor('component-failed')).toMatchObject({ type: 'component-failed' })
  })
})

describe.skipIf(!hasJspi)('the committed network component, in the Worker with the browser\'s sockets', () => {
  it('connects through the browser and echoes bytes: wasi:sockets reaches a socket of the host document', async () => {
    const far = await started()
    const outcome = await far.call('echo', [text('93.184.216.34'), integer(7), bytes([1, 2, 3, 4])])
    expect(outcome).toEqual({ ok: true, value: bytes([1, 2, 3, 4]) })
    expect(far.bridge.connects).toEqual([{ host: '93.184.216.34', port: 7 }])
    expect(far.bridge.sockets[0]!.written.map((chunk) => [...chunk])).toEqual([[1, 2, 3, 4]])
  })

  it('connects by the name it resolved, and asks the browser to look the name up', async () => {
    const far = await started()
    expect(textOf(await far.call('resolve', [text('node.example')]))).toBe('93.184.216.34')
    expect(far.bridge.looked).toEqual(['node.example'])
    expect(await far.call('echo', [text('node.example'), integer(7), bytes([9])])).toEqual({ ok: true, value: bytes([9]) })
    expect(far.bridge.connects).toEqual([{ host: 'node.example', port: 7 }])
  })

  it('sees a refusal of the browser as the error it is: the local network is denied', async () => {
    const far = await started()
    far.bridge.refuse = Object.assign(new Error('x'), { code: 'denied' })
    expect(textOf(await far.call('probe', [text('10.0.0.1'), integer(80)]))).toBe('PermissionDenied')
    far.bridge.refuse = Object.assign(new Error('x'), { code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(textOf(await far.call('probe', [text('93.184.216.34'), integer(81)]))).toBe('ConnectionRefused')
    far.bridge.refuse = undefined
    expect(textOf(await far.call('probe', [text('93.184.216.34'), integer(80)]))).toBe('connected')
  })

  it('cannot listen on any interface or on loopback, and has no datagram socket', async () => {
    const far = await started()
    expect(textOf(await far.call('bind', []))).toBe('any:PermissionDenied,loopback:PermissionDenied')
    expect(textOf(await far.call('datagram', []))).toBe('Unsupported')
    expect(far.posted.filter((message) => message.type === 'component-net')).toEqual([])
  })

  it('is stopped when the grant is taken back under a socket it holds, and tells the document so', async () => {
    const far = await started()
    const holding = far.call('hold', [text('93.184.216.34'), integer(8333)])
    for (let turn = 0; far.bridge.sockets.length === 0 && turn < 200; turn += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    far.bridge.sockets[0]!.peerEnds('revoked')
    expect(await holding).toEqual({ ok: false, failure: 'unavailable' })
    expect(await far.waitFor('component-failed')).toMatchObject({ type: 'component-failed' })
  })

  it('reads a server that ends the connection as the end of its stream', async () => {
    const far = await started()
    const holding = far.call('hold', [text('93.184.216.34'), integer(8333)])
    for (let turn = 0; far.bridge.sockets.length === 0 && turn < 200; turn += 1) await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
    await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    far.bridge.sockets[0]!.peerEnds()
    expect(textOf(await holding)).toBe('ended')
  })

  it('keeps what it wrote to its files, in its own file system', async () => {
    const far = await started()
    expect(await far.call('get', [])).toMatchObject({ ok: true })
    expect(await far.call('put', [text('kept')])).toEqual({ ok: true, value: { nodes: [{ tag: 'boolean', val: true }], root: 0 } })
    expect(textOf(await far.call('get', []))).toBe('kept')
  })
})

describe.skipIf(!hasJspi)('the same component started without the network', () => {
  it('is refused: its glue names sockets, which a Worker with none never runs', async () => {
    const far = await started(false)
    const failed = far.posted.find((message) => message.type === 'component-failed')
    expect(failed).toMatchObject({ type: 'component-failed', reason: expect.stringMatching(/wasi:sockets\/tcp/) as string })
    expect(far.posted.some((message) => message.type === 'component-ready' || message.type === 'component-net')).toBe(false)
  })
})
