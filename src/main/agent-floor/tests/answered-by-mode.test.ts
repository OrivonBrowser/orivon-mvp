// The one place that says whether Auto answers a question about an agent's call: only for a caller the registry says is an AI agent, only in Auto, never before
// the gate is seated, and each answer is counted by the question's fixed word and by nothing else.
import { afterEach, describe, expect, it } from 'vitest'
import { answeredByMode } from '../answered-by-mode.js'
import { createAgentCounts } from '../counts.js'
import type { AgentGate } from '../gate.js'
import { AGENT_MODES, AUTO_ANSWERS } from '../modes.js'
import { createAgentModeStore } from '../mode-store.js'
import { seatAgentFloors, seatAgentModes, setMode } from '../seat.js'
import { AGENT } from './mode-fake.test-helpers.js'

const SITE = 'site:https://app.example'
const OTHER_AGENT = 'integration:https://other.example#helper'

function seat () {
  const counts = createAgentCounts()
  const agents = [AGENT, OTHER_AGENT]
  seatAgentFloors({ gate: { isAgent: (principal: string) => agents.includes(principal) } as unknown as AgentGate, counts })
  seatAgentModes(createAgentModeStore({ path: '/nonexistent/agent-modes.json', privateSession: true, isAgent: (principal) => agents.includes(principal) }))
  return counts
}

afterEach(() => {
  seatAgentModes(undefined)
  seatAgentFloors(undefined)
})

describe('answeredByMode', () => {
  it('answers nothing before the gate is seated, and counts nothing', () => {
    expect(answeredByMode(AGENT, 'website-read')).toBe(false)
  })

  it('answers every question for an agent in Auto and counts each by its word', () => {
    const counts = seat()
    setMode(AGENT, 'auto')
    for (const question of AUTO_ANSWERS) expect(answeredByMode(AGENT, question)).toBe(true)
    expect(answeredByMode(AGENT, 'website-read')).toBe(true)
    expect(counts.reading().autoAnswers).toEqual({ 'website-read': 2, 'ipfs-publish': 1, 'swarm-feed': 1, 'scan-to-agent': 1, 'confirmed-call': 1 })
  })

  it.each(AGENT_MODES.filter((mode) => mode !== 'auto'))('answers nothing for an agent in %s, and counts nothing', (mode) => {
    const counts = seat()
    setMode(AGENT, mode)
    for (const question of AUTO_ANSWERS) expect(answeredByMode(AGENT, question)).toBe(false)
    expect(counts.reading().autoAnswers).toEqual({})
  })

  it('answers nothing for an agent that was never given a mode', () => {
    const counts = seat()
    expect(answeredByMode(AGENT, 'ipfs-publish')).toBe(false)
    expect(counts.reading().autoAnswers).toEqual({})
  })

  it('answers nothing for a caller that is no agent, and for a site', () => {
    const counts = seat()
    setMode(AGENT, 'auto')
    expect(answeredByMode(SITE, 'website-read')).toBe(false)
    expect(answeredByMode('integration:https://plain.example#helper', 'ipfs-publish')).toBe(false)
    expect(counts.reading().autoAnswers).toEqual({})
  })

  it('takes the mode of the caller itself, so one agent in Auto does not answer for another', () => {
    const counts = seat()
    setMode(AGENT, 'auto')
    setMode(OTHER_AGENT, 'manual')
    expect(answeredByMode(OTHER_AGENT, 'scan-to-agent')).toBe(false)
    expect(answeredByMode(AGENT, 'scan-to-agent')).toBe(true)
    expect(counts.reading().autoAnswers).toEqual({ 'scan-to-agent': 1 })
  })

  it('follows a change of mode at the next question', () => {
    seat()
    setMode(AGENT, 'auto')
    expect(answeredByMode(AGENT, 'swarm-feed')).toBe(true)
    setMode(AGENT, 'manual')
    expect(answeredByMode(AGENT, 'swarm-feed')).toBe(false)
  })

  it('states the counts by the five words alone, with no caller and no address', () => {
    const counts = seat()
    setMode(AGENT, 'auto')
    answeredByMode(AGENT, 'website-read')
    expect(JSON.stringify(counts.reading().autoAnswers)).toBe('{"website-read":1}')
    expect(AUTO_ANSWERS).toEqual(['website-read', 'ipfs-publish', 'swarm-feed', 'scan-to-agent', 'confirmed-call'])
    expect(AUTO_ANSWERS).not.toContain('swarm-publish')
  })
})
