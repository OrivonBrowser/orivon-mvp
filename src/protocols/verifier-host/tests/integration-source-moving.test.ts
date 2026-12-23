import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MountedSite } from '../../resolution/providers.js'
import { arweaveContent } from '../../resolution/tests/content-pointers.test-helpers.js'
import { createGatherAsker } from '../gather-asker.js'
import { createIntegrationSource } from '../integration-source.js'
import { watchMount } from '../mount-progress.js'
import type { FromHost, GatherSource } from '../protocol.js'
import { MountDeadline } from '../serve/mount-deadline.js'

const SOURCE: GatherSource = { row: 'https://arweave.example#arw-source', record: 'arw', name: 'Arweave example' }
const ARW = 'a'.repeat(43)
const RECORDS = [{ type: 'arw', pointer: arweaveContent(ARW), provenance: { via: 'fixture' } }] as const
const ANSWER = { mountId: 'm1', identity: `arw:${ARW}`, pointers: [], ddoc: { status: 'met', refusals: [] } }

/** A mount under a mount's deadline, of a source main answers for by hand. */
function mounting (): { say: (detail: string, id?: number) => void, answer: () => void, ended: () => 'open' | 'mounted' | 'failed', expired: () => boolean, deadlineMs: () => number | undefined, calls: () => number, callId: () => number, cancelled: () => FromHost | undefined } {
  const posted: FromHost[] = []
  const asker = createGatherAsker((message) => { posted.push(message) })
  const source = createIntegrationSource({ source: SOURCE, asker, salt: 'aabbccdd' })
  let expired = false
  const watch = new MountDeadline(45_000, () => { expired = true })
  watch.loadingContent()
  let ended: 'open' | 'mounted' | 'failed' = 'open'
  void watchMount(watch, async (): Promise<MountedSite> => await source.mount('site.eth', RECORDS, undefined, 'https://site.eth', { report: () => {} }))
    .then(() => { ended = 'mounted' }, () => { ended = 'failed' })
    .finally(() => { watch.stop() })
  const call = (): Extract<FromHost, { type: 'gather-call' }> | undefined => posted.find((message): message is Extract<FromHost, { type: 'gather-call' }> => message.type === 'gather-call')
  return {
    say: (detail, id = call()?.id ?? 0) => { asker.progress({ type: 'call-progress', kind: 'gather', id, detail }) },
    answer: () => { asker.reply({ type: 'gather-reply', id: call()?.id ?? 0, ok: true, value: ANSWER }) },
    ended: () => ended,
    expired: () => expired,
    deadlineMs: () => call()?.deadlineMs,
    calls: () => posted.filter((message) => message.type === 'gather-call').length,
    callId: () => posted.filter((message): message is Extract<FromHost, { type: 'gather-call' }> => message.type === 'gather-call').at(-1)?.id ?? 0,
    cancelled: () => posted.find((message) => message.type === 'gather-cancel')
  }
}

const wait = async (ms: number): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

describe('a mount of a source that runs as a page', () => {
  afterEach(() => { vi.useRealTimers() })

  it('goes on while the source says what it is doing, and moves the deadline of the mount', async () => {
    vi.useFakeTimers()
    const load = mounting()
    for (let i = 0; i < 5; i++) {
      await wait(11_000)
      load.say(`${String(i + 1)} chunks`)
    }
    expect([load.ended(), load.expired()]).toEqual(['open', false])
    load.answer()
    await wait(0)
    expect(load.ended()).toBe('mounted')
    expect(load.deadlineMs()).toBe(60_000)
  })

  it('that says nothing is cut at the time one call has', async () => {
    vi.useFakeTimers()
    const load = mounting()
    await wait(31_000)
    expect(load.ended()).toBe('open')
    await wait(1_500)
    expect(load.ended()).toBe('failed')
    expect(load.cancelled()).toMatchObject({ overdue: true })
  })

  it('is asked again while it still says lines when the longest a call takes is over, and no more once it is silent', async () => {
    vi.useFakeTimers()
    const load = mounting()
    for (let i = 0; i < 35; i++) {
      await wait(2_000)
      load.say('still going', load.callId())
    }
    expect([load.ended(), load.expired(), load.calls()]).toEqual(['open', false, 2])
    await wait(65_000)
    expect([load.ended(), load.calls()]).toEqual(['failed', 2])
  })

  it('is not helped by a line of another call', async () => {
    vi.useFakeTimers()
    const load = mounting()
    await wait(20_000)
    load.say('1 chunk', 99)
    await wait(12_500)
    expect(load.ended()).toBe('failed')
  })

  it('does not pay for the start of its node', async () => {
    vi.useFakeTimers()
    const load = mounting()
    await wait(1_000)
    load.say('Waiting for the node to start')
    await wait(20_000)
    load.say('Reading the index')
    await wait(19_000)
    load.answer()
    await wait(0)
    expect(load.ended()).toBe('mounted')
  })
})
