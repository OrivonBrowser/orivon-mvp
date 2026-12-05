import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { UNNAMED_READER, UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import type { HostConfig, SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { createCodeCallAnswerer } from '../code-call-answerer.js'
import { HostSupervisor } from '../host-supervisor.js'
import { MAX_REPLIED_NAMES, createRepliedReaders } from '../reader-claims.js'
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
  const events: SupervisorEvents = { integrationNames: () => new Set(['Web2 names']), listening: () => {}, down: () => {}, status: () => {}, checkpoint: () => {}, ipnsSequence: () => {}, swarmFeedIndex: () => {}, nameScheme: () => {}, ...(repliedReaders === undefined ? {} : { repliedReaders }) }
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

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const mount = (provedBy: readonly string[], nameRow?: string): SiteProvenance => ({
  host: HOST, resolver: 'name-resolver', ...(nameRow === undefined ? {} : { nameRow }), root: { kind: 'ipfs', cid: CID },
  pointers: [{ step: 'contenthash', name: HOST, pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'integration', provider: 'Web2 names', proven: true, provedBy } }],
  ddoc: { status: 'met', refusals: [] }, mountedAt: 1
})

async function mountOf (setup: ReturnType<typeof harness>, said: SiteProvenance): Promise<SiteProvenance> {
  const reply = setup.supervisor.request({ kind: 'mount', host: HOST, partition: 'p' })
  const sent = setup.host().sent[setup.host().sent.length - 1] as { id: number }
  setup.host().answer({ type: 'reply', id: sent.id, ok: true, value: said })
  return await reply
}

const provedByOf = (site: SiteProvenance): readonly string[] | undefined => {
  const step = site.pointers[0]
  return step?.step === 'contenthash' && step.provenance.via === 'integration' ? step.provenance.provedBy : undefined
}

const address = (provedBy: readonly string[]): NameOutcome => ({ kind: 'address', addresses: ['93.184.216.34'], provedBy })

afterEach(() => { vi.restoreAllMocks() })

describe('the providers the host names on an address answer', () => {
  it('are kept when main replied with them for the name asked about', async () => {
    const setup = harness({ of: (name) => name === HOST ? new Set([REAL]) : undefined, bounded: () => false })
    expect(await outcomeOf(setup, address([REAL]))).toEqual(address([REAL]))
  })

  it('are held as the provider nobody can name when main replied with another, and said once with the principal and the form of the handle, never the name', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const setup = harness({ of: () => new Set([REAL]), bounded: () => false })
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

describe('the row a mount says chose its records', () => {
  const repliedFor = (row: string, bounded = false): SupervisorEvents['repliedReaders'] => ({ of: (name, asked) => name === HOST && (asked === undefined || asked === row) ? new Set([REAL]) : undefined, bounded: () => bounded })

  it('keeps the providers of a row main replied for', async () => {
    expect(provedByOf(await mountOf(harness(repliedFor('r1')), mount([REAL], 'r1')))).toEqual([REAL])
  })

  it('refuses a mount that names no row, and one that names a row main gave no reply for, and says which once: a page is never shown at the level of no row above a row rated lower', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const setup = harness(repliedFor('r1'))
    await expect(mountOf(setup, mount([REAL]))).rejects.toThrow('main did not ask')
    await expect(mountOf(setup, mount([REAL], 'r2'))).rejects.toThrow('main did not ask')
    await expect(mountOf(setup, mount([REAL], 'r1'))).resolves.toBeDefined()
    expect(error).toHaveBeenCalledTimes(1)
    const line = String(error.mock.calls[0]?.[0])
    expect(line).toContain('internal:verifier')
    expect(line).toContain('row')
    expect(line).not.toContain(HOST)
  })

  it('refuses a mount that names no row even once the bound of names main keeps was reached: an honest host always names the row, so the bound lifts nothing for it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const setup = harness({ of: () => undefined, bounded: () => true })
    await expect(mountOf(setup, mount([REAL]))).rejects.toThrow('main did not ask')
  })

  it('refuses a mount that names no row after the host chose 1,025 names of its own to be noted, which is how it reaches the bound without browsing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, 'r1', [REAL])
    expect(readers.bounded()).toBe(true)
    const setup = harness(readers)
    await expect(mountOf(setup, mount([REAL]))).rejects.toThrow('main did not ask')
  })

  it('refuses a mount that names a row main gave no reply for on a name main still holds, past the bound, and holds one on a name main forgot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, 'r1', [REAL])
    readers.note(HOST, 'r1', [REAL])
    expect(readers.bounded()).toBe(true)
    const held = harness(readers)
    await expect(mountOf(held, mount([REAL], 'r2'))).rejects.toThrow('main did not ask')
    const forgotten = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) forgotten.note(`n${String(at)}.eth`, 'r1', [REAL])
    expect(provedByOf(await mountOf(harness(forgotten), mount([REAL], 'r2')))).toEqual([UNNAMED_READER])
  })

  it('holds a mount that names a row for a name main forgot at Level 1: the row it names is replaced by the one nobody can check, whether the host made it up or named a real one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, 'r1', [REAL])
    const setup = harness(readers)
    for (const row of ['r1', 'rmadeup00000']) {
      const held = await mountOf(setup, mount([REAL], row))
      expect(held.nameRow).toBe(UNREPLIED_ROW)
      expect(provedByOf(held)).toEqual([UNNAMED_READER])
    }
  })

  it('keeps the row of a mount main replied for, even past the bound', async () => {
    const readers = createRepliedReaders()
    for (let at = 0; at <= MAX_REPLIED_NAMES; at++) readers.note(`n${String(at)}.eth`, 'r1', [REAL])
    readers.note(HOST, 'r1', [REAL])
    expect((await mountOf(harness(readers), mount([REAL], 'r1'))).nameRow).toBe('r1')
  })

  it('reaches the bound through the loads of other names too, so an open page whose name was dropped is shown at Level 1 at its next check, whatever row it names', async () => {
    const readers = createRepliedReaders()
    const answerer = createCodeCallAnswerer({
      router: () => ({ callInternal: async () => ({ ownerDefault: null, records: [] }) }) as never,
      providerOf: () => undefined,
      resolverOf: (handle) => handle === 'r1' ? { provider: 'integration:https://names.example#names', namespace: '.eth', code: 'NAMES_0_2' } : undefined,
      handleOf: (provider) => provider,
      hasGroup: () => true,
      reply: () => {},
      replied: readers.note
    })
    const load = async (name: string, id: number): Promise<void> => {
      answerer.answer({ id, code: 'NAMES_0_2', fn: 'resolve', args: [name], deadlineMs: 20_000, onBehalfOf: `load of ${name}`, provider: 'r1' })
      await new Promise<void>((resolve) => { setImmediate(resolve) })
    }
    await load(HOST, 1)
    expect(readers.bounded()).toBe(false)
    expect((await mountOf(harness(readers), mount([REAL], 'r1'))).nameRow).toBe('r1')
    for (let at = 1; at < MAX_REPLIED_NAMES; at++) await load(`other${String(at)}.eth`, at + 1)
    expect(readers.bounded()).toBe(false)
    expect((await mountOf(harness(readers), mount([REAL], 'r1'))).nameRow).toBe('r1')
    await load('one-more.eth', MAX_REPLIED_NAMES + 1)
    expect(readers.bounded()).toBe(true)
    const held = await mountOf(harness(readers), mount([REAL], 'r1'))
    expect(held.nameRow).toBe(UNREPLIED_ROW)
    expect(provedByOf(held)).toEqual([UNNAMED_READER])
  })

  it('says, once the bound of names main keeps was reached, that it was and that main cannot tell a host that lied from a name it forgot, and never that the host did not lie', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const setup = harness({ of: () => undefined, bounded: () => true })
    expect(provedByOf(await mountOf(setup, mount([REAL], 'r1')))).toEqual([UNNAMED_READER])
    expect(provedByOf(await mountOf(setup, mount([REAL], 'r1')))).toEqual([UNNAMED_READER])
    expect(error).toHaveBeenCalledTimes(1)
    const line = String(error.mock.calls[0]?.[0])
    expect(line).toContain('1024')
    expect(line).toContain('cannot tell a host that lied from a name it forgot')
    expect(line).not.toContain('does not say the host lied')
    expect(line).not.toContain(HOST)
  })
})

