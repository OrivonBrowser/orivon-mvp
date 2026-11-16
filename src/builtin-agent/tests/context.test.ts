import { describe, expect, it } from 'vitest'
import type { Message } from '@earendil-works/pi-ai'
import { MAX_MESSAGE_CHARS } from '../bounds.js'
import { CLEARED_RESULT, LOW_WATER, MAX_CONTEXT_BYTES, boundContext } from '../context.js'
import { MAX_INPUT_MESSAGES, requestBytes, requestFromTranscript } from '../request.js'
import { MAX_CALLS_PER_STEP, MAX_TASK_STEPS } from '../budget.js'
import { MAX_RESULT_BYTES, MAX_WRAPPED_BYTES } from '../untrusted.js'
import { answered, asking, earlierAnswer, justOver, problemWith, resultText, stepOf, system, user, worstCase } from './transcripts.js'

const total = (messages: readonly Message[]): number => messages.reduce((sum, message) => sum + requestBytes(message), 0)
const isCleared = (message: Message | undefined): boolean => resultText(message) === CLEARED_RESULT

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

  it('brings the largest transcript a task can hold under the bound, and under the one MiB a call may carry, with the newest step and the person\'s words whole', () => {
    const { messages, history, person } = worstCase()
    expect(total(messages)).toBeGreaterThan(MAX_TASK_STEPS * MAX_CALLS_PER_STEP * MAX_RESULT_BYTES)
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
