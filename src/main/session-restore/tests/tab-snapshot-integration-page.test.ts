// A dashboard's page in a tab of its own is not written down for a restart: its session exists only while it runs, so a tab brought back at its address would be a website's.
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { TabRecord } from '../../shell/tab-types.js'
import { snapshotOf } from '../tab-snapshot.js'

const wc = { isDestroyed: () => false, getURL: () => 'https://site.example/records.html', getTitle: () => 'Records', navigationHistory: { getAllEntries: () => [], getActiveIndex: () => 0 } } as unknown as WebContents
const recordOf = (extra: Partial<TabRecord>): TabRecord => ({ isDashboardTab: false, internalPage: null, pinned: false, ...extra } as unknown as TabRecord)

describe('snapshotOf, for the page of a dashboard in a tab of its own', () => {
  it('writes nothing down while the tab holds its page, and the address once it has moved on', () => {
    expect(snapshotOf(recordOf({ dashboardUrl: 'https://site.example/records.html' }), wc)).toBeNull()
    expect(snapshotOf(recordOf({}), wc)).toEqual({ url: 'https://site.example/records.html', title: 'Records', pinned: false })
  })
})
