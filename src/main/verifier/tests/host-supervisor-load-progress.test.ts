import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { deserialize, serialize } from 'node:v8'
import type { HostConfig } from '../../../protocols/verifier-host/protocol.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import { HostSupervisor } from '../host-supervisor.js'
import type { HostProcess } from '../host-supervisor.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

class FakeHost extends EventEmitter implements HostProcess {
  postMessage (): void {}
  kill (): boolean { return true }
}

const STEPS: LoadSteps = { startedAt: 1_700_000_000_000, steps: [{ stage: 'name', by: 'ENS', label: 'Finding where vitalik.eth points', state: 'running', startedMs: 0 }] }
const OK = { type: 'load-progress', host: 'vitalik.eth', partition: 'https://vitalik.eth', route: 'nym', steps: STEPS }

function harness (): { host: FakeHost, told: Array<[string, string, string, LoadSteps]> } {
  const host = new FakeHost()
  const told: Array<[string, string, string, LoadSteps]> = []
  const supervisor = new HostSupervisor({
    fork: () => host,
    config: () => ({} as HostConfig),
    events: { listening: () => {}, down: () => {}, status: () => {}, checkpoint: () => {}, ipnsSequence: () => {}, swarmFeedIndex: () => {}, nameScheme: () => {}, loadProgress: (hostName, partition, route, steps) => { told.push([hostName, partition, route, steps]) } },
    setTimer: () => {}
  })
  supervisor.start()
  return { host, told }
}

afterEach(() => { vi.restoreAllMocks() })

describe('HostSupervisor: the steps of a load', () => {
  it('tells the event the host, the partition, the route and the steps a load-progress carries', () => {
    const { host, told } = harness()
    host.emit('message', OK)
    expect(told).toEqual([['vitalik.eth', 'https://vitalik.eth', 'nym', STEPS]])
  })

  it('tells the event a copy of the steps, never the object the message was cloned into', () => {
    const { host, told } = harness()
    const received = deserialize(serialize(OK)) as typeof OK
    host.emit('message', received)
    expect(told[0]?.[3]).toEqual(STEPS)
    expect(told[0]?.[3]).not.toBe(received.steps)
    expect(told[0]?.[3].steps).not.toBe(received.steps.steps)
    expect(told[0]?.[3].steps[0]).not.toBe(received.steps.steps[0])
  })

  it('drops a load-progress that fails the check, and logs it once, without what it said', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host, told } = harness()
    const long = { ...OK, steps: { ...STEPS, steps: Array.from({ length: 25 }, () => STEPS.steps[0]) } }
    host.emit('message', long)
    host.emit('message', { ...OK, host: 'not-a-name.example' })
    host.emit('message', { ...OK, extra: 1 })
    expect(told).toEqual([])
    expect(error).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(error.mock.calls)).not.toContain('vitalik')
    host.emit('message', OK)
    expect(told).toHaveLength(1)
  })

  it('logs a malformed message of another kind in full, every time', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { host } = harness()
    host.emit('message', { type: 'node-traffic', node: 5 })
    host.emit('message', { type: 'node-traffic', node: 5 })
    expect(error).toHaveBeenCalledTimes(2)
  })

  it('ignores a load-progress when nothing listens', () => {
    const host = new FakeHost()
    const supervisor = new HostSupervisor({ fork: () => host, config: () => ({} as HostConfig), events: { listening: () => {}, down: () => {}, status: () => {}, checkpoint: () => {}, ipnsSequence: () => {}, swarmFeedIndex: () => {}, nameScheme: () => {} }, setTimer: () => {} })
    supervisor.start()
    expect(() => { host.emit('message', OK) }).not.toThrow()
  })
})
