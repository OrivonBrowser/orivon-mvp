import { describe, expect, it } from 'vitest'
import { PageState } from '../state.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { refusalWords, unreadableAccountsWords } from '../words.js'

const bridgeAnswering = (list: unknown): OrivonInternal => ({
  request: async (_domain: string, command: { type: string }) => await Promise.resolve(command.type === 'list' ? list : { isPrivate: false, available: true, keyring: true }),
  onEvent: () => () => {}
}) as unknown as OrivonInternal

describe('the saved accounts this version cannot use', () => {
  it('are counted from the list main sends, and only as a whole number of one or more', async () => {
    const state = new PageState(bridgeAnswering({ accounts: [], unreadable: 3 }))
    await state.fetch()
    expect(state.unreadable).toBe(3)
    for (const odd of [undefined, -1, 'x', 0]) {
      const other = new PageState(bridgeAnswering({ accounts: [], unreadable: odd }))
      await other.fetch()
      expect(other.unreadable).toBe(0)
    }
  })

  it('are told to the person in words that say they stay and are not listed', () => {
    expect(unreadableAccountsWords(1)).toMatch(/^One saved account is.*It stays in the file.*not listed/)
    expect(unreadableAccountsWords(4)).toMatch(/^4 saved accounts are.*They stay in the file.*not listed/)
  })

  it('give the page words when a change would make the file larger than a start reads', () => {
    expect(refusalWords({ ok: false, reason: 'too-large' })).toMatch(/as large as this version of Orivon reads/)
  })
})
