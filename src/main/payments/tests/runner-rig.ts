// The runner over fake executors and a facilitator, on a directory of its own: what the tests of the runner share.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { createPaymentRunner } from '../runner.js'
import type { RunnerDeps } from '../runner.js'
import { fakeExecutor, fakeFacilitator, legOf, NOW } from './payments-fixture.js'
import type { Fake } from './payments-fixture.js'

export function rig (options: { dir?: string, executors?: Fake[], rules?: PaymentRules, live?: () => boolean, privateSession?: boolean, facilitator?: ReturnType<typeof fakeFacilitator>, facilitatorOff?: boolean, ruleContext?: RunnerDeps['ruleContext'], readPrices?: RunnerDeps['readPrices'], after?: RunnerDeps['after'], delay?: RunnerDeps['delay'], logs?: string[] } = {}) {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-payments-'))
  const executors = options.executors ?? [fakeExecutor()]
  const facilitator = options.facilitator ?? fakeFacilitator()
  let live = options.live ?? ((): boolean => true)
  let rules = options.rules ?? NO_RULES
  let facilitatorOn = options.facilitatorOff !== true
  const clock = { at: NOW }
  const deps: RunnerDeps = {
    dir,
    privateSession: options.privateSession ?? false,
    executorFor: (id) => executors.find((executor) => executor.id === id),
    knownExecutors: new Set(executors.map((executor) => executor.id)),
    facilitatorFor: (id) => facilitatorOn && id === facilitator.id ? facilitator : undefined,
    rules: () => rules,
    ruleContext: options.ruleContext ?? ((unit) => ({ unit, priceFee: (fee) => fee.amount })),
    ...(options.readPrices === undefined ? {} : { readPrices: options.readPrices }),
    tabIsLive: () => live(),
    now: () => clock.at,
    delay: options.delay ?? (async () => { await Promise.resolve() }),
    ...(options.after === undefined ? {} : { after: options.after }),
    log: (message) => { options.logs?.push(message) }
  }
  const runner = createPaymentRunner(deps)
  return { runner, dir, executors, facilitator, deps, clock, setLive: (next: () => boolean) => { live = next }, setRules: (next: PaymentRules) => { rules = next }, setFacilitatorOn: (on: boolean) => { facilitatorOn = on }, file: (): string => readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8') }
}

export const TWO = [legOf(false), legOf(true)]
