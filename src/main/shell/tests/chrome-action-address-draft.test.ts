import { describe, expect, it } from 'vitest'
import type { ChromeActionContext } from '../chrome-actions.js'
import { addressDraft } from '../actions/address-draft.js'
import { MAX_PASTED_LENGTH } from '../paste-and-go.js'
import type { TabRecord } from '../tab-types.js'

function window (): { ctx: ChromeActionContext, record: Partial<TabRecord> } {
  const record: Partial<TabRecord> = {}
  const ctx = { window: { tabs: { record: (id: string) => id === 'a' ? record : undefined } } } as unknown as ChromeActionContext
  return { ctx, record }
}

describe('address.draft', () => {
  const draft = { text: 'half typed', at: 'https://a.example/' }

  it('keeps the unsent text on the tab, and takes it off when there is none', () => {
    const { ctx, record } = window()
    addressDraft({ id: 'a', draft }, ctx)
    expect(record.addressDraft).toEqual(draft)
    addressDraft({ id: 'a', draft: null }, ctx)
    expect(Object.hasOwn(record, 'addressDraft')).toBe(false)
  })

  it('keeps nothing for a tab the window does not hold, a malformed payload or a text past the length of an address', () => {
    const { ctx, record } = window()
    for (const payload of [undefined, null, 'a', {}, { id: 1, draft }, { id: 'b', draft }, { id: 'a' }, { id: 'a', draft: 'text' }, { id: 'a', draft: { text: 1, at: '' } }, { id: 'a', draft: { text: 'x' } }, { id: 'a', draft: { text: '', at: '' } }, { id: 'a', draft: { text: 'x'.repeat(MAX_PASTED_LENGTH + 1), at: '' } }]) {
      addressDraft(payload, ctx)
      expect(record.addressDraft, JSON.stringify(payload)?.slice(0, 60)).toBeUndefined()
    }
  })

  it('copies the two fields alone', () => {
    const { ctx, record } = window()
    addressDraft({ id: 'a', draft: { ...draft, more: 1 } }, ctx)
    expect(record.addressDraft).toEqual(draft)
  })
})
