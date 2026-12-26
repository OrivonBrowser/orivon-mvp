// A link a scope takes opens a tab under the rules of any open a page makes: the person's press is theirs, the rest is bounded.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'

vi.mock('electron', () => ({ WebContentsView: class {} }))
const popups = vi.hoisted(() => ({ input: false, blocked: false, spent: 0 }))
vi.mock('../../site-settings/site-popups.js', () => ({ sitePopups: { personInput: () => popups.input, spendInput: () => { popups.spent += 1; return () => {} }, check: () => popups.blocked } }))

import { MAX_PAGE_OPENED_TABS_PER_ORIGIN, pageOpenedTabs } from '../popups.js'
import { configureScopedLinks, openScopedLink } from '../scoped-links.js'

const tab = { getURL: () => 'https://fixa.example/' } as unknown as WebContents
let opened = 0

beforeEach(() => {
  Object.assign(popups, { input: false, blocked: false, spent: 0 })
  opened = 0
  pageOpenedTabs.reset()
  configureScopedLinks((_url, from) => {
    const hold = from.admit()
    if (hold !== undefined) { opened += 1; hold({ once: () => {} }) }
    return true
  })
})

describe('a link a scope takes', () => {
  it('opens for the person and spends the press', () => {
    popups.input = true
    expect(openScopedLink(tab, 'fixproto://a')).toBe(true)
    expect([opened, popups.spent]).toEqual([1, 1])
  })

  it('opens nothing when the pop-up blocker refuses it, and is still taken', () => {
    popups.blocked = true
    expect(openScopedLink(tab, 'fixproto://a')).toBe(true)
    expect(opened).toBe(0)
  })

  it('counts an open no press led to against what one site may hold open', () => {
    for (let i = 0; i <= MAX_PAGE_OPENED_TABS_PER_ORIGIN; i++) openScopedLink(tab, 'fixproto://a')
    expect(opened).toBe(MAX_PAGE_OPENED_TABS_PER_ORIGIN)
  })
})
