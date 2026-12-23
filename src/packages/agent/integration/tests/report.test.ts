import { describe, expect, it } from 'vitest'
import { FAILURE_ENDS } from '../bounds.js'
import { BUILD_ENDINGS } from '../build/counts.js'
import { TEMPLATE_IDS } from '../build/templates.js'
import { CALL_OUTCOMES, PLAN_OUTCOMES } from '../codes/counts.js'
import { TOOL_CODES } from '../codes/uses.js'
import { onlyCounts } from '../../../../integrations/report-facts.js'
import { MAX_INCLUDED_TASK_BYTES } from '../last-task.js'
import type { LastTask } from '../last-task.js'
import { factsOf, taskDetail } from '../report.js'
import type { UsageCounts } from '../report.js'
import { TOOL_NAMES } from '../workspace/store.js'

/** The grammar `orivonIntegration.report` holds a statement to. */
const KEY = /^[a-z][a-z0-9.-]{0,47}$/

const all = <K extends string>(keys: readonly K[], value: number): Record<K, number> => Object.fromEntries(keys.map((key) => [key, value])) as Record<K, number>

const EVERY: UsageCounts = {
  conversations: 9,
  bytes: 900,
  tasks: { done: 1, stopped: 1, paused: 1, stepLimit: 1, tokenLimit: 1, failed: 1, running: 1, steps: 1, tokens: 1, failures: all(FAILURE_ENDS, 1) },
  workspace: { files: 1, bytes: 1, checkpoints: 1, restores: 1, calls: Object.fromEntries(TOOL_NAMES.map((tool) => [tool, { ok: 1, error: 1 }])) as never },
  builds: { endings: all(BUILD_ENDINGS, 1), templates: all(TEMPLATE_IDS, 1) },
  codes: { calls: Object.fromEntries(TOOL_CODES.map((code) => [code, all(CALL_OUTCOMES, 1)])), plans: all(PLAN_OUTCOMES, 1) }
}

describe('what the agent states for a bug report', () => {
  it('is within the bounds of a statement even when every count is more than nothing: at most 128 facts, each key in its grammar, each value a number', () => {
    const facts = factsOf(EVERY)
    expect(Object.keys(facts).length).toBeLessThanOrEqual(128)
    for (const [key, value] of Object.entries(facts)) {
      expect(key).toMatch(KEY)
      expect(typeof value).toBe('number')
    }
    expect(onlyCounts(facts)).toBe(true)
    expect(facts).toMatchObject({ conversations: 9, 'storage-bytes': 900, 'tasks.step-limit': 1, 'workspace.list-files.ok': 1, 'builds.ok': 1, 'plans.allowed': 1 })
  })

  it('leaves out the counts that are nothing, but for the two totals', () => {
    const none = factsOf({ conversations: 0, bytes: 0, tasks: { done: 0, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 0, tokens: 0 } })
    expect(none).toEqual({ conversations: 0, 'storage-bytes': 0 })
  })
})

const TASK: LastTask = { state: 'done', message: 'Keep my notes', answer: 'Kept.', tokens: 900, steps: [{ tokens: 900, calls: [{ label: 'read_file', outcome: 'ok' }] }], modes: { manual: 1 } }

describe('the last task as the detail a person may tick', () => {
  it('holds what they asked, what the agent answered, how it ended, the modes and each step', () => {
    const text = taskDetail(TASK)
    for (const words of ['The task ended: done, 900 tokens in 1 step.', 'Requests by mode: Manual 1.', 'Keep my notes', 'Kept.', '1. 900 tokens; read_file: ok']) expect(text).toContain(words)
  })

  it('says there is no answer, and writes a label the model made up on one line', () => {
    const text = taskDetail({ ...TASK, answer: null, steps: [{ tokens: 1, calls: [{ label: 'a\nb', outcome: 'declined' }] }] })
    expect(text).toContain('(no answer)')
    expect(text).toContain('a b: declined')
  })

  it('never passes the bound of a detail in bytes, however much it is given', () => {
    const text = taskDetail({ ...TASK, message: 'é '.repeat(5000), answer: 'é '.repeat(5000) })
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_INCLUDED_TASK_BYTES)
  })
})
