import { describe, expect, it } from 'vitest'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { OVERDUE } from '../../../standards/call-context.js'
import { createGatherAnswerer, MAX_BOUND_MOUNTS, MAX_PARTITION_GATHER_CALLS } from '../gather-answerer.js'
import type { GatherSourceFacts } from '../gather-answerer.js'

type Message = Extract<FromHost, { type: 'gather-call' }>

const ROW = 'https://arweave.example#arw-source'
const PRINCIPAL = 'integration:https://arweave.example#arw-source'
const SOURCE: GatherSourceFacts = { provider: PRINCIPAL, record: 'arw', state: 'on' }

interface Seen { readonly principal: string, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly provider: string | undefined, readonly onBehalfOf: string | undefined, readonly signal: AbortSignal | undefined }

function harness (answers: (seen: Seen) => unknown = () => ({ mountId: 'm1' })): { answerer: ReturnType<typeof createGatherAnswerer>, seen: Seen[], sources: Map<string, GatherSourceFacts> } {
  const seen: Seen[] = []
  const sources = new Map<string, GatherSourceFacts>([[ROW, SOURCE]])
  const answerer = createGatherAnswerer({
    call: async (principal, code, fn, args, options) => {
      const entry: Seen = { principal, code, fn, args, provider: options.provider, onBehalfOf: options.onBehalfOf, signal: options.signal }
      seen.push(entry)
      const answer = answers(entry)
      if (answer instanceof Error) throw answer
      return answer
    },
    sourceOf: (row) => sources.get(row)
  })
  return { answerer, seen, sources }
}

const mount = (over: Partial<Message> = {}, recordType: 'arw' | 'magnet' = 'arw'): Message => ({
  type: 'gather-call', id: 1, row: ROW, onBehalfOf: 'load of bisq.eth', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'mount', recordType, value: 'A'.repeat(43), partition: 'space-a' },
  ...over
})
const read = (over: Partial<Message> = {}, mountId = 'm1'): Message => ({
  type: 'gather-call', id: 2, row: ROW, onBehalfOf: 'load of bisq.eth', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'read', value: 'A'.repeat(43), mountId, path: '/', offset: 0, length: 1024 },
  ...over
})
const report = (over: Partial<Message> = {}): Message => ({ ...read(over), call: { fn: 'report', mountId: 'm1' } })

const failure = (code: string): Error => Object.assign(new Error(code), { code })

describe('answering the verifier host about a source that runs as a page', () => {
  it('asks the row\'s own provider, as the verifier, on behalf of the load, and hands back what it answered', async () => {
    const { answerer, seen } = harness()
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: true, value: { mountId: 'm1' } })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ principal: 'internal:verifier', code: 'DATA_GATHERING_0_1', fn: 'mount', args: ['arw', 'A'.repeat(43), 'space-a'], provider: PRINCIPAL, onBehalfOf: 'load of bisq.eth' })
  })

  it('records the space a mount hands the source for the host the provider says it asked, before the call is sent, and sends nothing when the record is refused', async () => {
    const told: string[] = []
    let refusing = false
    let reached = 0
    const answerer = createGatherAnswerer({
      call: async (_principal, _code, _fn, _args, options) => { await options.hostAsked?.('nym'); reached += 1; return { mountId: 'm1' } },
      sourceOf: (row) => row === ROW ? SOURCE : undefined,
      handed: (provider, space, to) => { if (refusing) throw new Error('the site has no share left'); told.push(`${provider} ${space} ${String(to.route)}`) }
    })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: true, value: { mountId: 'm1' } })
    expect(told).toEqual([`${PRINCIPAL} space-a nym`])
    refusing = true
    expect(await answerer.answer(mount({ id: 3 }), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(reached).toBe(1)
  })

  it('aborts a call the host gave up on for its silence as overdue, and one nobody wants without a reason', async () => {
    for (const [overdue, reason] of [[true, OVERDUE], [undefined, 'AbortError']] as const) {
      const { answerer, seen } = harness(async () => await new Promise(() => {}))
      void answerer.answer(mount(), 1)
      answerer.cancel(1, overdue)
      const aborted = seen[0]?.signal?.reason as unknown
      expect(overdue === true ? aborted : (aborted as Error).name).toBe(reason)
    }
  })

  it('refuses a row that is not an installed source, and asks nobody', async () => {
    const { answerer, seen } = harness()
    expect(await answerer.answer(mount({ row: 'ipfs-node' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount({ row: 'https://other.example#nope' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toEqual([])
  })

  it('asks a row set to Ask for a load the person said yes to, and never for a page\'s fetch', async () => {
    const { answerer, seen, sources } = harness()
    sources.set(ROW, { ...SOURCE, state: 'ask' })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: true, value: { mountId: 'm1' } })
    const before = seen.length
    expect(await answerer.answer(mount({ id: 3, onBehalfOf: 'fetch for app.example' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(read({ onBehalfOf: 'fetch for app.example' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(before)
    sources.set(ROW, SOURCE)
    expect(await answerer.answer(mount({ id: 4, onBehalfOf: 'fetch for app.example' }), 1)).toEqual({ ok: true, value: { mountId: 'm1' } })
  })

  it('refuses a mount of a record type other than the one its row loads', async () => {
    const { answerer, seen } = harness()
    expect(await answerer.answer(mount({}, 'magnet'), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toEqual([])
  })

  it('refuses a source its person turned off or removed since the row was last read', async () => {
    const { answerer, seen, sources } = harness()
    await answerer.answer(mount(), 1)
    sources.delete(ROW)
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(seen).toHaveLength(1)
  })

  describe('a mount id', () => {
    it('is served only to the provider, host and profile space it was minted for', async () => {
      const { answerer, seen } = harness()
      await answerer.answer(mount(), 1)
      expect(await answerer.answer(read(), 1)).toMatchObject({ ok: true })
      expect(await answerer.answer(report(), 1)).toMatchObject({ ok: true })
      const before = seen.length
      expect(await answerer.answer(read({ partition: 'space-b' }), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read(), 2)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(report({ partition: 'space-b' }), 1)).toEqual({ ok: false, code: 'denied' })
      expect(seen).toHaveLength(before)
    })

    it('is not served at all when it was never minted, or when the host is gone', async () => {
      const { answerer, seen } = harness()
      expect(await answerer.answer(read({}, 'never'), 1)).toEqual({ ok: false, code: 'denied' })
      await answerer.answer(mount(), 1)
      answerer.forget()
      expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
      expect(seen).toHaveLength(1)
    })

    it('is bound to the provider that minted it: another provider\'s row cannot read it', async () => {
      const { answerer, seen, sources } = harness()
      sources.set('https://other.example#arw', { provider: 'integration:https://other.example#arw', record: 'arw', state: 'on' })
      await answerer.answer(mount(), 1)
      expect(await answerer.answer(read({ row: 'https://other.example#arw' }), 1)).toEqual({ ok: false, code: 'denied' })
      expect(seen).toHaveLength(1)
    })

    it('goes to the newer mount when a source hands the same id to a mount in another space, and the earlier space reads nothing', async () => {
      const { answerer } = harness()
      await answerer.answer(mount(), 1)
      expect(await answerer.answer(mount({ id: 3, partition: 'space-b', call: { fn: 'mount', recordType: 'arw', value: 'B'.repeat(43), partition: 'space-b' } }), 1)).toMatchObject({ ok: true })
      expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read({ partition: 'space-b', call: { fn: 'read', value: 'B'.repeat(43), mountId: 'm1', path: '/', offset: 0, length: 1024 } }), 1)).toMatchObject({ ok: true })
    })

    it('is read only on the route it was stamped for', async () => {
      const { answerer, seen } = harness()
      await answerer.answer(mount({ route: 'socks5' }), 1)
      expect(await answerer.answer(read({ route: 'integration' }), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read({ route: 'socks5' }), 1)).toMatchObject({ ok: true })
      expect(seen.filter((call) => call.fn === 'read')).toHaveLength(1)
      // The page on another route has ids of its own, so the same id there takes nothing from this one.
      expect(await answerer.answer(mount({ id: 3, route: 'nym' }), 1)).toMatchObject({ ok: true })
      expect(await answerer.answer(read({ route: 'socks5' }), 1)).toMatchObject({ ok: true })
    })

    it('may be handed again to a mount in the same space', async () => {
      const { answerer } = harness()
      await answerer.answer(mount(), 1)
      expect(await answerer.answer(mount({ id: 3, call: { fn: 'mount', recordType: 'arw', value: 'B'.repeat(43), partition: 'space-a' } }), 1)).toMatchObject({ ok: true })
    })

    it('is not bound by a mount that failed', async () => {
      const { answerer } = harness((seen) => seen.fn === 'mount' ? failure('invalid') : { found: false })
      expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'invalid' })
      expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'denied' })
    })

    it('is remembered for a bounded number of mounts of a source, the one read or minted least recently forgotten first', async () => {
      let next = 0
      const { answerer } = harness((seen) => seen.fn === 'mount' ? { mountId: `m${String(next++)}` } : { found: true })
      for (let index = 0; index < MAX_BOUND_MOUNTS; index++) await answerer.answer(mount({ id: index + 10 }), 1)
      expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
      await answerer.answer(mount({ id: 5000 }), 1)
      expect(await answerer.answer(read({}, 'm1'), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
      expect(await answerer.answer(read({}, `m${String(MAX_BOUND_MOUNTS)}`), 1)).toMatchObject({ ok: true })
    })

    it('counts a mount id answered again as minted now', async () => {
      let next = 0
      let again = false
      const { answerer } = harness((seen) => seen.fn === 'mount' ? { mountId: again ? 'm0' : `m${String(next++)}` } : { found: true })
      for (let index = 0; index < MAX_BOUND_MOUNTS; index++) await answerer.answer(mount({ id: index + 10 }), 1)
      again = true
      await answerer.answer(mount({ id: 5000 }), 1)
      again = false
      await answerer.answer(mount({ id: 5001 }), 1)
      expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
    })

    it('is forgotten for no other source\'s mounts', async () => {
      let next = 0
      const { answerer, sources } = harness(() => ({ mountId: `m${String(next++)}` }))
      const other = 'https://torrent.example#other-source'
      sources.set(other, { provider: 'integration:https://torrent.example#other-source', record: 'arw', state: 'on' })
      await answerer.answer(mount(), 1)
      for (let index = 0; index <= MAX_BOUND_MOUNTS; index++) await answerer.answer(mount({ id: index + 10, row: other }), 1)
      expect(await answerer.answer(read({}, 'm0'), 1)).toMatchObject({ ok: true })
    })
  })

  describe('a space the browser retired', () => {
    it('ends the mounts made in it, and no other', async () => {
      let next = 0
      const { answerer } = harness((seen) => seen.fn === 'mount' ? { mountId: `m${String(next++)}` } : { found: true })
      await answerer.answer(mount(), 1)
      await answerer.answer({ ...mount({ id: 3, partition: 'space-b' }), call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'space-b' } }, 1)
      answerer.retired(['space-a'])
      expect(await answerer.answer(read({}, 'm0'), 1)).toEqual({ ok: false, code: 'denied' })
      expect(await answerer.answer(read({ partition: 'space-b' }, 'm1'), 1)).toMatchObject({ ok: true })
    })
  })

  describe('the calls of one profile space to a source', () => {
    it('are at most as many as the host has open for it, and another space is still served', async () => {
      const { answerer, seen } = harness(async () => await new Promise(() => {}))
      for (let index = 0; index < MAX_PARTITION_GATHER_CALLS; index++) void answerer.answer(mount({ id: 10 + index }), 1)
      expect(await answerer.answer(mount({ id: 50 }), 1)).toEqual({ ok: false, code: 'limit' })
      void answerer.answer({ ...mount({ id: 51, partition: 'space-b' }), call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'space-b' } }, 1)
      expect(seen).toHaveLength(MAX_PARTITION_GATHER_CALLS + 1)
    })
  })

  describe('a failure', () => {
    it.each(['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'])('of the standards that says %s reaches the host as it is', async (code) => {
      const { answerer } = harness(() => failure(code))
      expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code })
    })

    it('of any other kind reaches the host as unavailable, with none of its words', async () => {
      const { answerer } = harness(() => new Error('the page at https://secret.example crashed'))
      expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    })
  })

  describe('a call the host stops waiting for', () => {
    it('is told to stop: the signal the standards were given fires', async () => {
      const { answerer, seen } = harness(() => new Promise<never>(() => {}))
      const pending = answerer.answer(mount(), 1)
      await Promise.resolve()
      expect(seen[0]?.signal?.aborted).toBe(false)
      answerer.cancel(1)
      expect(seen[0]?.signal?.aborted).toBe(true)
      void pending
    })

    it('is stopped, all of them, when the host is gone', async () => {
      const { answerer, seen } = harness(() => new Promise<never>(() => {}))
      void answerer.answer(mount(), 1)
      void answerer.answer(read({ id: 5 }), 1)
      await Promise.resolve()
      answerer.forget()
      expect(seen.every((entry) => entry.signal?.aborted === true)).toBe(true)
    })
  })
})

describe('a read of a mount whose source started again since', () => {
  it('is one of a mount nobody holds, so the verifier host mounts again, and a failure of the same host stays what it was', async () => {
    let host: object = {}
    let failing = false
    const answerer = createGatherAnswerer({
      call: async (_principal, _code, _fn, _args, options) => {
        await options.hostAsked?.(undefined, host)
        if (failing) throw failure('invalid')
        return { mountId: 'm1' }
      },
      sourceOf: (row) => row === ROW ? SOURCE : undefined
    })
    await answerer.answer(mount(), 1)
    failing = true
    expect(await answerer.answer(read(), 1)).toEqual({ ok: false, code: 'invalid' })
    host = {}
    expect(await answerer.answer(read({ id: 3 }), 1)).toEqual({ ok: false, code: 'denied' })
  })
})
