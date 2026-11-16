import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { MAX_CONTEXT_MESSAGES } from '../answer.js'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { MAX_CALLS_PER_STEP, MAX_TASK_STEPS } from '../budget.js'
import { LOW_WATER, MAX_CONTEXT_BYTES, boundContext } from '../context.js'
import { MAX_INPUT_MESSAGES, requestBytes } from '../request.js'
import { MAX_RESULT_BYTES } from '../untrusted.js'
import { answered, asking, earlierAnswer, problemWith, system, user } from './transcripts.js'

// The request of every step of a task that grows to its step limit, made as the loop makes it: the whole transcript so far, bounded. A request that does not begin
// with every message the request before it sent is a move of the cut: a provider's cache is lost from the first message that differs, and the Claude Code route ends
// its program and starts another. A move needs a request over the bound, and takes it down to LOW_WATER of the room the never-cut messages leave, so two moves are
// more than (1 - LOW_WATER) of that room of added bytes apart, and a task moves at most 1 + (bytes it adds) / ((1 - LOW_WATER) * room) times.
const total = (messages: readonly Message[]): number => messages.reduce((sum, message) => sum + requestBytes(message), 0)
const same = (a: Message | undefined, b: Message | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

interface Profile {
  /** The messages of step `n`: the model's and the results of its calls. */
  readonly step: (n: number) => Message[]
  /** The messages of the conversation before the task. */
  readonly earlier?: number
}

/** A step of `calls` calls whose results are `size(call)` bytes; with `file` more than 0 the calls write a file of that many bytes. */
function stepOf (n: number, calls: number, size: (call: number) => number, file = 0): Message[] {
  const ids = Array.from({ length: calls }, (_, call) => `s${String(n)}c${String(call)}`)
  const writing = file === 0 ? asking(ids) : asking(ids, 'write_file', { path: `site/${String(n)}.html`, content: 'f'.repeat(file) })
  return [writing, ...ids.map((id, call) => answered(id, `${String(n)}.${String(call)} ${'r'.repeat(size(call))}`))]
}

const PROFILES: Readonly<Record<string, Profile>> = {
  // Two to four calls of a few KB, every other step writing a file: what a site build looks like.
  typical: { step: (n) => stepOf(n, 2 + (n % 3), (call) => 500 + ((n * 7919 + call * 3571) % 9000), n % 2 === 0 ? 3000 : 0) },
  // One result at its bound, every step.
  heavy: { step: (n) => stepOf(n, 1, () => MAX_RESULT_BYTES) },
  // Four results at their bound, every step: one step is a third of the bound.
  large: { step: (n) => stepOf(n, 4, () => MAX_RESULT_BYTES) },
  // The most a step may ask for: eight results at their bound, every step, which is more than half of what a request may carry.
  extreme: { step: (n) => stepOf(n, MAX_CALLS_PER_STEP, () => MAX_RESULT_BYTES) },
  // The most messages: eight calls of a few bytes a step after the longest conversation, so it is the count of messages that a request outgrows.
  'many calls': { step: (n) => stepOf(n, MAX_CALLS_PER_STEP, () => 10), earlier: MAX_CONTEXT_MESSAGES - 1 }
}

interface Run {
  /** The requests, counted from 1, that do not begin with the one before them. */
  readonly moves: readonly number[]
  readonly largest: number
  /** The bytes and the messages that the steps of the task add, and the most that is never cut: the system message, the person's first message and the newest step at its largest. */
  readonly added: { readonly bytes: number, readonly messages: number }
  readonly fixed: { readonly bytes: number, readonly messages: number }
}

function run (profile: Profile): Run {
  const earlier = Array.from({ length: profile.earlier ?? 0 }, (_, index) => index % 2 === 0 ? user(`${String(index)} ${'h'.repeat(300)}`) : earlierAnswer(`${String(index)} ${'a'.repeat(300)}`))
  const person = user('p'.repeat(MAX_MESSAGE_CHARS))
  const steps = Array.from({ length: MAX_TASK_STEPS }, (_, n) => profile.step(n))
  const moves: number[] = []
  let sent: Message[] = []
  let largest = 0
  for (let upTo = 0; upTo < MAX_TASK_STEPS; upTo += 1) {
    const messages = [system(), ...earlier, person, ...steps.slice(0, upTo).flat()]
    const bound = boundContext(messages, earlier.length)
    largest = Math.max(largest, total(bound))
    expect(problemWith(bound), `the request of step ${String(upTo + 1)}`).toBeNull()
    expect(bound.filter((message) => message.role !== 'system').length).toBeLessThanOrEqual(MAX_INPUT_MESSAGES)
    expect(bound).toContain(person)
    const newest = steps[upTo - 1] ?? []
    expect(bound.slice(bound.length - newest.length)).toEqual(newest)
    if (sent.some((message, at) => !same(message, bound[at]))) moves.push(upTo + 1)
    sent = bound
  }
  return {
    moves,
    largest,
    added: { bytes: total(steps.flat()), messages: steps.flat().length },
    fixed: { bytes: total([system(), person]) + Math.max(...steps.map(total)), messages: 1 + Math.max(...steps.map((step) => step.length)) }
  }
}

const runs = new Map<string, Run>()
const runOf = (name: string): Run => {
  const known = runs.get(name)
  if (known !== undefined) return known
  const made = run(PROFILES[name] as Profile)
  runs.set(name, made)
  return made
}

describe('the cut of the request over the steps of a task', () => {
  for (const [name, profile] of Object.entries(PROFILES)) {
    it(`keeps each request of a task of ${String(MAX_TASK_STEPS)} steps of ${name} calls within the bound and moves it no more than the bytes added allow`, () => {
      const { moves, largest, added, fixed } = runOf(name)
      expect(largest).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
      // A request is over the bound on its bytes or on its count of messages, and each has its own room between two moves.
      const earlier = profile.earlier ?? 0
      const byBytes = Math.floor(added.bytes / ((1 - LOW_WATER) * (MAX_CONTEXT_BYTES - fixed.bytes)))
      const byCount = Math.floor(added.messages / ((1 - LOW_WATER) * (MAX_INPUT_MESSAGES - earlier - fixed.messages)))
      expect(moves.length).toBeLessThanOrEqual(Math.min(MAX_TASK_STEPS, 1 + byBytes + byCount))
    })
  }

  it('moves in a block, a handful of times in a task, once the transcript passes the bound: one step in eight or more, where the steps are of the usual size', () => {
    expect(runOf('typical').moves.length).toBeLessThanOrEqual(MAX_TASK_STEPS / 8)
    expect(runOf('heavy').moves.length).toBeLessThanOrEqual(MAX_TASK_STEPS / 5)
    expect(runOf('many calls').moves.length).toBeLessThanOrEqual(3)
  })

  it('has to move at nearly every step when one step is more than the room between two moves', () => {
    expect(runOf('extreme').moves.length).toBeGreaterThan(MAX_TASK_STEPS / 2)
  })
})
