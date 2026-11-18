// The seam the shell's pickers and the host channel reach the modes through: Manual and a refusal until a store is seated, then the store's own answers,
// and a notice of every change that reaches whoever listens, whichever store was seated when they asked to hear.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createAgentCounts } from '../counts.js'
import type { AgentGate } from '../gate.js'
import { createAgentModeStore } from '../mode-store.js'
import type { ModeChange } from '../mode-store.js'
import { acceptAuto, agentModes, autoAccepted, modeOf, onModeChange, seatAgentFloors, seatAgentModes, setMode } from '../seat.js'

const AGENT = integrationPrincipal('https://agent.example', 'helper') ?? ''
const folders: string[] = []
const store = () => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-modes-seat-'))
  folders.push(folder)
  return createAgentModeStore({ path: join(folder, 'agent-modes.json'), isAgent: (principal) => principal === AGENT })
}

afterEach(() => {
  seatAgentModes(undefined)
  seatAgentFloors(undefined)
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

describe('before a store is seated', () => {
  it('puts every agent in Manual and changes nothing', () => {
    expect(agentModes()).toBeUndefined()
    expect(modeOf(AGENT)).toBe('manual')
    expect(setMode(AGENT, 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(acceptAuto(AGENT)).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(autoAccepted(AGENT)).toBe(false)
    expect(modeOf(AGENT)).toBe('manual')
  })
})

describe('once a store is seated', () => {
  it('answers from it and sets through it, refusing what it refuses', () => {
    seatAgentModes(store())
    expect(setMode(AGENT, 'plan')).toEqual({ ok: true, mode: 'plan' })
    expect(modeOf(AGENT)).toBe('plan')
    expect(setMode(AGENT, 'bypass')).toEqual({ ok: false, reason: 'unknown-mode' })
    expect(setMode('https://site.example', 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(acceptAuto(AGENT)).toEqual({ ok: true, mode: 'plan' })
    expect(autoAccepted(AGENT)).toBe(true)
  })

  it('goes back to Manual when the store is taken away', () => {
    seatAgentModes(store())
    setMode(AGENT, 'auto')
    seatAgentModes(undefined)
    expect(modeOf(AGENT)).toBe('manual')
  })
})

describe('the notice of a change', () => {
  it('reaches a listener that asked before the store was seated, and one that asked after, once each per change', () => {
    const before: ModeChange[] = []
    const stop = onModeChange((change) => before.push(change))
    seatAgentModes(store())
    const after: ModeChange[] = []
    onModeChange((change) => after.push(change))
    setMode(AGENT, 'edits')
    setMode(AGENT, 'edits')
    setMode(AGENT, 'auto')
    expect(before).toEqual([{ principal: AGENT, mode: 'edits' }, { principal: AGENT, mode: 'auto' }])
    expect(after).toEqual(before)
    stop()
    setMode(AGENT, 'manual')
    expect(before).toHaveLength(2)
    expect(after).toHaveLength(3)
  })

  it('does not hear the store that was taken out, and hears the one seated in its place', () => {
    const first = store()
    seatAgentModes(first)
    const heard: ModeChange[] = []
    onModeChange((change) => heard.push(change))
    seatAgentModes(store())
    first.setMode(AGENT, 'plan')
    expect(heard).toEqual([])
    setMode(AGENT, 'auto')
    expect(heard).toEqual([{ principal: AGENT, mode: 'auto' }])
  })

  it('does not stop for a listener that throws', () => {
    seatAgentModes(store())
    const heard: ModeChange[] = []
    onModeChange(() => { throw new Error('broken') })
    onModeChange((change) => heard.push(change))
    expect(setMode(AGENT, 'plan').ok).toBe(true)
    expect(heard).toHaveLength(1)
  })
})

describe('the count of a change by where it came from', () => {
  it('counts each change made from an origin once, and nothing for a call that names none, changes nothing or is refused', () => {
    const counts = createAgentCounts()
    seatAgentFloors({ gate: {} as AgentGate, counts })
    seatAgentModes(store())
    expect(counts.reading().modeChanges).toEqual({})
    setMode(AGENT, 'plan', 'frame')
    setMode(AGENT, 'plan', 'frame')
    setMode(AGENT, 'edits', 'plan-card')
    setMode(AGENT, 'manual', 'frame')
    setMode(AGENT, 'auto')
    setMode(AGENT, 'bypass', 'frame')
    setMode('https://site.example', 'auto', 'plan-card')
    expect(counts.reading().modeChanges).toEqual({ frame: 2, 'plan-card': 1 })
    expect(modeOf(AGENT)).toBe('auto')
  })

  it('counts nothing, and changes nothing, while no counts are seated', () => {
    seatAgentModes(store())
    expect(setMode(AGENT, 'plan', 'frame')).toEqual({ ok: true, mode: 'plan' })
    expect(modeOf(AGENT)).toBe('plan')
  })
})
