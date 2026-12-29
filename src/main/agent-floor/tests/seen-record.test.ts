import { describe, expect, it } from 'vitest'
import { MAX_SAID_KEYS, MAX_SEEN_KEYS, RUN_IDLE_MS, createSeenRecord } from '../seen-record.js'

const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'

function setup () {
  let now = 1_000
  const record = createSeenRecord(() => now)
  return { record, tick: (ms: number) => { now += ms } }
}

describe('the record of what an agent was shown', () => {
  it('holds what the browser showed one agent and what the person wrote, for that agent alone', () => {
    const { record } = setup()
    record.show(AGENT, ['a'])
    record.say(AGENT, 'c1', ['b'])
    expect(record.has(AGENT, 'a')).toBe(true)
    expect(record.has(AGENT, 'b')).toBe(true)
    expect(record.has(AGENT, 'c')).toBe(false)
    expect(record.has(OTHER, 'a')).toBe(false)
  })

  it('ends with the run: a Stop leaves nothing, and another agent keeps its own', () => {
    const { record } = setup()
    record.show(AGENT, ['a'])
    record.show(OTHER, ['a'])
    record.end(AGENT)
    expect(record.has(AGENT, 'a')).toBe(false)
    expect(record.has(OTHER, 'a')).toBe(true)
    record.endAll()
    expect(record.has(OTHER, 'a')).toBe(false)
  })

  it('starts the run again when the person turns to another conversation, and not when they stay in one', () => {
    const { record } = setup()
    record.say(AGENT, 'c1', ['said-1'])
    record.show(AGENT, ['shown'])
    record.say(AGENT, 'c1', ['said-2'])
    expect(['said-1', 'said-2', 'shown'].map((key) => record.has(AGENT, key))).toEqual([true, true, true])
    record.say(AGENT, 'c2', ['said-3'])
    expect(['said-1', 'said-2', 'shown', 'said-3'].map((key) => record.has(AGENT, key))).toEqual([false, false, false, true])
  })

  it('does not drop what was shown because the person spoke for the first time after it', () => {
    const { record } = setup()
    record.show(AGENT, ['shown'])
    record.say(AGENT, 'c1', ['said'])
    expect(record.has(AGENT, 'shown')).toBe(true)
  })

  it('is over after it has been idle for an hour, and a use keeps it going', () => {
    const { record, tick } = setup()
    record.show(AGENT, ['a'])
    tick(RUN_IDLE_MS - 1)
    expect(record.has(AGENT, 'a')).toBe(true)
    tick(RUN_IDLE_MS - 1)
    expect(record.has(AGENT, 'a')).toBe(true)
    tick(RUN_IDLE_MS + 1)
    expect(record.has(AGENT, 'a')).toBe(false)
  })

  it('keeps the newest keys when it is full, of what was shown and of what was said alike', () => {
    const { record } = setup()
    record.show(AGENT, Array.from({ length: MAX_SEEN_KEYS + 10 }, (_, index) => `s${String(index)}`))
    record.say(AGENT, 'c', Array.from({ length: MAX_SAID_KEYS + 10 }, (_, index) => `w${String(index)}`))
    expect(record.has(AGENT, 's0')).toBe(false)
    expect(record.has(AGENT, `s${String(MAX_SEEN_KEYS + 9)}`)).toBe(true)
    expect(record.has(AGENT, 'w0')).toBe(false)
    expect(record.has(AGENT, `w${String(MAX_SAID_KEYS + 9)}`)).toBe(true)
  })
})
