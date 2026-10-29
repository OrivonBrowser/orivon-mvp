import { describe, expect, it } from 'vitest'
import { isRunnerSheetEvent, isRunnerSheetView } from '../page.js'

describe('what the node runner\'s sheet accepts from main', () => {
  it('takes a view with a token, a title, a status and whether it has a page, and nothing less', () => {
    expect(isRunnerSheetView({ token: 'a1', title: 'Node · Node runner', status: 'Running', hasPage: true })).toBe(true)
    expect(isRunnerSheetView({ token: 'a1', title: 'Node · Node runner', status: 'Running', hasPage: false })).toBe(true)
    for (const bad of [undefined, null, 'x', {}, { token: 'a1', title: 'T' }, { token: 'a1', title: 'T', status: 'S' }, { token: 1, title: 'T', status: 'S', hasPage: true }, { token: 'a1', title: 'T', status: null, hasPage: true }]) expect(isRunnerSheetView(bad)).toBe(false)
  })

  it('takes a status event that carries words, the failed event and the hidden one', () => {
    expect(isRunnerSheetEvent({ type: 'status', status: 'Starting' })).toBe(true)
    expect(isRunnerSheetEvent({ type: 'failed' })).toBe(true)
    expect(isRunnerSheetEvent({ type: 'hidden' })).toBe(true)
    for (const bad of [undefined, {}, { type: 'status' }, { type: 'status', status: 4 }, { type: 'other' }]) expect(isRunnerSheetEvent(bad)).toBe(false)
  })
})
