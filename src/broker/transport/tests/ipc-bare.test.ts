import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent } from '../ipc.js'
import { APP, OTHER, envelope, fakeMultiTransport, frameFor, stubBroker } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { BARE_EXIT_POLL_MS } from '../bare-params.js'
import { createBareCapability } from '../../capabilities/bare.js'
import { GrantLedger } from '../../grants/grant-ledger.js'
import { HandleTable } from '../../handles/handles.js'
import { fakeBareHost } from '../../tests/bare-worker-fakes.js'
import type { FakeBareHost } from '../../tests/bare-worker-fakes.js'
import { PORT_CHANNEL } from '../../../main/channels.js'

// `bare.*` at the IPC layer: the control-channel half of `orivon.bare`. The origin comes from the frame, a refusal keeps
// the gate's code and names it, a payload that is not exactly what an honest preload sends never reaches the host, the
// four ports go only to the frame that asked, and `close`, `kill` and `awaitExit` find only that origin's own worker.

function rig (): { host: FakeBareHost, calls: BrokerCall[], broker: ReturnType<typeof stubBroker>, transport: ReturnType<typeof fakeMultiTransport> } {
  const host = fakeBareHost()
  const bare = createBareCapability({ handleTable: new HandleTable(), ledger: new GrantLedger(), canonical: (origin) => origin, host: () => host })
  const calls: BrokerCall[] = []
  const broker = stubBroker(calls, { bareRun: bare.run, barePaths: bare.paths })
  return { host, calls, broker, transport: fakeMultiTransport() }
}

async function run (r: ReturnType<typeof rig>, payload: unknown, event: ControlEvent = frameFor(APP)): Promise<Awaited<ReturnType<typeof handleControlRequest>>> {
  return await handleControlRequest(r.broker, event, envelope('bare.run', payload), r.transport)
}

afterEach(() => { vi.useRealTimers() })

describe('bare.run', () => {
  it('starts for the frame\'s origin with the validated entry and arguments, and the calling tab as the dialog parent', async () => {
    const r = rig()
    const event = frameFor(APP)

    await run(r, { entry: 'workers/main.js', args: ['--no-updates'] }, event)

    expect(r.host.starts).toHaveLength(1)
    expect(r.host.starts[0]).toMatchObject({ origin: APP, entry: 'workers/main.js', args: ['--no-updates'] })
    expect(r.host.starts[0]!.caller?.id).toBe(event.sender)
    expect(r.host.starts[0]!.caller?.stillOn(APP)).toBe(true)
  })

  it('answers a descriptor of ids and tags, never the worker or its streams', async () => {
    const r = rig()

    const response = await run(r, { entry: 'main.js' })

    expect(response).toMatchObject({ ok: true, result: { id: expect.any(String), streams: { ipc: expect.any(String), stdin: expect.stringMatching(/:stdin$/), stdout: expect.stringMatching(/:stdout$/), stderr: expect.stringMatching(/:stderr$/) } } })
    expect(JSON.stringify(response)).not.toContain('readable')
  })

  it('delivers each of the four ports to the calling frame under its own tag, and to no other frame', async () => {
    const r = rig()
    const event = frameFor(APP)
    const other = frameFor(OTHER)
    const postMessage = vi.spyOn(event.senderFrame!, 'postMessage')
    const otherPost = vi.spyOn(other.senderFrame!, 'postMessage')

    const response = await run(r, { entry: 'main.js' }, event) as { result: { id: string } }

    const tags = [response.result.id, `${response.result.id}:stdin`, `${response.result.id}:stdout`, `${response.result.id}:stderr`]
    expect(postMessage.mock.calls.map((call) => [call[0], call[1]])).toEqual(tags.map((handleId) => [PORT_CHANNEL, { handleId }]))
    expect(postMessage.mock.calls.every((call) => call[2]?.length === 1)).toBe(true)
    expect(otherPost).not.toHaveBeenCalled()
    expect(r.transport.pairs).toHaveLength(4)
  })

  it('refuses a payload that is not exactly an entry and a list of strings as \'invalid\', and never reaches the host', async () => {
    for (const payload of [undefined, { entry: 7 }, { entry: '' }, { entry: 'a\0b' }, { entry: 'main.js', args: 'x' }, { entry: 'main.js', args: [1] }, { entry: 'main.js', extra: true }]) {
      const r = rig()

      expect(await run(r, payload)).toMatchObject({ ok: false, code: 'invalid' })
      expect(r.host.starts).toEqual([])
    }
  })

  it('carries a gate\'s refusal with its code, and the message names the gate', async () => {
    const r = rig()
    r.host.refuse = { code: 'denied', gate: 'consent', message: 'running a worker is turned off for this app' }

    expect(await run(r, { entry: 'main.js' })).toMatchObject({ ok: false, code: 'denied', message: expect.stringMatching(/consent gate.*turned off/) })
    expect(r.transport.pairs).toHaveLength(0)
  })

  it('stops the process, and answers \'internal\', when the frame went away before its ports could be delivered', async () => {
    const r = rig()
    const event = frameFor(APP)
    vi.spyOn(event.senderFrame!, 'postMessage').mockImplementation(() => { throw new Error('frame disposed') })

    const response = await run(r, { entry: 'main.js' }, event)

    expect(response).toMatchObject({ ok: false, code: 'internal' })
    expect(r.host.processes[0]!.stopCalls).toBe(1)
  })

  it('stops a worker whose start settles after the page stopped waiting, and hands it no port', async () => {
    vi.useFakeTimers()
    const r = rig()
    let yes: () => void = () => {}
    const asked = new Promise<void>((resolve) => { yes = resolve })
    const bare = createBareCapability({ handleTable: new HandleTable(), ledger: new GrantLedger(), canonical: (origin) => origin, host: () => r.host })
    const broker = stubBroker([], { bareRun: async (...args) => { await asked; return await bare.run(...args) } })

    const response = handleControlRequest(broker, frameFor(APP), envelope('bare.run', { entry: 'main.js' }, 1_000), r.transport)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await response).toMatchObject({ ok: false, code: 'timeout' })
    yes()
    await vi.advanceTimersByTimeAsync(0)

    expect(r.host.processes[0]!.stopCalls).toBe(1)
    expect(r.transport.pairs).toHaveLength(0)
  })

  it('answers \'internal\' for a broker wired with no port transport, before it starts anything', async () => {
    const r = rig()

    const response = await handleControlRequest(r.broker, frameFor(APP), envelope('bare.run', { entry: 'main.js' }), undefined)

    expect(response).toMatchObject({ ok: false, code: 'internal' })
    expect(r.host.starts).toEqual([])
  })
})

describe('bare.run, by how the calling page leaves', () => {
  it('starts nothing for a page in a tunnel, or one whose way cannot be told: a worker dials outside every tunnel', async () => {
    const r = rig()
    const answered = async (way: string): Promise<unknown> => await handleControlRequest(r.broker, frameFor(APP), envelope('bare.run', { entry: 'main.js' }), r.transport, undefined, undefined, undefined, undefined, undefined, undefined, () => way)
    for (const way of ['socks5', 't-0123456789abcdef', 'unknown']) expect(await answered(way), way).toMatchObject({ ok: false, code: 'unavailable' })
    expect(r.host.starts).toEqual([])
    expect(await answered('own')).toMatchObject({ ok: true })
  })
})

describe('bare.paths', () => {
  it('answers the real root and separator, and a refusal with the gate\'s code', async () => {
    const r = rig()

    expect(await handleControlRequest(r.broker, frameFor(APP), envelope('bare.paths', undefined), r.transport)).toMatchObject({ ok: true, result: { root: '/data/files', separator: '/' } })

    r.host.refuse = { code: 'unavailable', gate: 'route', message: 'a proxy applies' }
    expect(await handleControlRequest(r.broker, frameFor(APP), envelope('bare.paths', undefined), r.transport)).toMatchObject({ ok: false, code: 'unavailable' })
  })
})

describe('close, kill and exit by id', () => {
  async function started (): Promise<{ r: ReturnType<typeof rig>, id: string }> {
    const r = rig()
    const response = await run(r, { entry: 'main.js' }) as { result: { id: string } }
    return { r, id: response.result.id }
  }
  const call = async (r: ReturnType<typeof rig>, method: string, payload: unknown, event: ControlEvent = frameFor(APP), timeoutMs = 1_000): ReturnType<typeof handleControlRequest> =>
    await handleControlRequest(r.broker, event, envelope(method, payload, timeoutMs), r.transport)

  it('closes the worker by its id, which is the stop sequence', async () => {
    const { r, id } = await started()

    expect(await call(r, 'bare.close', { id })).toMatchObject({ ok: true })

    expect(r.host.processes[0]!.stopCalls).toBe(1)
  })

  it('closes nothing, silently, for an id this origin was never handed, whether it exists for another origin or not', async () => {
    const { r, id } = await started()

    expect(await call(r, 'bare.close', { id }, frameFor(OTHER))).toMatchObject({ ok: true })
    expect(await call(r, 'bare.close', { id: 'nonexistent' })).toMatchObject({ ok: true })

    expect(r.host.processes[0]!.stopCalls).toBe(0)
  })

  it('signals the worker, and answers false for an id it does not hold', async () => {
    const { r, id } = await started()

    expect(await call(r, 'bare.kill', { id, signal: 'SIGINT' })).toMatchObject({ ok: true, result: true })
    expect(await call(r, 'bare.kill', { id })).toMatchObject({ ok: true, result: true })
    expect(await call(r, 'bare.kill', { id }, frameFor(OTHER))).toMatchObject({ ok: true, result: false })
    expect(r.host.processes[0]!.kills).toEqual(['SIGINT', 'SIGTERM'])
  })

  it('refuses a signal the contract does not name, and a payload with no id', async () => {
    const { r, id } = await started()

    expect(await call(r, 'bare.kill', { id, signal: 'SIGUSR1' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(await call(r, 'bare.close', {})).toMatchObject({ ok: false, code: 'invalid' })
    expect(await call(r, 'bare.awaitExit', null)).toMatchObject({ ok: false, code: 'invalid' })
  })

  it('answers the exit when the process ends, and "not yet" once the wait is over, which the page asks again', async () => {
    vi.useFakeTimers()
    const { r, id } = await started()

    const waiting = call(r, 'bare.awaitExit', { id }, frameFor(APP), 30_000)
    await vi.advanceTimersByTimeAsync(BARE_EXIT_POLL_MS)
    expect(await waiting).toMatchObject({ ok: true, result: { exited: false } })

    const next = call(r, 'bare.awaitExit', { id }, frameFor(APP), 30_000)
    r.host.processes[0]!.exit({ code: 4, signal: null })
    expect(await next).toMatchObject({ ok: true, result: { exited: true, exit: { code: 4, signal: null } } })
  })

  it('answers \'closed\' for an id that is no longer registered, and for another origin\'s', async () => {
    const { r, id } = await started()

    expect(await call(r, 'bare.awaitExit', { id }, frameFor(OTHER))).toMatchObject({ ok: false, code: 'closed' })
    expect(await call(r, 'bare.awaitExit', { id: 'gone' })).toMatchObject({ ok: false, code: 'closed' })
  })
})
