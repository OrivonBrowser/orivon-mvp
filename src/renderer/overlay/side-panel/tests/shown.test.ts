// What the panel's page makes of the frame and the mode control main sends: a field of the wrong type drops the control, never the frame, and a mode that is not in
// the list cannot be the current one.
import { describe, expect, it } from 'vitest'
import { asGuest, asGuests, asModes } from '../shown.js'

const options = [
  { id: 'manual', label: 'Manual', line: 'Asks before each change.' },
  { id: 'edits', label: 'Edit automatically', line: 'Changes that stay here go ahead.' },
  { id: 'plan', label: 'Plan', line: 'Reads and plans only.' },
  { id: 'auto', label: 'Auto', line: 'Asks nothing of its own.', loose: true }
]

describe('asModes', () => {
  it('reads the four choices, the current one and the loosest mark', () => {
    const modes = asModes({ current: 'edits', options })
    expect(modes?.current).toBe('edits')
    expect(modes?.options.map((option) => option.id)).toEqual(['manual', 'edits', 'plan', 'auto'])
    expect(modes?.options.filter((option) => option.loose === true).map((option) => option.id)).toEqual(['auto'])
    expect(modes?.options[0]).toEqual({ id: 'manual', label: 'Manual', line: 'Asks before each change.' })
  })

  it('is none when the current mode is not among the choices, so the button never names a mode it cannot offer', () => {
    expect(asModes({ current: 'bypass', options })).toBeNull()
    expect(asModes({ current: 'manual', options: [] })).toBeNull()
  })

  it('is none for anything that is not that shape', () => {
    for (const bad of [undefined, null, 'manual', 4, [], {}, { current: 'manual' }, { options }, { current: 4, options }, { current: 'manual', options: 'all' }]) expect(asModes(bad)).toBeNull()
  })

  it('drops a choice with a missing or non-text word and keeps the rest', () => {
    const modes = asModes({ current: 'manual', options: [options[0], { id: 'plan', label: 'Plan' }, { id: 4, label: 'x', line: 'y' }, 'auto', null, { ...options[3], loose: 'yes' }] })
    expect(modes?.options.map((option) => option.id)).toEqual(['manual', 'auto'])
    expect(modes?.options[1]?.loose).toBeUndefined()
  })
})

describe('asGuest and its frame', () => {
  const frame = { name: 'Helper', site: 'agent.example', modes: { current: 'manual', options } }

  it('carries the mode control with the frame', () => {
    const guest = asGuest({ id: 'ai:agent', title: 'AI agent', frame })
    expect(guest?.frame?.name).toBe('Helper')
    expect(guest?.frame?.modes?.current).toBe('manual')
    expect(guest?.frame?.modes?.options).toHaveLength(4)
  })

  it('keeps the frame without the control when the control is malformed', () => {
    const guest = asGuest({ id: 'ai:agent', title: 'AI agent', frame: { ...frame, modes: { current: 'bypass', options } } })
    expect(guest?.frame).toEqual({ name: 'Helper', site: 'agent.example' })
  })

  it('keeps a frame that never had a control as it was', () => {
    expect(asGuest({ id: 'ai:agent', title: 'AI agent', frame: { name: 'Helper', site: 'agent.example' } })).toEqual({ id: 'ai:agent', title: 'AI agent', frame: { name: 'Helper', site: 'agent.example' }, full: false })
  })

  it('has no control for a guest with no frame, whatever else it holds', () => {
    expect(asGuest({ id: 'ai:agent', title: 'AI agent', modes: { current: 'manual', options } })).toEqual({ id: 'ai:agent', title: 'AI agent' })
  })

  it('reads the control in each guest of a list', () => {
    expect(asGuests([{ id: 'ai:agent', title: 'AI agent', frame }, { id: 'ext:a', title: 'A' }]).map((guest) => guest.frame?.modes?.current)).toEqual(['manual', undefined])
  })
})
