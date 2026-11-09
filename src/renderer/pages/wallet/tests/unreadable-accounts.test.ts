import { describe, expect, it } from 'vitest'
import { PageState } from '../state.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { asideWords, blockedAccountsWords, blockedKeysWords, keyAsideWords, refusalWords, sparedKeysWords, unreadableAccountsWords } from '../words.js'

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

  it('give the page words when a change would make the file larger than a start reads, with a way out that works', () => {
    const words = refusalWords({ ok: false, reason: 'too-large' })
    expect(words).toMatch(/as large as this version of Orivon reads/)
    expect(words).toMatch(/Remove an account you do not need to make room/)
    expect(words).toMatch(/only be removed with the version of Orivon that wrote it/)
  })

  it('give the page words when the accounts kept beside the listed ones fill the limit, which say how to make room and that a restart lists more of them', () => {
    const words = refusalWords({ ok: false, reason: 'too-many-kept' })
    expect(words).toMatch(/keeps but does not list/)
    expect(words).toMatch(/Remove accounts you no longer need/)
    expect(words).toMatch(/restart Orivon/i)
    expect(words).not.toBe(refusalWords({ ok: false, reason: 'too-many' }))
  })
})

describe('the file of saved accounts that is left as it is', () => {
  it('is read from the list main sends, with the copy that was kept and the copies standing beside it', async () => {
    const state = new PageState(bridgeAnswering({ accounts: [], blocked: { cause: 'form', copy: 'keystore.json.unreadable-1-ab' }, asides: ['keystore.json.unreadable-1-ab'], sparedKeys: 2 }))
    await state.fetch()
    expect(state.blocked).toEqual({ cause: 'form', copy: 'keystore.json.unreadable-1-ab' })
    expect(state.asides).toEqual(['keystore.json.unreadable-1-ab'])
    expect(state.sparedKeys).toBe(2)
    for (const odd of [{ cause: 'other' }, 'x', 7, null]) {
      const other = new PageState(bridgeAnswering({ accounts: [], blocked: odd, asides: 'x', sparedKeys: -3 }))
      await other.fetch()
      expect(other.blocked).toBeUndefined()
      expect(other.asides).toEqual([])
      expect(other.sparedKeys).toBe(0)
    }
  })

  it('says it was left as it is, names the copy, and that no account can be made until it is settled, and says to restart when it could not be read', () => {
    const form = blockedAccountsWords({ cause: 'form', copy: 'keystore.json.unreadable-1-ab' })
    expect(form).toMatch(/not one this version of Orivon can read/)
    expect(form).toMatch(/left as it is/)
    expect(form).toMatch(/copy was kept.*keystore\.json\.unreadable-1-ab/)
    expect(form).toMatch(/none can be created or imported/)
    expect(blockedAccountsWords({ cause: 'form' })).toMatch(/no copy of it could be made/)
    const read = blockedAccountsWords({ cause: 'read' })
    expect(read).toMatch(/could not be read/)
    expect(read).toMatch(/Restart Orivon/)
  })

  it('names where a file set aside is kept', () => {
    expect(asideWords(['keystore.json.unreadable-1-ab'])).toMatch(/kept in the wallet folder of your profile as keystore\.json\.unreadable-1-ab/)
    expect(asideWords(['a', 'b'])).toMatch(/^2 files .* as a, b/)
  })

  it('gives words for the refusals of a change over it and of setting it aside', () => {
    expect(refusalWords({ ok: false, reason: 'unreadable-file' })).toMatch(/could not be used, so nothing was changed.*Accounts page says what you can do/)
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
    expect(state.blocked).toBeUndefined()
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
