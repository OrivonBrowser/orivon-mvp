import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { CLEARED_PICTURE, CLEARED_RESULT, LOW_WATER, MAX_CONTEXT_BYTES, MAX_REQUEST_BYTES, boundContext } from '../context.js'
import { MAX_INPUT_MESSAGES, requestBytes, requestFromTranscript } from '../request.js'
import { MAX_CALLS_PER_STEP } from '../budget.js'
import { LONG_TASK_STEPS } from './records.js'
import { MAX_RESULT_BYTES, MAX_WRAPPED_BYTES } from '../untrusted.js'
import { answered, asking, checkOf, earlierAnswer, justOver, looked, problemWith, resultText, stepOf, system, user, worstCase } from './transcripts.js'

const total = (messages: readonly Message[]): number => messages.reduce((sum, message) => sum + requestBytes(message), 0)
const isCleared = (message: Message | undefined): boolean => resultText(message) === CLEARED_RESULT
const withPictures = (messages: readonly Message[]): number => messages.reduce((sum, message) => sum + requestBytes(message, true), 0)
const picturesOf = (message: Message | undefined): number => message?.role === 'toolResult' ? message.content.filter((part) => part.type === 'image').length : 0
/** A picture of this many bytes (a screenshot of a page is 20 to 250 KiB) is a third more as the base64 text that is counted. */
const KIB = 1024

describe('the transcript of a task, made to fit one request', () => {
  it('names a bound that is under half of the one MiB a call may carry, and that the newest step at its largest fits with room for the instructions and the tools', () => {
    expect(MAX_CONTEXT_BYTES).toBeLessThan(512 * 1024)
    const neverCleared = MAX_CALLS_PER_STEP * MAX_WRAPPED_BYTES + MAX_MESSAGE_CHARS * 4
    expect(MAX_CONTEXT_BYTES - neverCleared).toBeGreaterThan(64 * 1024)
  })

  it('leaves a transcript that fits exactly as it is', () => {
    const messages = [system(), user('hi'), asking(['a']), answered('a', 'text'), earlierAnswer('done')]
    expect(boundContext(messages, 0)).toEqual(messages)
  })

  it('clears the oldest results first, down to the low-water mark of the room and not just under the bound, and leaves them cleared as the transcript grows', () => {
    const steps = (count: number): Message[] => [system(), user('start'), ...Array.from({ length: count }, (_, step) => stepOf(step, 1, MAX_RESULT_BYTES)).flat()]
    let count = 1
    while (total(steps(count)) <= MAX_CONTEXT_BYTES) count += 1
    const messages = steps(count)
    const bound = boundContext(messages, 0)
    const never = total([system(), user('start')]) + total(messages.slice(-2))
    expect(total(bound)).toBeLessThanOrEqual(never + LOW_WATER * (MAX_CONTEXT_BYTES - never))
    expect(bound).toHaveLength(messages.length)
    const results = bound.filter((message) => message.role === 'toolResult')
    const cleared = results.filter(isCleared).length
    expect(cleared).toBeGreaterThan(Math.ceil((total(messages) - MAX_CONTEXT_BYTES) / MAX_RESULT_BYTES))
    expect(cleared).toBeLessThan(results.length - 1)
    expect(results.slice(0, cleared).every(isCleared)).toBe(true)
    expect(results.slice(cleared).some(isCleared)).toBe(false)
    expect(problemWith(bound)).toBeNull()
    const grown = boundContext([...messages, ...stepOf(count, 1, MAX_RESULT_BYTES)], 0)
    expect(total(grown)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(grown.slice(0, bound.length)).toEqual(bound)
  })

  it('never clears the results of the newest step, however many it asked for', () => {
    const newest = stepOf(99, MAX_CALLS_PER_STEP, MAX_WRAPPED_BYTES - 2000)
    const messages = [system(), user('start'), ...Array.from({ length: 6 }, (_, step) => stepOf(step, MAX_CALLS_PER_STEP, MAX_WRAPPED_BYTES - 2000)).flat(), ...newest]
    const bound = boundContext(messages, 0)
    expect(bound.slice(-newest.length)).toEqual(newest)
    expect(total(bound)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(problemWith(bound)).toBeNull()
  })

  it('clears the long arguments of the oldest calls when the results are short, keeps the path beside them, and leaves a short result as it is', () => {
    const file = 'f'.repeat(30_000)
    const writes = Array.from({ length: 20 }, (_, step) => [asking([`w${String(step)}`], 'write_file', { path: `site/${String(step)}.html`, content: file }), answered(`w${String(step)}`, 'Created.', 'write_file')]).flat()
    const newest = stepOf(50, 1, 100)
    const messages = [system(), user('build it'), ...writes, ...newest]
    expect(total(messages)).toBeGreaterThan(MAX_CONTEXT_BYTES)
    const bound = boundContext(messages, 0)
    expect(total(bound)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    const calls = bound.flatMap((message) => message.role === 'assistant' ? message.content.flatMap((block) => block.type === 'toolCall' ? [block] : []) : [])
    expect(calls[0]?.arguments).toEqual({ path: 'site/0.html', content: '[30000 bytes cleared to keep the request small]' })
    const cleared = calls.filter((call) => typeof call.arguments.content === 'string' && call.arguments.content.startsWith('[')).length
    expect(cleared).toBeGreaterThan(5)
    expect(cleared).toBeLessThan(20)
    expect(calls.slice(cleared, 20).every((call) => call.arguments.content === file)).toBe(true)
    expect(bound.slice(-newest.length)).toEqual(newest)
    expect(bound.filter((message) => message.role === 'toolResult').some((message) => resultText(message) === CLEARED_RESULT)).toBe(false)
    expect(problemWith(bound)).toBeNull()
  })

  it('leaves out the oldest messages of the conversation before it leaves out a step, keeps the person\'s words and starts the rest with the person', () => {
    const earlier = Array.from({ length: 40 }, (_, index) => index % 2 === 0 ? user(`question ${String(index)} ${'q'.repeat(9000)}`) : earlierAnswer(`answer ${String(index)} ${'a'.repeat(9000)}`))
    const person = user('please do it')
    const messages = [system(), ...earlier, person, ...stepOf(0, MAX_CALLS_PER_STEP, MAX_WRAPPED_BYTES - 2000), ...stepOf(1, MAX_CALLS_PER_STEP, MAX_WRAPPED_BYTES - 2000)]
    const bound = boundContext(messages, earlier.length)
    expect(total(bound)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(bound).toContain(person)
    const kept = bound.slice(1, bound.indexOf(person))
    expect(kept.length).toBeLessThan(earlier.length)
    expect(kept.at(0)?.role).toBe('user')
    expect(kept).toEqual(earlier.slice(earlier.length - kept.length))
    expect(problemWith(bound)).toBeNull()
  })

  it('leaves out whole earlier steps, each call with its result, when clearing is not enough, and keeps what the person added in between', () => {
    const steer = user('and use blue')
    const steps = (from: number): Message[] => Array.from({ length: 60 }, (_, step) => stepOf(from + step, MAX_CALLS_PER_STEP, 20_000)).flat()
    const messages = [system(), user('start'), ...steps(0), steer, ...steps(100)]
    const bound = boundContext(messages, 0)
    expect(total(bound)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(bound).toContain(steer)
    expect(bound.filter((message) => message.role === 'assistant').length).toBeLessThan(120)
    expect(bound.some((message) => resultText(message) === CLEARED_RESULT)).toBe(true)
    expect(bound.slice(-(MAX_CALLS_PER_STEP + 1))).toEqual(messages.slice(-(MAX_CALLS_PER_STEP + 1)))
    expect(problemWith(bound)).toBeNull()
  })

  it('counts the messages as well: a transcript of more than a request may hold loses its oldest steps, never its first message', () => {
    const person = user('start')
    const messages = [system(), person, ...Array.from({ length: 200 }, (_, step) => stepOf(step, 7, 10)).flat()]
    expect(messages.length - 1).toBeGreaterThan(MAX_INPUT_MESSAGES)
    const bound = boundContext(messages, 0)
    expect(bound.length - 1).toBeLessThanOrEqual(MAX_INPUT_MESSAGES)
    expect(bound[1]).toBe(person)
    expect(bound.slice(-8)).toEqual(messages.slice(-8))
    expect(problemWith(bound)).toBeNull()
  })

  it('leaves out only the results of the step it leaves out, when every step names its call the same', () => {
    const steps = Array.from({ length: MAX_INPUT_MESSAGES }, () => [asking(['same']), answered('same', 'text')]).flat()
    const bound = boundContext([system(), user('start'), ...steps], 0)
    expect(bound.length).toBeLessThan(steps.length)
    expect(problemWith(bound)).toBeNull()
  })

  it('brings the largest transcript a task can hold under the bound, and under the one MiB a call may carry, with the newest step and the person\'s words whole', () => {
    const { messages, history, person } = worstCase()
    expect(total(messages)).toBeGreaterThan(LONG_TASK_STEPS * MAX_CALLS_PER_STEP * MAX_RESULT_BYTES)
    expect(messages.length - 1).toBeGreaterThan(MAX_INPUT_MESSAGES)
    const bound = boundContext(messages, history)
    expect(total(bound)).toBeLessThanOrEqual(MAX_CONTEXT_BYTES)
    expect(bound.length - 1).toBeLessThanOrEqual(MAX_INPUT_MESSAGES)
    expect(problemWith(bound)).toBeNull()
    expect(bound[0]).toBe(messages[0])
    expect(bound).toContain(person)
    const newest = MAX_CALLS_PER_STEP + 1
    expect(bound.slice(-newest)).toEqual(messages.slice(-newest))
    const request = requestFromTranscript(bound, 'conversation', 32_000)
    expect(JSON.stringify(request).length).toBeLessThan(1024 * 1024)
  })

  it('is cut the same with the reasoning of every step in the transcript as without it, and makes the same request', () => {
    const { messages, history } = worstCase()
    const thought = messages.map((message): Message => message.role === 'assistant' ? { ...message, content: [{ type: 'thinking', thinking: 'r'.repeat(2000) }, ...message.content] } : message)
    const request = (all: readonly Message[]): ReturnType<typeof requestFromTranscript> => requestFromTranscript(boundContext(all, history), 'conversation', 32_000)
    expect(request(thought)).toEqual(request(messages))
    expect(boundContext(thought, history)).toHaveLength(boundContext(messages, history).length)
    expect(total(thought)).toBe(total(messages))
  })

  it('does not change the transcript it is given', () => {
    const messages = justOver()
    const before = JSON.stringify(messages)
    boundContext(messages, 0)
    expect(JSON.stringify(messages)).toBe(before)
  })

  it('gives the same answer when asked again, so a step repeats what the one before it sent', () => {
    const messages = justOver()
    expect(boundContext(messages, 0)).toEqual(boundContext(messages, 0))
  })
})

describe('the pictures in the transcript of a task', () => {
  const checks = (count: number, bytes: number, from = 0): Message[] => Array.from({ length: count }, (_, step) => checkOf(from + step, bytes)).flat()

  it('names a bound on the whole request that is under the one MiB a call may carry and over the bound on the words, so one picture at its largest fits beside them', () => {
    expect(MAX_REQUEST_BYTES).toBeLessThan(1024 * KIB)
    expect(MAX_REQUEST_BYTES).toBeGreaterThan(MAX_CONTEXT_BYTES + Math.ceil(256 * KIB / 3) * 4)
  })

  it('leaves a transcript whose pictures fit exactly as it is, and clears none while the request fits', () => {
    const messages = [system(), user('start'), ...checks(3, 100 * KIB)]
    expect(withPictures(messages)).toBeLessThan(MAX_REQUEST_BYTES)
    expect(boundContext(messages, 0, true)).toEqual(messages)
  })

  it('counts a picture nothing when the model does not read pictures, so it neither moves the cut nor is cleared', () => {
    const messages = [system(), user('start'), ...checks(12, 200 * KIB)]
    expect(withPictures(messages)).toBeGreaterThan(MAX_REQUEST_BYTES)
    expect(boundContext(messages, 0, false)).toEqual(messages)
  })

  it('clears the pictures of every earlier step when the request outgrows the whole bound, keeps their words, and never touches the newest step', () => {
    const messages = [system(), user('start'), ...checks(4, 200 * KIB)]
    expect(withPictures(messages)).toBeGreaterThan(MAX_REQUEST_BYTES)
    const bound = boundContext(messages, 0, true)
    const results = bound.filter((message) => message.role === 'toolResult')
    expect(results).toHaveLength(4)
    expect(results.slice(0, 3).map(picturesOf)).toEqual([0, 0, 0])
    expect(results.slice(0, 3).every((message) => resultText(message).includes(CLEARED_PICTURE) && resultText(message).includes('Looked at site/dist running'))).toBe(true)
    expect(bound.slice(-2)).toEqual(messages.slice(-2))
    expect(picturesOf(bound.at(-1))).toBe(1)
    expect(withPictures(bound)).toBeLessThanOrEqual(MAX_REQUEST_BYTES)
    expect(problemWith(bound)).toBeNull()
  })

  it('goes on to clear the results and leave out the steps only when the words are over their bound, and clears the pictures first', () => {
    const words = Array.from({ length: 14 }, (_, step) => stepOf(step, 1, MAX_RESULT_BYTES)).flat()
    const messages = [system(), user('start'), ...checks(2, 60 * KIB), ...words, ...checks(2, 60 * KIB, 50)]
    const bound = boundContext(messages, 0, true)
    expect(bound.filter((message) => message.role === 'toolResult').some((message) => message.toolName === 'read_file' && isCleared(message))).toBe(true)
    // The two looks before the cut lost their pictures at it; the two after it, which the cut does not reach, keep theirs until the next one.
    expect(bound.filter((message) => message.role === 'toolResult' && message.toolName === 'look').map(picturesOf)).toEqual([0, 0, 1, 1])
    expect(problemWith(bound)).toBeNull()
  })

  it('keeps the picture of the newest step even when it alone is over the bound', () => {
    const messages = [system(), user('start'), ...stepOf(0, 1, 100), ...checkOf(1, 256 * KIB), asking(['x'], 'read_file'), looked('x', 'text', 256 * KIB, 'read_file'), asking(['y'], 'read_file'), looked('y', 'text', 256 * KIB, 'read_file')]
    const bound = boundContext(messages, 0, true)
    expect(picturesOf(bound.at(-1))).toBe(1)
    expect(bound.slice(-2)).toEqual(messages.slice(-2))
    expect(problemWith(bound)).toBeNull()
  })

  it('keeps the cut where it is as steps are added, the pictures cleared once and the rest as it was, until the next cut', () => {
    const messages = [system(), user('start'), ...checks(4, 200 * KIB)]
    const bound = boundContext(messages, 0, true)
    const grown = boundContext([...messages, ...stepOf(40, 1, 3000), ...stepOf(41, 1, 3000)], 0, true)
    expect(grown.slice(0, bound.length)).toEqual(bound)
    // The look of the newest step at the cut keeps its picture, which only the next cut clears.
    expect(grown.filter((message) => message.role === 'toolResult' && message.toolName === 'look').map(picturesOf)).toEqual([0, 0, 0, 1])
  })

  it('does not change the transcript it is given, the pictures of earlier results included', () => {
    const messages = [system(), user('start'), ...checks(4, 200 * KIB)]
    const before = JSON.stringify(messages)
    boundContext(messages, 0, true)
    expect(JSON.stringify(messages)).toBe(before)
  })

  it('makes a request under the one MiB a call may carry when the pictures are at their largest in every step of a task', () => {
    const messages = [system(), user('start'), ...Array.from({ length: LONG_TASK_STEPS }, (_, step) => checkOf(step, 256 * KIB)).flat()]
    const bound = boundContext(messages, 0, true)
    expect(withPictures(bound)).toBeLessThanOrEqual(MAX_REQUEST_BYTES)
    const request = requestFromTranscript(bound, 'conversation', 32_000, true)
    expect(request.input.reduce((sum, input) => sum + input.parts.reduce((each, part) => each + (part.type === 'image' ? part.data.byteLength : 0), 0), 0)).toBeLessThan(1024 * KIB)
  }, 30_000)
})

describe('the size of a message in a request', () => {
  it('counts a result as it is wrapped, cut to the bound, and a call by its name, its id and its arguments', () => {
    const big = requestBytes(answered('a', 'x'.repeat(10 * MAX_WRAPPED_BYTES)))
    expect(big).toBeLessThanOrEqual(MAX_WRAPPED_BYTES + 200)
    expect(big).toBeGreaterThan(MAX_WRAPPED_BYTES - 2000)
    expect(requestBytes(asking(['a'], 'read_file', { path: 'abc' }))).toBeGreaterThan('read_file'.length + 'abc'.length)
  })

  it('counts the instructions and the tools of a system message, and nothing for a message that makes no input', () => {
    expect(requestBytes(system(5000))).toBeGreaterThan(5000)
    expect(requestBytes(earlierAnswer(''))).toBe(0)
  })
})
