import { describe, expect, it } from 'vitest'
import { isRunnerSheetEvent, isRunnerSheetView } from '../page.js'

describe('what the node runner\'s sheet accepts from main', () => {
  it('takes a view with a token, a title and a status, and nothing less', () => {
    expect(isRunnerSheetView({ token: 'a1', title: 'Node · Node runner', status: 'Running' })).toBe(true)
    for (const bad of [undefined, null, 'x', {}, { token: 'a1', title: 'T' }, { token: 1, title: 'T', status: 'S' }, { token: 'a1', title: 'T', status: null }]) expect(isRunnerSheetView(bad)).toBe(false)
  })

  it('takes a status event that carries words, and the failed event', () => {
    expect(isRunnerSheetEvent({ type: 'status', status: 'Starting' })).toBe(true)
    expect(isRunnerSheetEvent({ type: 'failed' })).toBe(true)
    for (const bad of [undefined, {}, { type: 'status' }, { type: 'status', status: 4 }, { type: 'other' }]) expect(isRunnerSheetEvent(bad)).toBe(false)
  })
})
