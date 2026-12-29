import { describe, expect, it } from 'vitest'
import { createConfirmGate, MIN_SECOND_PRESS_MS } from '../confirm-gate.js'
import { DOUBLE_PRESS_MS, GUARD_MS } from '../../question/question-spec.js'

function setup (doublePress: boolean) {
  const clock = { at: 10_000 }
  const gate = createConfirmGate({ now: () => clock.at, doublePress })
  const advance = (ms: number): void => { clock.at += ms }
  gate.show()
  gate.drawn()
  return { gate, advance, clock }
}

describe('a single-press confirmation', () => {
  it('ignores Confirm until the sheet has been drawn for the guard, and answers after it', () => {
    const { gate, advance } = setup(false)
    expect(gate.confirm()).toBe('ignored')
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('answer')
  })

  it('never answers a run of clicks that began before the sheet could answer, however long it goes on, and answers the next one after a pause', () => {
    const { gate, advance } = setup(false)
    for (let i = 0; i < 20; i++) {
      advance(GUARD_MS - 1)
      expect(gate.confirm()).toBe('ignored')
    }
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('answer')
  })

  it('counts the guard from the drawing, never from the show', () => {
    const clock = { at: 0 }
    const gate = createConfirmGate({ now: () => clock.at, doublePress: false })
    gate.show()
    clock.at += 5_000
    expect(gate.confirm()).toBe('ignored')
    gate.drawn()
    clock.at += GUARD_MS
    expect(gate.confirm()).toBe('answer')
  })

  it('waits for a quiet keyboard: a key other than Enter or Space restarts the wait', () => {
    const { gate, advance } = setup(false)
    advance(GUARD_MS)
    expect(gate.key({ key: 'Tab', isAutoRepeat: false })).toBe(false)
    advance(GUARD_MS - 1)
    expect(gate.confirm()).toBe('ignored')
    advance(1)
    expect(gate.confirm()).toBe('answer')
  })

  it('does not count the activating key of a press against the wait', () => {
    const { gate, advance } = setup(false)
    advance(GUARD_MS)
    expect(gate.key({ key: 'Enter', isAutoRepeat: false })).toBe(false)
    expect(gate.confirm()).toBe('answer')
  })

  it('drops a held Enter or Space, whose repeats are not presses, and restarts the wait', () => {
    const { gate, advance } = setup(false)
    advance(GUARD_MS)
    expect(gate.key({ key: 'Enter', isAutoRepeat: true })).toBe(true)
    expect(gate.key({ key: ' ', isAutoRepeat: true })).toBe(true)
    expect(gate.confirm()).toBe('ignored')
  })

  it('starts the guard over when the sheet moves, when it is shown again and when the window comes back', () => {
    const { gate, advance } = setup(false)
    advance(GUARD_MS)
    gate.rearm()
    expect(gate.confirm()).toBe('ignored')
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('answer')
    gate.show()
    expect(gate.confirm()).toBe('ignored')
    gate.drawn()
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('answer')
  })

  it('answers Reject after the guard but does not wait for a quiet keyboard', () => {
    const { gate, advance } = setup(false)
    expect(gate.reject()).toBe('ignored')
    advance(GUARD_MS)
    gate.key({ key: 'Tab', isAutoRepeat: false })
    expect(gate.reject()).toBe('answer')
  })
})

describe('Cancel of the sheet that waits for the Account', () => {
  it('is ignored until the guard has run since the sheet began to wait, so the press that confirmed cannot also cancel, and answers after it, whatever the keyboard did', () => {
    const { gate, advance } = setup(true)
    advance(GUARD_MS)
    gate.rearm()
    expect(gate.cancel()).toBe('ignored')
    advance(GUARD_MS - 1)
    expect(gate.cancel()).toBe('ignored')
    advance(1)
    gate.key({ key: 'Tab', isAutoRepeat: false })
    expect(gate.cancel()).toBe('answer')
  })

  it('is ignored on a sheet that was never drawn', () => {
    const clock = { at: 0 }
    const gate = createConfirmGate({ now: () => clock.at, doublePress: false })
    gate.show()
    clock.at += 5_000
    expect(gate.cancel()).toBe('ignored')
  })
})

describe('a high or severe confirmation needs two presses', () => {
  const armed = () => {
    const made = setup(true)
    made.advance(GUARD_MS)
    return made
  }

  it('answers on a second press after the minimum gap and inside the window', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(MIN_SECOND_PRESS_MS)
    expect(gate.confirm()).toBe('answer')
  })

  it('leaves two clicks 60 ms apart (an ordinary double-click) unsigned', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(60)
    expect(gate.confirm()).toBe('first')
    advance(60)
    expect(gate.confirm()).toBe('first')
  })

  it('leaves a click storm unsigned however long it lasts', () => {
    const { gate, advance } = armed()
    const answers = new Set<string>()
    for (let press = 0; press < 40; press++) {
      answers.add(gate.confirm())
      advance(150)
    }
    expect(answers).toEqual(new Set(['first']))
  })

  it('leaves a click followed by Enter anywhere inside the guard unsigned', () => {
    for (let after = 1; after < GUARD_MS; after += 25) {
      const { gate, advance } = armed()
      expect(gate.confirm()).toBe('first')
      advance(after)
      expect(gate.key({ key: 'Enter', isAutoRepeat: false })).toBe(false)
      expect(gate.confirm()).toBe('first')
    }
  })

  it('never counts the repeats of a held Enter as presses', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(MIN_SECOND_PRESS_MS)
    expect(gate.key({ key: 'Enter', isAutoRepeat: true })).toBe(true)
    advance(100)
    expect(gate.confirm()).toBe('ignored')
  })

  it('starts over when the second press comes after the window', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(DOUBLE_PRESS_MS + 1)
    expect(gate.confirm()).toBe('first')
    advance(MIN_SECOND_PRESS_MS)
    expect(gate.confirm()).toBe('answer')
  })

  it('forgets the first press when the sheet moves, so the two presses cannot straddle a move', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(MIN_SECOND_PRESS_MS)
    gate.rearm()
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('first')
  })

  it('forgets the first press when another key is pressed in between', () => {
    const { gate, advance } = armed()
    expect(gate.confirm()).toBe('first')
    advance(MIN_SECOND_PRESS_MS)
    gate.key({ key: 'ArrowDown', isAutoRepeat: false })
    advance(GUARD_MS)
    expect(gate.confirm()).toBe('first')
  })

  it('keeps the minimum gap at least as long as the guard, so no press after a click can land inside the guard', () => {
    expect(MIN_SECOND_PRESS_MS).toBeGreaterThanOrEqual(GUARD_MS)
    expect(MIN_SECOND_PRESS_MS).toBeLessThan(DOUBLE_PRESS_MS)
  })

  it('does not need two presses for Reject', () => {
    const { gate } = armed()
    expect(gate.reject()).toBe('answer')
  })
})
