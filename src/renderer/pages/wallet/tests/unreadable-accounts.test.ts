import { describe, expect, it } from 'vitest'
import { PageState } from '../state.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { blockedKeysWords, keyAsideWords, refusalWords, sparedKeysWords } from '../words.js'

const bridgeAnswering = (list: unknown): OrivonInternal => ({
  request: async (_domain: string, command: { type: string }) => await Promise.resolve(command.type === 'list' ? list : { isPrivate: false }),
  onEvent: () => () => {}
}) as unknown as OrivonInternal

describe('the keys saved for Accounts that are no longer installed', () => {
  it('are counted from the list main sends, as a whole number of one or more', async () => {
    const state = new PageState(bridgeAnswering({ accounts: [], sparedKeys: 2 }))
    await state.fetch()
    expect(state.sparedKeys).toBe(2)
    for (const odd of [undefined, -3, 'x', 0]) {
      const other = new PageState(bridgeAnswering({ accounts: [], sparedKeys: odd }))
      await other.fetch()
      expect(other.sparedKeys).toBe(0)
    }
  })

  it('give the page words for the refusal of setting a file aside that is no longer unusable', () => {
    expect(refusalWords({ ok: false, reason: 'nothing-to-set-aside' })).toMatch(/nothing to set aside/i)
    expect(refusalWords({ ok: false, reason: 'not-moved' })).toMatch(/could not be moved, so nothing was changed/)
  })
})

describe('the keys of Accounts that are no longer installed but are kept', () => {
  it('are told to the person with why, that nothing uses them, and how they go', () => {
    expect(sparedKeysWords(1)).toMatch(/^The saved keys of one Account that is no longer installed are kept for now/)
    expect(sparedKeysWords(3)).toMatch(/^The saved keys of 3 Accounts that are no longer installed are kept for now/)
    expect(sparedKeysWords(3)).toMatch(/cannot tell whether they are installed.*Nothing uses them.*add the Account again and then remove it/)
  })
})

describe('the file of saved Account keys that is left as it is', () => {
  it('is read from the list main sends, with the copy that was kept and the copies standing beside it', async () => {
    const state = new PageState(bridgeAnswering({ accounts: [], keysBlocked: { cause: 'form', copy: 'account-keys.json.unreadable-1' }, keyAsides: ['account-keys.json.unreadable-1'] }))
    await state.fetch()
    expect(state.keysBlocked).toEqual({ cause: 'form', copy: 'account-keys.json.unreadable-1' })
    expect(state.keyAsides).toEqual(['account-keys.json.unreadable-1'])
    for (const odd of [{ cause: 'other' }, 'x', 7, null]) {
      const other = new PageState(bridgeAnswering({ accounts: [], keysBlocked: odd, keyAsides: 'x' }))
      await other.fetch()
      expect(other.keysBlocked).toBeUndefined()
      expect(other.keyAsides).toEqual([])
    }
  })

  it('says it was left as it is, names the copy, that no Account is held to a key, and what setting it aside means; says to restart when it could not be read', () => {
    const form = blockedKeysWords({ cause: 'form', copy: 'account-keys.json.unreadable-1' }, false)
    expect(form).toMatch(/not one this version of Orivon can read.*left as it is.*copy was kept.*account-keys\.json\.unreadable-1/)
    expect(form).toMatch(/every Account is then held to the first key it answers/)
    expect(blockedKeysWords({ cause: 'form' }, false)).toMatch(/no copy of it could be made/)
    expect(blockedKeysWords({ cause: 'read' }, false)).toMatch(/could not be read.*Restart Orivon/)
    expect(blockedKeysWords({ cause: 'form' }, true)).toMatch(/private window.*normal window/)
  })

  it('names where a file of keys set aside is kept', () => {
    expect(keyAsideWords(['account-keys.json.unreadable-1'])).toMatch(/kept in the wallet folder of your profile as account-keys\.json\.unreadable-1/)
    expect(keyAsideWords(['a', 'b'])).toMatch(/^2 files of saved Account keys .* as a, b/)
  })
})
