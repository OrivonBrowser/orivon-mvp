import { describe, expect, it } from 'vitest'
import { isLoadErrorView, loadErrorActions } from '../page.js'

const VIEW = { title: 'T', body: 'B', address: 'a', note: '', name: 'ERR_X', canReport: false }

describe('the load-error sheet\'s buttons', () => {
  it('has Try again alone unless main offers the report', () => {
    expect(loadErrorActions(VIEW)).toEqual([{ type: 'retry', label: 'Try again', primary: true }])
  })

  it('puts Report this problem before Try again, which stays last and primary, when main offers it', () => {
    expect(loadErrorActions({ ...VIEW, canReport: true })).toEqual([
      { type: 'report', label: 'Report this problem', primary: false },
      { type: 'retry', label: 'Try again', primary: true }
    ])
  })

  it('takes a view with a yes or no on the report and nothing less', () => {
    expect(isLoadErrorView(VIEW)).toBe(true)
    expect(isLoadErrorView({ ...VIEW, canReport: true })).toBe(true)
    for (const bad of [undefined, null, {}, { ...VIEW, canReport: undefined }, { ...VIEW, canReport: 'yes' }, { ...VIEW, name: 1 }, { ...VIEW, note: undefined }]) expect(isLoadErrorView(bad)).toBe(false)
  })
})
