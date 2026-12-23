import { describe, expect, it } from 'vitest'
import type { TabState } from '../../main/shell/tabs.js'
import { badgeText, marksName } from '../chrome/tab-marks.js'

describe('a tab\'s marks', () => {
  it('shows a count up to 99 and `99+` past it, and no text for a dot', () => {
    expect([badgeText(1), badgeText(99), badgeText(100), badgeText('dot')]).toEqual(['1', '99', '99+', ''])
  })

  it('are said after the tab\'s name', () => {
    const tab = (marks: Partial<TabState>): TabState => marks as TabState
    expect(marksName(tab({}))).toBe('')
    expect(marksName(tab({ badge: 120, progress: 0.405 }))).toBe(', 99+ unread, 40% done')
    expect(marksName(tab({ badge: 'dot', progress: 'busy' }))).toBe(', has a notification, working')
  })
})
