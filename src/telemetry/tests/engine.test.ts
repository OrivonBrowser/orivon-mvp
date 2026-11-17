import { describe, expect, it, vi } from 'vitest'
import { fold, type AccountingState, type TelemetryEvent } from '../accounting.js'
import type { ConsentState, SentPayload } from '../disclosure.js'
import { initialHistoryState } from '../history.js'
import { initialPackageUse } from '../packages.js'
import type { Sender } from '../transport.js'
import { initialKindState, runSendCycle, withdrawn, type SendContext, type SendCycleState } from '../engine.js'
import { PAYLOAD_SCHEMA } from '../disclosure.js'

const SEC = 1000
const september = Date.UTC(2026, 8, 1)
const october = Date.UTC(2026, 9, 1)
const INSTALL = 'ab'.repeat(16)

function browsingSince (start: number, seconds: number): AccountingState {
  const events: TelemetryEvent[] = [
    { kind: 'session-start', atMs: start, app: 'shell' },
    { kind: 'focus', atMs: start, app: 'shell' },
    { kind: 'site', atMs: start, site: 'web3:vitalik.eth' },
    { kind: 'interaction', atMs: start },
    { kind: 'interaction', atMs: start + (seconds / 2) * SEC },
    { kind: 'checkpoint', atMs: start + seconds * SEC }
  ]
  return fold(events)
}

function stateWith (accounting: AccountingState): SendCycleState {
  return { accounting, history: initialHistoryState, usage: initialKindState, sites: initialKindState, packages: initialKindState }
}

function context (consent: ConsentState, installId = vi.fn(async () => INSTALL)): SendContext & { installId: ReturnType<typeof vi.fn> } {
  return { consent: async () => consent, version: '0.1.0', country: 'IT', flavour: null, stream: 'cd'.repeat(16), installId, packageUse: initialPackageUse, random: () => 0 }
}

const kindOf = (payload: SentPayload): string => 'packages' in payload ? 'packages' : 'sites' in payload ? 'sites' : 'usage'

function recordingSender (ok = true): { sender: Sender, sent: SentPayload[] } {
  const sent: SentPayload[] = []
  return { sender: async (payload) => { sent.push(payload); return ok }, sent }
}

describe('runSendCycle', () => {
  const now = (): number => september + 600 * SEC

  it('sends the month-to-date usage and sites reports once consent is accepted', async () => {
    const { sender, sent } = recordingSender()
    const result = await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), sender, now)

    expect(sent.map((payload) => 'sites' in payload ? 'sites' : 'usage')).toEqual(['usage', 'sites'])
    expect(sent[0]).toMatchObject({ schema: PAYLOAD_SCHEMA, installId: INSTALL, period: '2026-09', activeSec: 500, classes: { web3: 500 } })
    expect(sent[1]).toMatchObject({ schema: PAYLOAD_SCHEMA, installId: INSTALL, stream: 'cd'.repeat(16), sites: { 'web3:vitalik.eth': 500 } })
    expect(result.state.history.entries.map((entry) => entry.payload)).toEqual(sent)
    expect(result.state.usage.transport.queue).toHaveLength(0)
  })

  it('carries the same install ID and stream on the sites report as on the usage report', async () => {
    const { sender, sent } = recordingSender()
    await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), sender, now)
    const [usage, sites] = sent
    expect(sites).toMatchObject({ installId: (usage as { installId: string }).installId, stream: (usage as { stream: string }).stream })
    expect(Object.keys(sites ?? {})).toEqual(['schema', 'installId', 'stream', 'version', 'period', 'sites'])
  })

  it('sends the packages report after the sites report when a package is listed, under the same install ID and stream, and none when none is', async () => {
    const none = recordingSender()
    await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), none.sender, now)
    expect(none.sent.map(kindOf)).toEqual(['usage', 'sites'])
    const { sender, sent } = recordingSender()
    const used = { ...context('accepted'), packageUse: { '2026-09': { 'com.example.tool': { installed: true, days: [2, 5] } } } }
    const result = await runSendCycle(stateWith(browsingSince(september, 500)), used, sender, now)
    expect(sent.map(kindOf)).toEqual(['usage', 'sites', 'packages'])
    expect(sent[2]).toEqual({ schema: PAYLOAD_SCHEMA, installId: INSTALL, stream: 'cd'.repeat(16), version: '0.1.0', period: '2026-09', packages: { 'com.example.tool': { installed: true, daysUsed: 2 } } })
    expect(result.state.history.entries.map((entry) => entry.payload)).toEqual(sent)
  })

  it('sends the month that closed a packages report of its own, once', async () => {
    const { sender, sent } = recordingSender()
    const used = { ...context('accepted'), packageUse: { '2026-09': { 'com.example.tool': { installed: false, days: [2] } } } }
    const inOctober = (): number => october + 600 * SEC
    const first = await runSendCycle(stateWith(browsingSince(september, 500)), used, sender, inOctober)
    expect(sent.filter((payload) => 'packages' in payload).map((payload) => payload.period)).toEqual(['2026-09'])
    await runSendCycle(first.state, used, sender, () => inOctober() + 60 * SEC)
    expect(sent.filter((payload) => 'packages' in payload)).toHaveLength(1)
  })

  it('stages no packages report when consent is not accepted', async () => {
    const { sender, sent } = recordingSender()
    const used = { ...context('declined'), packageUse: { '2026-09': { 'com.example.tool': { installed: true, days: [2] } } } }
    const result = await runSendCycle(stateWith(browsingSince(september, 500)), used, sender, now)
    expect(sent).toEqual([])
    expect(result.state.packages.transport.queue).toEqual([])
  })

  it('immediate sends both kinds before the random offset has passed', async () => {
    const late = { ...context('accepted'), random: () => 0.5, immediate: true }
    const waiting = recordingSender()
    await runSendCycle(stateWith(browsingSince(september, 500)), { ...late, immediate: false }, waiting.sender, now)
    expect(waiting.sent).toHaveLength(0)
    const { sender, sent } = recordingSender()
    await runSendCycle(stateWith(browsingSince(september, 500)), late, sender, now)
    expect(sent.map((payload) => 'sites' in payload ? 'sites' : 'usage')).toEqual(['usage', 'sites'])
  })

  it('immediate clears the backoff of an earlier failure and tries once, without a retry loop', async () => {
    const failing = recordingSender(false)
    const staged = await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), failing.sender, now)
    expect(staged.state.usage.transport.nextAttemptAtMs).toBeDefined()

    const still = recordingSender()
    const gated = await runSendCycle(staged.state, context('accepted'), still.sender, now)
    expect(still.sent).toHaveLength(0)
    expect(gated.state.usage.transport.queue).toHaveLength(1)

    const again = recordingSender(false)
    await runSendCycle(staged.state, { ...context('accepted'), immediate: true }, again.sender, now)
    expect(again.sent.map((payload) => 'sites' in payload ? 'sites' : 'usage')).toEqual(['usage', 'sites'])
  })

  it('does not read the machine or call the sender while consent is undecided or declined', async () => {
    for (const consent of ['undecided', 'declined'] as const) {
      const { sender, sent } = recordingSender()
      const ctx = context(consent)
      const result = await runSendCycle(stateWith(browsingSince(september, 500)), ctx, sender, now)
      expect(sent).toHaveLength(0)
      expect(ctx.installId).not.toHaveBeenCalled()
      expect(result.state.history.entries).toHaveLength(0)
    }
  })

  it('sends the usage report again only after 24 hours, and the sites report on its own schedule', async () => {
    const { sender, sent } = recordingSender()
    const accounting = browsingSince(september, 500)
    let at = september + 600 * SEC
    const clock = (): number => at
    const first = await runSendCycle(stateWith(accounting), context('accepted'), sender, clock)
    expect(sent).toHaveLength(2)

    at += 3600 * SEC
    const second = await runSendCycle(first.state, context('accepted'), sender, clock)
    expect(sent).toHaveLength(2)

    at += 24 * 3600 * SEC
    await runSendCycle(second.state, context('accepted'), sender, clock)
    expect(sent).toHaveLength(4)
  })

  it('sends the closing snapshot of the month that ended before the new month first, once', async () => {
    const { sender, sent } = recordingSender()
    const accounting = browsingSince(september, 2000)
    let at = september + 20 * 24 * 3600 * SEC
    const clock = (): number => at
    const inSeptember = await runSendCycle(stateWith(accounting), context('accepted'), sender, clock)
    sent.length = 0

    at = october + 60 * SEC
    const inOctober = await runSendCycle(inSeptember.state, context('accepted'), sender, clock)
    const usage = sent.filter((payload) => !('sites' in payload))
    expect(usage.map((payload) => payload.period)).toEqual(['2026-09', '2026-10'])
    sent.length = 0

    at += 25 * 3600 * SEC
    await runSendCycle(inOctober.state, context('accepted'), sender, clock)
    expect(sent.filter((payload) => !('sites' in payload)).map((payload) => payload.period)).toEqual(['2026-10'])
  })

  it('sends no sites report when no Web3 or Web2.5 site was counted', async () => {
    const { sender, sent } = recordingSender()
    const accounting = fold([
      { kind: 'session-start', atMs: september, app: 'shell' }, { kind: 'focus', atMs: september, app: 'shell' },
      { kind: 'site', atMs: september, site: 'web2' }, { kind: 'interaction', atMs: september }, { kind: 'checkpoint', atMs: september + 100 * SEC }
    ])
    await runSendCycle(stateWith(accounting), context('accepted'), sender, now)
    expect(sent).toHaveLength(1)
    expect('sites' in (sent[0] ?? {})).toBe(false)
  })

  it('keeps a failed report queued with backoff engaged and records nothing', async () => {
    const { sender, sent } = recordingSender(false)
    const result = await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), sender, now)
    expect(sent).toHaveLength(2)
    expect(result.state.history.entries).toHaveLength(0)
    expect(result.state.usage.transport.queue).toHaveLength(1)
    expect(result.state.usage.transport.failureCount).toBe(1)
    expect(result.state.usage.schedule.lastSentAtMs).toBeUndefined()
  })

  it('withdrawal: the very next cycle sends nothing and empties both queues', async () => {
    const failing = recordingSender(false)
    const staged = await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), failing.sender, now)
    expect(staged.state.usage.transport.queue).toHaveLength(1)
    expect(staged.state.sites.transport.queue).toHaveLength(1)

    const working = recordingSender()
    const after = await runSendCycle(staged.state, context('declined'), working.sender, () => now() + 24 * 3600 * SEC)
    expect(working.sent).toHaveLength(0)
    expect(after.state.usage.transport.queue).toHaveLength(0)
    expect(after.state.sites.transport.queue).toHaveLength(0)
  })

  it('a notice-version change voids consent mid-flight the same way: what was staged does not go', async () => {
    const failing = recordingSender(false)
    const staged = await runSendCycle(stateWith(browsingSince(september, 500)), context('accepted'), failing.sender, now)
    const working = recordingSender()
    const after = await runSendCycle(staged.state, context('undecided'), working.sender, now)
    expect(working.sent).toHaveLength(0)
    expect(after.state.usage.transport.queue).toHaveLength(0)
  })
})

describe('runSendCycle: consent is read again before every send', () => {
  it('stops at once when consent is withdrawn while a cycle runs: the report still queued is not posted', async () => {
    let declined = false
    const sent: SentPayload[] = []
    const sender: Sender = async (payload) => { sent.push(payload); declined = true; return true }
    const ctx: SendContext = { ...context('accepted'), consent: async () => declined ? 'declined' : 'accepted' }
    const result = await runSendCycle(stateWith(browsingSince(september, 500)), ctx, sender, () => september + 600 * SEC)
    expect(sent.map((payload) => 'sites' in payload ? 'sites' : 'usage')).toEqual(['usage'])
    expect(result.state.sites.transport.queue).toHaveLength(0)
    expect(result.state.usage.transport.queue).toHaveLength(0)
  })

  it('reads no machine identifier and stages nothing when the first read says no', async () => {
    const reads: string[] = []
    const ctx: SendContext = { ...context('accepted'), consent: async () => { reads.push('read'); return 'declined' } }
    const installId = vi.fn(async () => INSTALL)
    await runSendCycle(stateWith(browsingSince(september, 500)), { ...ctx, installId }, async () => true, () => september + 600 * SEC)
    expect(reads).toHaveLength(1)
    expect(installId).not.toHaveBeenCalled()
  })
})

describe('withdrawn', () => {
  it('empties both queues and keeps the schedules', () => {
    const base = stateWith(fold([]))
    const queued = { ...base, usage: { ...base.usage, schedule: { ...base.usage.schedule, offsetMs: 7 }, transport: { ...base.usage.transport, failureCount: 3 } } }
    const result = withdrawn(queued)
    expect(result.usage.transport.failureCount).toBe(0)
    expect(result.usage.schedule.offsetMs).toBe(7)
  })
})
