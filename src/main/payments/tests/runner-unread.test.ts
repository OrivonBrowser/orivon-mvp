import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import { rawMembers, rawRows } from '../../integrations/unread-rows.js'
import { LegError } from '../executors/executor.js'
import type { LegState } from '../executors/executor.js'
import { fileText } from '../in-progress-model.js'
import { IN_PROGRESS_ASIDE_PREFIX, IN_PROGRESS_FILE } from '../in-progress-store.js'
import type { StoreProblem } from '../kept-file.js'
import { SWAP_LOST_WORDS, SWAP_NOT_FOUND_WORDS, SWAPS_WAIT_WORDS, swapInCopyWords } from '../payments-view.js'
import { createPaymentRunner } from '../runner.js'
import type { RunnerDeps } from '../runner.js'
import { closes, fakeExecutor, fakeFacilitator, heldOf, legOf, NOW, OWN, paymentOf, planOf, storedLeg } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'

const idOf = (n: number): string => (900 + n).toString(16).padStart(16, '0')
/** A payment a newer build wrote, spelled so that writing it again from what was parsed would change its bytes. */
const future = (n: number): string => `{ "id": "${idOf(n)}",  "legs": "newer", "amount": 25.00 , "extra": [ 1.0 ] }`
const TOP = ', "newer": { "x": [1, 2.0] }'

function rig (options: { dir?: string, executors?: Fake[], swapsFile?: RunnerDeps['swapsFile'], delay?: RunnerDeps['delay'], rules?: () => PaymentRules, facilitator?: ReturnType<typeof fakeFacilitator>, clock?: { at: number } } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
  const executors = options.executors ?? [fakeExecutor()]
  const notes: StoreProblem[] = []
  const logs: string[] = []
  const facilitator = options.facilitator ?? fakeFacilitator()
  const clock = options.clock ?? { at: NOW }
  const deps: RunnerDeps = {
    dir,
    privateSession: false,
    executorFor: (id) => executors.find((executor) => executor.id === id),
    knownExecutors: new Set(executors.map((executor) => executor.id)),
    facilitatorFor: (id) => id === facilitator.id ? facilitator : undefined,
    rules: options.rules ?? (() => NO_RULES),
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: () => clock.at,
    delay: options.delay ?? (async () => { await Promise.resolve() }),
    log: (message) => { logs.push(message) },
    noteProblem: (problem) => { notes.push(problem) },
    ...(options.swapsFile === undefined ? {} : { swapsFile: options.swapsFile })
  }
  const runner = createPaymentRunner(deps)
  return { runner, dir, executors, notes, logs, facilitator, file: (): string => readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8') }
}

function seed (dir: string, rows: readonly string[], top = ''): void {
  writeFileSync(join(dir, IN_PROGRESS_FILE), `{ "version": 1, "payments": [${rows.join(',\n ')}]${top} }`)
}

const keptRows = (file: string): string[] => (rawRows(file, 'payments') ?? []).filter((row) => row.includes('"newer"'))

describe('the payments file keeps what the runner cannot read', () => {
  it('through a payment that is made and ends, and names those records in the panel and in the problems', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    const unread = [future(0), future(1), future(2)]
    seed(dir, unread, TOP)
    const ctx = rig({ dir })
    expect(ctx.notes.map((note) => note.code)).toEqual(['kept-records'])
    const begun = ctx.runner.begin(planOf([legOf(false), legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(keptRows(ctx.file())).toEqual(unread)
    expect(rawMembers(ctx.file())?.find((member) => member.key === 'newer')?.member).toBe('"newer":{ "x": [1, 2.0] }')
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['unreadable-0', 'unreadable-1', 'unreadable-2'])
    expect(ctx.runner.problems().map((problem) => problem.reason)).toEqual(['unreadable', 'unreadable', 'unreadable'])
  })

  it('never acts on one: a payment that names an executor this build has not is not resumed, started, advanced or refunded', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    const foreign = JSON.parse(fileText([paymentOf({ id: idOf(5), legs: [storedLeg({ state: 'refund-pending', held: heldOf({ executor: 'other', phase: 'refund-pending' }) })] })])).payments[0] as unknown
    seed(dir, [JSON.stringify(foreign), future(1)])
    const executor = fakeExecutor()
    const ctx = rig({ dir, executors: [executor] })
    ctx.runner.resume()
    await ctx.runner.settled()
    expect([executor.started, executor.advanced, executor.refunds, executor.adopted]).toEqual([[], [], [], []])
    expect(keptRows(ctx.file())).toEqual([future(1)])
    expect(rawRows(ctx.file(), 'payments')).toHaveLength(2)
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['unreadable-0', 'unreadable-1'])
  })

  it('go one at a time when the person dismisses them, the others staying as written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    seed(dir, [future(0), future(1), future(2)])
    const ctx = rig({ dir })
    expect(ctx.runner.dismiss('unreadable-1')).toBe(true)
    expect(keptRows(ctx.file())).toEqual([future(0), future(2)])
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['unreadable-0', 'unreadable-1'])
    expect(ctx.runner.dismiss('unreadable-7')).toBe(false)
    expect(keptRows(ctx.file())).toEqual([future(0), future(2)])
  })

  it('name the first few and say how many there are, so a file of thousands is no thousand rows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    seed(dir, Array.from({ length: 40 }, (_, n) => future(n)))
    const ctx = rig({ dir })
    const items = ctx.runner.view().items
    expect(items).toHaveLength(8)
    expect(items.at(-1)?.now).toContain('40 could not be read in all')
    expect(ctx.runner.problems()).toHaveLength(8)
    expect(keptRows(ctx.file())).toHaveLength(40)
  })

  it('are told apart in the panel by their place and the start of the id they say they have, and none shows what it holds', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    seed(dir, [future(0), future(1), '{"legs":"newer-with-no-id"}'])
    const items = rig({ dir }).runner.view().items
    expect(items.map((item) => item.title)).toEqual(['A saved payment (1, id 00000000)', 'A saved payment (2, id 00000000)', 'A saved payment (3)'])
    expect(JSON.stringify(items)).not.toContain('newer-with-no-id')
  })

  it('count a file set aside as a whole as one more, named by its copy, dismissed once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    writeFileSync(join(dir, IN_PROGRESS_FILE), '{"version":9')
    const ctx = rig({ dir })
    expect(readdirSync(dir).filter((name) => name.startsWith(IN_PROGRESS_ASIDE_PREFIX))).toHaveLength(1)
    expect(ctx.notes.map((note) => note.code)).toEqual(['in-progress-set-aside'])
    expect(ctx.runner.view().items[0]?.now).toContain(readdirSync(dir).find((name) => name.startsWith(IN_PROGRESS_ASIDE_PREFIX)) ?? 'missing')
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['unreadable-0'])
    expect(ctx.runner.dismiss('unreadable-0')).toBe(true)
    expect(ctx.runner.dismiss('unreadable-0')).toBe(false)
    expect(ctx.runner.view().items).toEqual([])
  })
})

describe('a payments file that can be neither read nor set aside', () => {
  it('is left as it is: no payment begins, nothing is written over it, and the panel and a report say so', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    mkdirSync(join(dir, IN_PROGRESS_FILE))
    const ctx = rig({ dir })
    expect(ctx.runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'unwritable' })
    expect(readdirSync(dir)).toEqual([IN_PROGRESS_FILE])
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['payments-file'])
    expect(ctx.notes.map((note) => note.code)).toEqual(['in-progress-unreadable', 'in-progress-blocked'])
    expect(JSON.stringify(ctx.notes.map((note) => note.summary))).not.toContain(dir)
  })
})

describe('a payments file of a version this build does not read', () => {
  const NEWER = '{"version":9,"payments":[{"id":"a1"}]}'
  const copies = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(IN_PROGRESS_ASIDE_PREFIX))

  it('is not renamed aside and gone on from empty: no payment begins, the file stays as it is with a copy beside it, and the panel offers to set it aside', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    writeFileSync(join(dir, IN_PROGRESS_FILE), NEWER)
    const ctx = rig({ dir })
    expect(ctx.runner.begin(planOf([legOf(true)]))).toEqual({ ok: false, reason: 'unwritable' })
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(NEWER)
    expect(copies(dir)).toHaveLength(1)
    expect(ctx.runner.view().items.map((item) => [item.id, item.actions])).toEqual([['payments-file', ['set-aside']]])
    expect(ctx.notes.map((note) => note.code)).toContain('in-progress-foreign')
  })

  it('is set aside only when the person says so: the file moves to its copy, the panel names that copy, and a payment can begin', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-runner-unread-'))
    writeFileSync(join(dir, IN_PROGRESS_FILE), NEWER)
    const ctx = rig({ dir })
    expect(ctx.runner.setAside('payments-file')).toBe(true)
    expect(readdirSync(dir).filter((name) => name === IN_PROGRESS_FILE)).toEqual([])
    expect(readFileSync(join(dir, copies(dir)[0] as string), 'utf8')).toBe(NEWER)
    expect(ctx.runner.view().items.map((item) => item.id)).toEqual(['unreadable-0'])
    expect(ctx.runner.view().items[0]?.now).toContain(copies(dir)[0] as string)
    expect(ctx.runner.setAside('payments-file')).toBe(false)
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    expect(begun.ok).toBe(true)
    await ctx.runner.settled()
    expect(readFileSync(join(dir, copies(dir)[0] as string), 'utf8')).toBe(NEWER)
  })

  it('has nothing to set aside for an id it does not know, in a private session, or when no file is blocked', () => {
    const ctx = rig()
    expect(ctx.runner.setAside('payments-file')).toBe(false)
    expect(ctx.runner.setAside('swaps-file')).toBe(false)
    expect(ctx.runner.setAside('unreadable-0')).toBe(false)
  })
})

describe('a state the next start would not read back', () => {
  it('is never kept as the signed state of a leg: nothing is sent, the signer is told to let it go, and the leg ends as a check that failed', async () => {
    const executor = fakeExecutor()
    const start = executor.start.bind(executor)
    executor.start = async (input, signal) => ({ ...(await start(input, signal)), aMemberNothingReads: 1 }) as LegState
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('failed')
    expect(executor.advanced).toEqual([])
    expect(executor.released).toHaveLength(1)
    expect(ctx.logs.some((line) => line.includes('would not be read back'))).toBe(true)
    expect(ctx.file()).not.toContain('aMemberNothingReads')
    // A refused check keeps the record, which is how the person is told the payment stopped; nothing it holds is a state the next start would not read.
    expect(ctx.runner.problems()).toMatchObject([{ reason: 'check-failed' }])
  })

  it('is kept by no other commit either: the file holds the payment as it was last written, a report is told once, and the run goes on', async () => {
    let seen = ''
    const executor = fakeExecutor('fake', { advance: (state, call) => {
      if (call === 2) seen = ctx.file()
      return { ...state, phase: state.phase === 'signed' ? 'broadcast' : state.phase === 'broadcast' ? 'confirming' : 'done', aMemberNothingReads: 1 } as LegState
    } })
    const ctx = rig({ executors: [executor] })
    const begun = ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(begun.ok && await begun.outcome).toBe('paid')
    expect(seen).not.toContain('aMemberNothingReads')
    expect(JSON.parse(seen).payments).toMatchObject([{ legs: [{ held: { phase: 'signed' } }] }])
    expect(ctx.notes.filter((note) => note.code === 'in-progress-unreadable-write')).toHaveLength(1)
    expect(ctx.logs.filter((line) => line.includes('would not be read back'))).toHaveLength(1)
  })

  it('is told to an executor that keeps an earlier step on the leg: the disk did not keep it, so it sends nothing', async () => {
    const executor = fakeExecutor()
    const start = executor.start.bind(executor)
    const answers: Array<boolean | undefined> = []
    executor.start = async (input, signal) => {
      const held = await start(input, signal)
      answers.push(input.sent?.('step', { chainId: 1, from: OWN, nonce: 3, txid: 'not a transaction id', sentAt: NOW }))
      return held
    }
    const ctx = rig({ executors: [executor] })
    ctx.runner.begin(planOf([legOf(true)]))
    await ctx.runner.settled()
    expect(answers).toEqual([false])
    expect(ctx.file()).not.toContain('not a transaction id')
  })

  describe('a later leg prepared again, whose state the next start would not read back', () => {
    /** A facilitator whose answer from its `from`th call on names a target too long to be read back. */
    const answering = (from: number) => {
      let calls = 0
      return fakeFacilitator({ prepare: async (leg, details) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: ++calls >= from ? `${details.destination}${'0'.repeat(200)}` : details.destination }) })
    }
    const legOfFile = (file: string): Record<string, unknown> => (JSON.parse(file) as { payments: Array<{ legs: Array<Record<string, unknown>> }> }).payments[0]?.legs[1] ?? {}

    it('shows no sheet when it is first prepared, ends as a check that failed, and is asked at no later launch', async () => {
      const executor = fakeExecutor()
      const ctx = rig({ executors: [executor], facilitator: answering(1) })
      const begun = ctx.runner.begin(planOf([legOf(false), legOf(true)]))
      await ctx.runner.settled()
      expect(begun.ok && await begun.outcome).toBe('failed')
      expect(executor.started).toHaveLength(1)
      expect(ctx.runner.problems()).toMatchObject([{ reason: 'check-failed' }])
      expect(legOfFile(ctx.file())).toMatchObject({ state: 'failed', stop: 'check-failed' })
      const later = fakeExecutor()
      const next = rig({ dir: ctx.dir, executors: [later], facilitator: answering(1) })
      next.runner.resume()
      await next.runner.settled()
      expect(later.started).toEqual([])
      expect(next.facilitator.prepared).toEqual([])
    })

    it('shows no sheet when its quote ran out while it waited, and is asked at no later launch', async () => {
      const clock = { at: NOW }
      const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
      const ctx = rig({ executors: [executor], facilitator: answering(2), clock })
      const begun = ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { expiresAt: NOW + 300_000 })]))
      await ctx.runner.settled()
      expect(executor.started).toHaveLength(3)
      clock.at = NOW + 300_001
      expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
      await ctx.runner.settled()
      expect(executor.started).toHaveLength(3)
      expect(begun.ok && await begun.outcome).toBe('failed')
      expect(legOfFile(ctx.file())).toMatchObject({ state: 'failed', stop: 'check-failed' })
      const later = fakeExecutor()
      const next = rig({ dir: ctx.dir, executors: [later], facilitator: answering(1), clock })
      next.runner.resume()
      await next.runner.settled()
      expect(later.started).toEqual([])
    })
  })
})

describe('the file of Lightning swaps, as the runner sees it', () => {
  it('names a count of unread swaps once, with no way to dismiss it', () => {
    const ctx = rig({ swapsFile: { blocked: () => undefined, kept: () => 2, aside: () => [] } })
    const items = ctx.runner.view().items
    expect(items.map((item) => item.id)).toEqual(['kept-swaps'])
    expect(items[0]?.now).toContain('2 records')
    expect(items[0]?.actions).toEqual([])
    expect(ctx.runner.dismiss('kept-swaps')).toBe(false)
    expect(rig({ swapsFile: { blocked: () => undefined, kept: () => 0, aside: () => [] } }).runner.view().items).toEqual([])
  })

  describe('a refund that is due while the file cannot be read', () => {
    const lockThenDue = (state: LegState): LegState => state.phase === 'signed' ? { ...state, phase: 'broadcast' } : { ...state, phase: 'refund-pending', refundAfterBlock: 870_123 }

    it('is not parked and not asked again: it waits, says why, tries again at every poll and goes on by itself once the file is read', async () => {
      let out: string | undefined = 'the file of swaps could not be read or set aside'
      let polls = 0
      const seen: { view: unknown, problems: unknown } = { view: undefined, problems: undefined }
      const executor = fakeExecutor(BOLTZ_FACILITATOR_ID, {
        advance: lockThenDue,
        refund: (state) => {
          if (out !== undefined) throw new LegError('refused', 'the file of swaps could not be read or set aside, so this swap cannot be found', 'swaps-file-blocked')
          return { ...state, phase: 'refunded' }
        }
      })
      let peek = (): void => {}
      const delay = async (): Promise<void> => {
        polls += 1
        if (polls === 2) peek()
        if (polls === 3) out = undefined
        await Promise.resolve()
      }
      const ctx = rig({ executors: [executor], delay, swapsFile: { blocked: () => out, kept: () => 0, aside: () => [] } })
      peek = () => {
        seen.view = ctx.runner.view().items[0]
        seen.problems = ctx.runner.problems()
      }
      const begun = ctx.runner.begin(planOf([legOf(true, BOLTZ_FACILITATOR_ID)]))
      await ctx.runner.settled()
      expect(seen.view).toMatchObject({ status: 'waiting', now: SWAPS_WAIT_WORDS, actions: [] })
      expect(seen.problems).toMatchObject([{ reason: 'waiting-swaps-file', facilitator: BOLTZ_FACILITATOR_ID }])
      expect(executor.refunds.length).toBeGreaterThanOrEqual(3)
      expect(executor.started).toHaveLength(1)
      expect(begun.ok && await begun.outcome).toBe('failed')
      expect(JSON.parse(ctx.file()).payments[0].legs[0].state).toBe('refunded')
      expect(ctx.logs.filter((line) => line.includes('a refund that is due was not signed'))).toEqual([])
    })

    it('is parked as before when the file is readable and the swap is not consistent, so a refusal with no cause named is not waited for', async () => {
      const executor = fakeExecutor(BOLTZ_FACILITATOR_ID, { advance: lockThenDue, refund: () => { throw new LegError('refused', 'the swap for this payment is not consistent') } })
      const ctx = rig({ executors: [executor], swapsFile: { blocked: () => undefined, kept: () => 0, aside: () => [] } })
      ctx.runner.begin(planOf([legOf(true, BOLTZ_FACILITATOR_ID)]))
      await ctx.runner.settled()
      expect(executor.refunds).toHaveLength(1)
      expect(ctx.runner.problems()).toMatchObject([{ reason: 'check-failed' }])
      expect(ctx.logs.filter((line) => line.includes('a refund that is due was not signed'))).toHaveLength(1)
    })

    it('is parked once as a swap that is not there when the file is read and no copy of it was set aside, with no Ask again that could only fail', async () => {
      const executor = fakeExecutor(BOLTZ_FACILITATOR_ID, { advance: lockThenDue, refund: () => { throw new LegError('refused', 'the swap for this payment is not kept', 'swap-not-found') } })
      const ctx = rig({ executors: [executor], swapsFile: { blocked: () => undefined, kept: () => 1, aside: () => [] } })
      ctx.runner.begin(planOf([legOf(true, BOLTZ_FACILITATOR_ID)]))
      await ctx.runner.settled()
      expect(executor.refunds).toHaveLength(1)
      expect(ctx.runner.problems()).toMatchObject([{ reason: 'swap-not-found' }])
      const item = ctx.runner.view().items[0]
      expect(item).toMatchObject({ status: 'waiting', now: SWAP_NOT_FOUND_WORDS, actions: [] })
      expect(item?.now).not.toContain('signature')
    })

    it('waits and says so, never parked as a failed check, when the swap is not in the file but a copy of the file that was set aside is kept', async () => {
      let polls = 0
      const seen: { view: unknown, problems: unknown } = { view: undefined, problems: undefined }
      const executor = fakeExecutor(BOLTZ_FACILITATOR_ID, { advance: lockThenDue, refund: () => { throw new LegError('refused', 'the swap for this payment is not kept', 'swap-not-found') } })
      let peek = (): void => {}
      const delay = async (): Promise<void> => {
        polls += 1
        if (polls === 4) { peek(); ctx.runner.stop() }
        await Promise.resolve()
      }
      const ctx = rig({ executors: [executor], delay, swapsFile: { blocked: () => undefined, kept: () => 0, aside: () => ['boltz-swaps.json.unreadable-1'] } })
      peek = () => { seen.view = ctx.runner.view().items[0]; seen.problems = ctx.runner.problems() }
      ctx.runner.begin(planOf([legOf(true, BOLTZ_FACILITATOR_ID)]))
      await ctx.runner.settled()
      expect(executor.refunds.length).toBeGreaterThanOrEqual(3)
      expect(seen.view).toMatchObject({ status: 'waiting', now: swapInCopyWords('boltz-swaps.json.unreadable-1'), actions: [] })
      expect(seen.problems).toMatchObject([{ reason: 'swap-in-copy' }])
      expect(ctx.logs.filter((line) => line.includes('a refund that is due was not signed'))).toEqual([])
    })
  })
})

describe('a payment being followed whose swap went with a swaps file that was set aside', () => {
  const gone = (): never => { throw new LegError('unavailable', 'the swap for this payment is not in the file of swaps', 'swap-not-found') }
  const lockThenGone = (state: LegState): LegState => state.phase === 'signed' ? { ...state, phase: 'broadcast' } : gone()

  async function followed (aside: string[]) {
    let polls = 0
    const seen: { view: unknown, problems: unknown } = { view: undefined, problems: undefined }
    let peek = (): void => {}
    const delay = async (): Promise<void> => {
      polls += 1
      if (polls === 4) { peek(); ctx.runner.stop() }
      await Promise.resolve()
    }
    const executor = fakeExecutor(BOLTZ_FACILITATOR_ID, { advance: lockThenGone })
    const ctx = rig({ executors: [executor], delay, swapsFile: { blocked: () => undefined, kept: () => 0, aside: () => aside } })
    peek = () => { seen.view = ctx.runner.view().items[0]; seen.problems = ctx.runner.problems() }
    ctx.runner.begin(planOf([legOf(true, BOLTZ_FACILITATOR_ID)]))
    await ctx.runner.settled()
    return { ...ctx, seen, executor }
  }

  it('waits, keeps being followed, and says the swap may be in the copy of the file that was set aside, with the way to get it back', async () => {
    const { seen, executor, file } = await followed(['boltz-swaps.json.unreadable-1'])
    expect(executor.advanced.length).toBeGreaterThanOrEqual(3)
    expect(seen.view).toMatchObject({ status: 'waiting', now: swapInCopyWords('boltz-swaps.json.unreadable-1', false), actions: [] })
    expect(swapInCopyWords('boltz-swaps.json.unreadable-1', false)).toMatch(/swap this payment is of.*rename the boltz-swaps\.json that is there now/)
    expect(seen.problems).toMatchObject([{ reason: 'swap-in-copy' }])
    expect(JSON.parse(file()).payments[0].legs[0].state).toBe('broadcast')
  })

  it('is parked once as a swap that is not there when no copy of the file is kept, ended by nothing and not told only as slow', async () => {
    const { runner, executor, file } = await followed([])
    expect(executor.advanced).toHaveLength(2)
    expect(runner.view().items[0]).toMatchObject({ status: 'waiting', now: SWAP_LOST_WORDS, actions: [] })
    expect(runner.problems()).toMatchObject([{ reason: 'swap-not-found' }])
    expect(JSON.parse(file()).payments[0].legs[0].state).toBe('broadcast')
  })
})

describe('a rule this version cannot read, as the runner meets it', () => {
  async function parkedAtSecondLeg (waived: boolean, rules: () => PaymentRules) {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor], rules })
    ctx.runner.begin(planOf([legOf(false), legOf(true)], waived ? { waived: ['unread'] } : {}))
    await ctx.runner.settled()
    expect(executor.started).toHaveLength(3)
    executor.script = {}
    return { ...ctx, executor, id: ctx.runner.view().items[0]?.id as string }
  }

  it('stops a leg that waited for its signature, and does not ask it', async () => {
    let rules: PaymentRules = NO_RULES
    const { runner, executor, id } = await parkedAtSecondLeg(false, () => rules)
    rules = { ...NO_RULES, ethereum: [{ kind: 'unread' }] }
    expect(runner.askAgain(id)).toBe(true)
    await runner.settled()
    expect(executor.started).toHaveLength(3)
    expect(runner.problems()).toMatchObject([{ facilitator: 'fake', reason: 'rule-broken' }])
  })

  it('asks it once the person set that rule aside for the payment', async () => {
    let rules: PaymentRules = NO_RULES
    const { runner, executor, id } = await parkedAtSecondLeg(true, () => rules)
    rules = { ...NO_RULES, ethereum: [{ kind: 'unread' }] }
    expect(runner.askAgain(id)).toBe(true)
    await runner.settled()
    expect(executor.started.length).toBeGreaterThan(3)
  })
})
