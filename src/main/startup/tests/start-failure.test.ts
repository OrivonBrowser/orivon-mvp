import { describe, expect, it } from 'vitest'
import { REPORT_OFFERED_LINE, startFailureText } from '../start-failure.js'

const MESSAGE = 'Orivon cannot start safely -- a critical subsystem failed:\nbroker (afterReady): Error: no disk'
const NORMAL = { isPrivate: false, kiosk: false, diagnosticsRunning: true }

describe('the dialog of a start that failed', () => {
  it('says the next start offers a report when it will: a normal run with diagnostics running', () => {
    expect(startFailureText(MESSAGE, NORMAL)).toBe(`${MESSAGE}\n\n${REPORT_OFFERED_LINE}`)
  })

  it('says nothing of a report when the next start will not offer one', () => {
    for (const context of [{ ...NORMAL, isPrivate: true }, { ...NORMAL, kiosk: true }, { ...NORMAL, diagnosticsRunning: false }]) {
      expect(startFailureText(MESSAGE, context), JSON.stringify(context)).toBe(MESSAGE)
    }
  })

  it('promises only what the bar does: an offer when Orivon starts again, not a report sent', () => {
    expect(REPORT_OFFERED_LINE).toMatch(/starts again.*offers to send a report/)
  })
})
