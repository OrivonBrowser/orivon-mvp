import { describe, expect, it } from 'vitest'
import { isSetupSheetView, setupActions } from '../page.js'

const VIEW = { token: 't', kind: 'blocked', title: 'T', body: 'B', files: [], more: '', address: 'a', note: '', canRetry: false, canReport: false }

describe('the app-setup sheet\'s buttons', () => {
  it('has Go back alone, primary, for a warning with no way forward and no report', () => {
    expect(setupActions(VIEW)).toEqual([{ type: 'leave', label: 'Go back', primary: true }])
  })

  it('has Go back and Try again, Try again last and primary, for a download that failed', () => {
    expect(setupActions({ ...VIEW, canRetry: true })).toEqual([
      { type: 'leave', label: 'Go back', primary: false },
      { type: 'retry', label: 'Try again', primary: true }
    ])
  })

  it('puts Report this problem first, only when main offers it, and leaves the others as they were', () => {
    expect(setupActions({ ...VIEW, canReport: true })).toEqual([
      { type: 'report', label: 'Report this problem', primary: false },
      { type: 'leave', label: 'Go back', primary: true }
    ])
    expect(setupActions({ ...VIEW, canRetry: true, canReport: true }).map((action) => action.label)).toEqual(['Report this problem', 'Go back', 'Try again'])
  })

  it('takes a view with a yes or no on the report and nothing less', () => {
    expect(isSetupSheetView(VIEW)).toBe(true)
    expect(isSetupSheetView({ ...VIEW, canReport: true })).toBe(true)
    for (const bad of [undefined, null, {}, { ...VIEW, canReport: undefined }, { ...VIEW, canReport: 'yes' }, { ...VIEW, kind: 'other' }]) expect(isSetupSheetView(bad)).toBe(false)
  })
})
