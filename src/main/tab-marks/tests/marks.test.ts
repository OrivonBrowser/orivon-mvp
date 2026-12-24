import { afterEach, describe, expect, it, vi } from 'vitest'
import { badgeTotal, throttle, windowProgress, TabMarks, type TabMark } from '../marks.js'

afterEach(() => { vi.useRealTimers() })

const marksOf = (marks: TabMarks<string>): TabMark[] => marks.pages.map((page) => marks.get(page) as TabMark)

describe('TabMarks', () => {
  it('holds only the pages that carry a mark', () => {
    const marks = new TabMarks<string>()
    expect(marks.setProgress('a', 'https://a.example', 0.5)).toBe(true)
    expect(marks.setProgress('a', 'https://a.example', 0.5)).toBe(false)
    expect(marks.setBadge('a', 'https://a.example', 3)).toBe(true)
    expect(marks.setProgress('a', 'https://a.example', null)).toBe(true)
    expect(marks.pages).toEqual(['a'])
    expect(marks.setBadge('a', 'https://a.example', null)).toBe(true)
    expect(marks.pages).toEqual([])
    expect(marks.setBadge('a', 'https://a.example', null)).toBe(false)
    expect(marks.clear('a')).toBe(false)
  })

  it('shows on a window the progress of the tab that changed last', () => {
    const marks = new TabMarks<string>()
    marks.setProgress('a', 'https://a.example', 0.2)
    marks.setProgress('b', 'https://b.example', 'busy')
    expect(windowProgress(marksOf(marks))).toBe('busy')
    marks.setProgress('a', 'https://a.example', 0.4)
    expect(windowProgress(marksOf(marks))).toBe(0.4)
    marks.setBadge('b', 'https://b.example', 2)
    expect(windowProgress(marksOf(marks))).toBe(0.4)
    expect(windowProgress([])).toBeNull()
  })

  it('adds up one count for each site, the tab that changed last speaking for it', () => {
    const marks = new TabMarks<string>()
    marks.setBadge('a1', 'https://a.example', 2)
    marks.setBadge('a2', 'https://a.example', 5)
    marks.setBadge('b', 'https://b.example', 1)
    expect(badgeTotal(marksOf(marks))).toBe(6)
    marks.setBadge('a1', 'https://a.example', 'dot')
    expect(badgeTotal(marksOf(marks))).toBe(1)
    marks.setBadge('b', 'https://b.example', 'dot')
    expect(badgeTotal(marksOf(marks))).toBe('dot')
    expect(badgeTotal([])).toBeNull()
  })
})

describe('throttle', () => {
  it('runs at once, then once per gap however often it is asked, with the last ask served', () => {
    vi.useFakeTimers()
    const run = vi.fn()
    const ask = throttle(run, 250)
    for (let i = 0; i < 100; i++) ask()
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(250)
    expect(run).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(2)
    for (let ms = 0; ms < 1000; ms += 10) {
      ask()
      vi.advanceTimersByTime(10)
    }
    expect(run.mock.calls.length - 2).toBeLessThanOrEqual(5)
  })
})
