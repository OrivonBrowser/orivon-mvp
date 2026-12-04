import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { functionGroups, judgeLacking } from '../channel-groups.js'
import { wasUnsent } from '../channel-words.js'
import { NET, SITE, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

describe('the groups of a code', () => {
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()

  it('lists the functions of each group the document may answer, and the functions no group names as one group of their own', () => {
    expect(functionGroups((code) => view.functionsFor(code), view, NET)).toEqual([['getBlockHeight', 'getUTXOs'], ['broadcastTransaction']])
    expect(functionGroups(() => ['getBlockHeight', 'getUTXOs'], view, NET)).toEqual([['getBlockHeight', 'getUTXOs']])
    expect(functionGroups(() => ['getBlockHeight', 'madeUpBySite'], view, NET)).toEqual([['getBlockHeight'], ['madeUpBySite']])
    expect(functionGroups(() => ['definedByTheSite'], view, 'CALC_0_1@site.eth')).toEqual([['definedByTheSite']])
  })
})

describe('what a document that lacks functions leaves of a code', () => {
  const groups = [['getBlockHeight', 'getUTXOs'], ['broadcastTransaction']]

  it('answers the code when it lacks nothing, or lacks whole groups and gives at least one whole', () => {
    expect(judgeLacking(groups, [])).toEqual({ answered: true, left: new Set() })
    expect(judgeLacking(groups, ['broadcastTransaction'])).toEqual({ answered: true, left: new Set(['broadcastTransaction']) })
    expect(judgeLacking(groups, ['getBlockHeight', 'getUTXOs'])).toEqual({ answered: true, left: new Set(['getBlockHeight', 'getUTXOs']) })
  })

  it('refuses the code when it gives part of a group, nothing of any group, or a name the code does not have', () => {
    expect(judgeLacking(groups, ['getUTXOs'])).toEqual({ answered: false })
    expect(judgeLacking(groups, ['getBlockHeight', 'getUTXOs', 'broadcastTransaction'])).toEqual({ answered: false })
    expect(judgeLacking(groups, ['getOutspend'])).toEqual({ answered: false })
  })

  it('takes the functions of a code with no group at all as nothing to judge', () => {
    expect(judgeLacking([], [])).toEqual({ answered: true, left: new Set() })
  })
})

describe('a channel whose document leaves a whole group out', () => {
  const ask = (r: Rig, fn: string): Promise<unknown> => {
    const deadlineAt = Date.now() + 10_000
    const settled = r.channel.call({ code: NET, fn, args: fn === 'broadcastTransaction' ? [new Uint8Array(1)] : [], depth: 1, deadlineAt, signal: new AbortController().signal, serves: { caller: SITE, depth: 1, deadlineAt } })
    settled.catch(() => {})
    return settled
  }

  it('provides the code, sends the calls of the groups it gave, and answers a call of the group it left out unavailable without sending it, so a write is passed on as a read is', async () => {
    const r = rig({ provide: false, groups: true })
    r.channel.receive({ type: 'lacks', code: NET, missing: ['broadcastTransaction'] })
    r.channel.receive({ type: 'ready', provides: [NET] })
    expect(r.channel.provided()).toEqual([NET])
    expect(r.lacks).toEqual([{ code: NET, missing: [] }])
    const read = ask(r, 'getBlockHeight')
    await vi.advanceTimersByTimeAsync(0)
    const sent = callsOf(r.sent)
    expect(sent).toHaveLength(1)
    r.channel.receive({ type: 'reply', id: sent[0]?.id ?? 0, ok: true, value: 9 })
    await expect(read).resolves.toBe(9)
    const write = await ask(r, 'broadcastTransaction').catch((error: unknown) => error)
    expect(write).toMatchObject({ code: 'unavailable' })
    expect(wasUnsent(write)).toBe(true)
    expect(callsOf(r.sent)).toHaveLength(1)
    expect(r.strikes).toEqual([])
  })

  it('refuses the code when the document gave part of a group, and says so as it says any lack', async () => {
    const r = rig({ provide: false, groups: true })
    r.channel.receive({ type: 'lacks', code: NET, missing: ['getUTXOs'] })
    r.channel.receive({ type: 'ready', provides: [NET] })
    expect(r.channel.provided()).toEqual([])
    expect(r.lacks).toEqual([{ code: NET, missing: ['getUTXOs'] }])
  })

  it('refuses the code when the document left every group out', () => {
    const r = rig({ provide: false, groups: true })
    r.channel.receive({ type: 'lacks', code: NET, missing: ['getBlockHeight', 'getUTXOs', 'broadcastTransaction'] })
    r.channel.receive({ type: 'ready', provides: [NET] })
    expect(r.channel.provided()).toEqual([])
    expect(r.lacks).toEqual([{ code: NET, missing: ['getBlockHeight', 'getUTXOs', 'broadcastTransaction'] }])
  })

  it('does not mark a call the document was sent as unsent, whatever it answers', async () => {
    const r = rig({ groups: true })
    const read = ask(r, 'getBlockHeight')
    await vi.advanceTimersByTimeAsync(0)
    r.channel.receive({ type: 'reply', id: callsOf(r.sent)[0]?.id ?? 0, ok: false, code: 'unavailable' })
    expect(wasUnsent(await read.catch((error: unknown) => error))).toBe(false)
  })
})
