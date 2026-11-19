import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { MAX_CONTEXT_MESSAGES } from '../answer.js'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { MAX_CALLS_PER_STEP } from '../budget.js'
import { LONG_TASK_STEPS } from './records.js'
import { LOW_WATER, MAX_CONTEXT_BYTES, MAX_REQUEST_BYTES, boundContext } from '../context.js'
import { MAX_INPUT_MESSAGES, pictureBytes, requestBytes } from '../request.js'
import { MAX_RESULT_BYTES } from '../untrusted.js'
import { answered, asking, checkOf, earlierAnswer, problemWith, system, user } from './transcripts.js'

// The request of every step of a task that grows to a hundred steps, made as the loop makes it: the whole transcript so far, bounded. A request that does not begin
// with every message the request before it sent is a move of the cut: a provider's cache is lost from the first message that differs, and the Claude Code route ends
// its program and starts another. A move needs a request over the bound, and takes it down to LOW_WATER of the room the never-cut messages leave, so two moves are
// more than (1 - LOW_WATER) of that room of added bytes apart, and a task moves at most 1 + (bytes it adds) / ((1 - LOW_WATER) * room) times.
const total = (messages: readonly Message[], images = false): number => messages.reduce((sum, message) => sum + requestBytes(message, images), 0)
const pictured = (messages: readonly Message[], images: boolean): number => messages.reduce((sum, message) => sum + pictureBytes(message, images), 0)
const KIB = 1024
const same = (a: Message | undefined, b: Message | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

interface Profile {
  /** The messages of step `n`: the model's and the results of its calls. */
  readonly step: (n: number) => Message[]
  /** The messages of the conversation before the task. */
  readonly earlier?: number
  /** The model reads the pictures the steps carry. */
  readonly images?: boolean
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

/** A task that builds and looks: the steps of a site build, and every fourth step a look at it whose picture is a screenshot of 80 KiB, one in three of them at the largest the code returns. */
const looks = (n: number): Message[] => n % 4 === 3 ? checkOf(n, n % 12 === 11 ? 256 * KIB : 80 * KIB) : PROFILES['typical']?.step(n) ?? []
const WITH_PICTURES: Readonly<Record<string, Profile>> = {
  'build and look': { step: looks, images: true },
  // A look after every step, as large as a picture gets: the most a task can do with pictures.
  'a look at every step': { step: (n) => checkOf(n, 256 * KIB), images: true },
  // The same task for a model that reads no picture: a picture is no part of the request, and the cut is the one of the task without looks.
  'build and look, no pictures': { step: looks }
}

interface Run {
  /** The requests, counted from 1, that do not begin with the one before them. */
  readonly moves: readonly number[]
  readonly largest: number
  /** The bytes and the messages that the steps of the task add, and the most that is never cut: the system message, the person's first message and the newest step at its largest. */
  readonly added: { readonly bytes: number, readonly messages: number }
  readonly fixed: { readonly bytes: number, readonly messages: number }
  /** The most the words of a request came to, pictures left out. */
  readonly words: number
}

function run (profile: Profile): Run {
  const images = profile.images === true
  const earlier = Array.from({ length: profile.earlier ?? 0 }, (_, index) => index % 2 === 0 ? user(`${String(index)} ${'h'.repeat(300)}`) : earlierAnswer(`${String(index)} ${'a'.repeat(300)}`))
  const person = user('p'.repeat(MAX_MESSAGE_CHARS))
  const steps = Array.from({ length: LONG_TASK_STEPS }, (_, n) => profile.step(n))
  const moves: number[] = []
  let sent: Message[] = []
  let largest = 0
  let words = 0
  for (let upTo = 0; upTo < LONG_TASK_STEPS; upTo += 1) {
    const messages = [system(), ...earlier, person, ...steps.slice(0, upTo).flat()]
    const bound = boundContext(messages, earlier.length, images)
    largest = Math.max(largest, total(bound, images))
    words = Math.max(words, total(bound, images) - pictured(bound, images))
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
    added: { bytes: total(steps.flat(), images), messages: steps.flat().length },
    fixed: { bytes: total([system(), person]) + Math.max(...steps.map((step) => total(step, images))), messages: 1 + Math.max(...steps.map((step) => step.length)) },
    words
  }
}

const runs = new Map<string, Run>()
const runOf = (name: string): Run => {
  const known = runs.get(name)
  if (known !== undefined) return known
  const made = run((PROFILES[name] ?? WITH_PICTURES[name]) as Profile)
  runs.set(name, made)
  return made
}

describe('the cut of the request over the steps of a task', () => {
  for (const [name, profile] of Object.entries(PROFILES)) {
    it(`keeps each request of a task of ${String(LONG_TASK_STEPS)} steps of ${name} calls within the bound and moves it no more than the bytes added allow`, () => {
      const { moves, largest, added, fixed } = runOf(name)
      expect(largest).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
      // A request is over the bound on its bytes or on its count of messages, and each has its own room between two moves.
      const earlier = profile.earlier ?? 0
      const byBytes = Math.floor(added.bytes / ((1 - LOW_WATER) * (MAX_CONTEXT_BYTES - fixed.bytes)))
      const byCount = Math.floor(added.messages / ((1 - LOW_WATER) * (MAX_INPUT_MESSAGES - earlier - fixed.messages)))
      expect(moves.length).toBeLessThanOrEqual(Math.min(LONG_TASK_STEPS, 1 + byBytes + byCount))
    }, 30_000)
  }

  it('moves in a block, a handful of times in a task, once the transcript passes the bound: one step in eight or more, where the steps are of the usual size', () => {
    expect(runOf('typical').moves.length).toBeLessThanOrEqual(LONG_TASK_STEPS / 8)
    expect(runOf('heavy').moves.length).toBeLessThanOrEqual(LONG_TASK_STEPS / 5)
    expect(runOf('many calls').moves.length).toBeLessThanOrEqual(3)
  })

  it('has to move at nearly every step when one step is more than the room between two moves', () => {
    expect(runOf('extreme').moves.length).toBeGreaterThan(LONG_TASK_STEPS / 2)
  })
})

describe('the cut of the request over the steps of a task that looks at its site', () => {
  for (const name of ['build and look', 'a look at every step']) {
    it(`keeps each request of a task of ${String(LONG_TASK_STEPS)} steps of ${name} within the bound on its words and the bound on the whole with its pictures`, () => {
      const { largest, words } = runOf(name)
      expect(words).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
      expect(largest).toBeLessThanOrEqual(MAX_REQUEST_BYTES)
    }, 30_000)
  }

  it('moves no more often than the same steps without the looks, one step in eight or fewer, because a picture is cleared only at a move and never because a new look was made', () => {
    expect(runOf('build and look').moves.length).toBeLessThanOrEqual(LONG_TASK_STEPS / 8)
    expect(runOf('build and look').moves.length).toBeLessThanOrEqual(runOf('typical').moves.length)
  })

  it('moves at most every other step when every step is a look at the largest picture there is, since each picture is a third of the room', () => {
    expect(runOf('a look at every step').moves.length).toBeLessThanOrEqual(LONG_TASK_STEPS / 2)
  })

  it('is the cut of a task that never looked, when the model reads no picture: nothing of a picture is counted', () => {
    const { largest, moves } = runOf('build and look, no pictures')
    expect(largest).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(moves.length).toBeLessThanOrEqual(LONG_TASK_STEPS / 8)
  })
})
