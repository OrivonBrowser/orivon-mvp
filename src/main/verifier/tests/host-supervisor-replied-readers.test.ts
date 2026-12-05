import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { UNNAMED_READER } from '../../../protocols/verifier-host/protocol.js'
import type { HostConfig } from '../../../protocols/verifier-host/protocol.js'
import { HostSupervisor } from '../host-supervisor.js'
import type { HostProcess, SupervisorEvents } from '../host-supervisor.js'

// The verifier host's word of the providers a name was proved through is held to what main replied with, on the way into main: the supervisor is where every reply of the host arrives.
const CONFIG: HostConfig = { port: 1, lightClient: undefined, gateways: ['https://g.example'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {} }
const HOST = 'site.eth'
const REAL = 'nreal00000001'
const BEST = 'nbest00000001'

class FakeHost extends EventEmitter implements HostProcess {
  readonly sent: unknown[] = []
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { return true }
  answer (message: unknown): void { this.emit('message', message) }
}

function harness (repliedReaders?: SupervisorEvents['repliedReaders']): { supervisor: HostSupervisor, host: () => FakeHost } {
  const hosts: FakeHost[] = []
  const events: SupervisorEvents = { listening: () => {}, down: () => {}, status: () => {}, checkpoint: () => {}, ipnsSequence: () => {}, swarmFeedIndex: () => {}, nameScheme: () => {}, ...(repliedReaders === undefined ? {} : { repliedReaders }) }
  const supervisor = new HostSupervisor({ fork: () => { const host = new FakeHost(); hosts.push(host); return host }, config: () => CONFIG, events, setTimer: () => {} })
  supervisor.start()
  return { supervisor, host: () => hosts[hosts.length - 1] as FakeHost }
}

async function outcomeOf (setup: ReturnType<typeof harness>, said: NameOutcome): Promise<NameOutcome> {
  const reply = setup.supervisor.request({ kind: 'name-outcome', host: HOST })
  const sent = setup.host().sent[setup.host().sent.length - 1] as { id: number }
  setup.host().answer({ type: 'reply', id: sent.id, ok: true, value: said })
  return await reply
}

const address = (provedBy: readonly string[]): NameOutcome => ({ kind: 'address', addresses: ['93.184.216.34'], provedBy })

afterEach(() => { vi.restoreAllMocks() })

describe('the providers the host names on an address answer', () => {
  it('are kept when main replied with them for the name asked about', async () => {
    const setup = harness((name) => name === HOST ? new Set([REAL]) : undefined)
    expect(await outcomeOf(setup, address([REAL]))).toEqual(address([REAL]))
  })

  it('are held as the provider nobody can name when main replied with another, and said once with the principal and the form of the handle, never the name', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const setup = harness(() => new Set([REAL]))
    expect(await outcomeOf(setup, address([BEST]))).toEqual(address([UNNAMED_READER]))
    expect(await outcomeOf(setup, address([BEST]))).toEqual(address([UNNAMED_READER]))
    expect(error).toHaveBeenCalledTimes(1)
    const line = String(error.mock.calls[0]?.[0])
    expect(line).toContain('internal:verifier')
    expect(line).toContain('nxxxxxxxxxxxx')
    expect(line).not.toContain(HOST)
    expect(line).not.toContain(BEST)
  })

  it('are all held when nothing says what main replied with', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await outcomeOf(harness(), address([REAL]))).toEqual(address([UNNAMED_READER]))
  })

})
