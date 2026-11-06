import { describe, expect, it } from 'vitest'
import { neutralOutcome } from '../mark-display.js'
import type { PressedMark } from '../mark-documents.js'
import type { MarkSender } from '../mark-ipc.js'
import { pressHandler } from '../mark-press.js'

const SENDER = { origin: 'https://shop.example' } as unknown as MarkSender
const PRESSED: PressedMark = { subject: 'ipfs://a', origin: 'https://shop.example', granted: true, outcome: neutralOutcome('not-judged') }

function rig (over: { front?: boolean, input?: boolean, pressed?: PressedMark | undefined } = {}) {
  const calls = { opened: 0, spent: 0, logged: [] as string[] }
  const press = pressHandler({
    inFront: () => over.front ?? true,
    personInput: () => over.input ?? true,
    spendInput: () => { calls.spent += 1 },
    pressed: () => 'pressed' in over ? over.pressed : PRESSED,
    open: () => { calls.opened += 1 },
    log: (line) => { calls.logged.push(line) }
  })
  return { press, calls }
}

describe('pressHandler', () => {
  it('opens the card and spends the input record on a press the person made in the tab in front', () => {
    const { press, calls } = rig()
    press(SENDER, 'd1', 0)
    expect(calls).toMatchObject({ opened: 1, spent: 1 })
  })

  it('opens no card and spends no input when the browser holds no input of the person behind the press', () => {
    const { press, calls } = rig({ input: false })
    press(SENDER, 'd1', 0)
    expect(calls.opened).toBe(0)
    expect(calls.spent).toBe(0)
    expect(calls.logged).toHaveLength(1)
  })

  it('opens nothing for a tab behind another, or for an element the document does not have', () => {
    for (const over of [{ front: false }, { pressed: undefined }]) {
      const { press, calls } = rig(over)
      press(SENDER, 'd1', 0)
      expect(calls).toMatchObject({ opened: 0, spent: 0 })
    }
  })
})
