import { describe, expect, it } from 'vitest'
import { shownGrantRisk, softenedLine, summaryAtLevel } from '../grant-level.js'
import type { CapabilityGrantSummary } from '../grant-prompt-connect.js'

// A softened (Level 4) site's high-risk grants carry no warnings, on every consent
// surface -- one rule, applied at row-building time, so every caller
// (dialogs, the site-info popup, the Web3sites rows in Settings) gets it identically
// rather than each re-deriving its own "is this L4" branch.

describe('summaryAtLevel', () => {
  it('returns the same object, unchanged, at every level short of 4', () => {
    const summary: CapabilityGrantSummary = { warning: true, message: '⚠ Unlimited network access', explanation: 'reach anywhere' }
    for (const level of [1, 2, 3, undefined] as const) {
      expect(summaryAtLevel(summary, level)).toBe(summary)
    }
  })

  it('at level 4, strips the warning: no warning flag, no explanation, no leading glyph', () => {
    const summary: CapabilityGrantSummary = { warning: true, message: '⚠ Unlimited network access', explanation: 'reach anywhere' }
    expect(summaryAtLevel(summary, 4)).toEqual({ warning: false, message: 'Unlimited network access' })
  })

  it('leaves a summary that keeps its warning exactly as it is, at level 4 too: no score makes a whole-computer grant safer', () => {
    const summary: CapabilityGrantSummary = { warning: true, message: '⚠ Run a program on your computer', explanation: 'no limits', keepsWarning: true }
    for (const level of [1, 2, 3, 4, undefined] as const) {
      expect(summaryAtLevel(summary, level)).toBe(summary)
    }
  })

  it('strips the glyph from every line of a multi-line message (web.context, one origin per line)', () => {
    const summary: CapabilityGrantSummary = {
      warning: true,
      message: '⚠ Run code as a.example, in a private, empty session.\n⚠ Run code as b.example, in a private, empty session.',
      explanation: 'It cannot see your account or anything you keep there.'
    }
    expect(summaryAtLevel(summary, 4)).toEqual({
      warning: false,
      message: 'Run code as a.example, in a private, empty session.\nRun code as b.example, in a private, empty session.'
    })
  })

  it('a row with no warning at all is unchanged at level 4 too', () => {
    const summary: CapabilityGrantSummary = { warning: false, message: 'Store files in a private folder for this site on this device' }
    expect(summaryAtLevel(summary, 4)).toEqual(summary)
  })

  it('never leaves an explanation behind once the warning it explained is gone', () => {
    const summary: CapabilityGrantSummary = { warning: true, message: '⚠ Accepts connections and data from other computers on port 443', explanation: 'This opens a door into your device.' }
    const result = summaryAtLevel(summary, 4)
    expect(result.explanation).toBeUndefined()
  })

  it('keeps a stated reach beyond the wildcard in the message, since the warning text is gone', () => {
    const summary: CapabilityGrantSummary = {
      warning: true,
      message: '⚠ Unlimited network access',
      explanation: 'reach anywhere. It can also reach port 6697.',
      reach: 'It can also reach port 6697.'
    }
    expect(summaryAtLevel(summary, 4)).toEqual({
      warning: false,
      message: 'Unlimited network access. It can also reach port 6697.'
    })
  })
})

describe('shownGrantRisk', () => {
  it('reads the level from the risk table for the kind and what it names', () => {
    expect(shownGrantRisk('fs', [], undefined)).toEqual({ risk: 'low', softened: false })
    expect(shownGrantRisk('media.camera', [], undefined)).toEqual({ risk: 'medium', softened: false })
    expect(shownGrantRisk('https.connect', ['*:*'], undefined)).toEqual({ risk: 'high', softened: false })
    expect(shownGrantRisk('https.connect', ['a.example:443'], undefined)).toEqual({ risk: 'low', softened: false })
  })

  it('shows a high grant as medium at Level 4 and says so, and never lowers the others', () => {
    expect(shownGrantRisk('https.connect', ['*:*'], 4)).toEqual({ risk: 'medium', softened: true })
    expect(shownGrantRisk('https.connect', ['*:*'], 3)).toEqual({ risk: 'high', softened: false })
    expect(shownGrantRisk('fs', [], 4)).toEqual({ risk: 'low', softened: false })
    expect(shownGrantRisk('media.camera', [], 4)).toEqual({ risk: 'medium', softened: false })
  })
})

describe('softenedLine', () => {
  it('names the provider that rates the site, or a developer setting when there is none', () => {
    expect(softenedLine('bisq.eth', { level: 4, by: 'Attila' })).toBe('Shown as Medium because Attila rates bisq.eth Level 4.')
    expect(softenedLine('bisq.eth', { level: 4 })).toBe('Shown as Medium because a developer setting rates bisq.eth Level 4.')
    expect(softenedLine('bisq.eth', undefined)).toBe('Shown as Medium because a developer setting rates bisq.eth Level 4.')
  })
})
