import { describe, expect, it } from 'vitest'
import { noticeWords, readNotice } from '../dashboard-notice.js'

describe('the dashboard notice', () => {
  it('reads what main answered and says it in the words of the banner', () => {
    const notice = readNotice({ id: 'https://dash.eth#home', name: 'Home', origin: 'dash.eth', reason: 'did-not-load' })
    expect(notice).toEqual({ name: 'Home', origin: 'dash.eth', reason: 'did-not-load' })
    expect(noticeWords(notice!)).toBe("Your dashboard (dash.eth) could not load. Showing Orivon's new tab.")
  })

  it('reads nothing from an answer of the wrong shape', () => {
    for (const answer of [null, undefined, 'x', 7, [], {}, { name: 'a', origin: 'b', reason: 'other' }, { name: 1, origin: 'b', reason: 'failing' }, { name: 'a'.repeat(201), origin: 'b', reason: 'failing' }]) {
      expect(readNotice(answer)).toBeNull()
    }
  })
})
