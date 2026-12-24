// Closing tabs whose pages may have unsaved work: the ones that do not object close as each
// answers, and each that does comes to the front and is asked in turn.
import type { WebContents } from 'electron'
import { askToLeave, leaveQuestionOpen } from '../leave-page-prompt.js'
import type { TabRecord } from '../tab-types.js'
import type { TabManager } from '../tabs.js'
import { askPage, mayObject } from './page-unload.js'

interface Asked { readonly id: string, readonly record: TabRecord, readonly contents: WebContents }

/** Tabs whose close is under way: a second press adds nothing. */
const pending = new WeakSet<TabRecord>()

/** Undefined when every tab is already gone; otherwise it settles once the last one has been answered. */
export function closeAsking (tabs: TabManager, ids: readonly string[]): Promise<void> | undefined {
  const asked: Asked[] = []
  for (const id of ids) {
    const record = tabs.record(id)
    if (record === undefined || !mayObject(record)) {
      tabs.discardTab(id)
      continue
    }
    const contents = record.view.webContents
    if (!pending.has(record)) {
      pending.add(record)
      asked.push({ id, record, contents })
    } else if (leaveQuestionOpen(contents)) tabs.activateTab(id)
  }
  if (asked.length === 0) return undefined
  return settle(tabs, asked).catch((error: unknown) => { console.error('[shell] closing tabs failed:', error) })
}

/** The tab is still this window's and still shows the page that was asked. */
export function stillAsked (tabs: TabManager, { id, record, contents }: Asked): boolean {
  return tabs.record(id) === record && record.view.webContents === contents
}

function finish (tabs: TabManager, asked: Asked): void {
  const { id, record } = asked
  pending.delete(record)
  if (stillAsked(tabs, asked)) tabs.discardTab(id)
  // Another page took the view while this one was being asked: the close was asked for the tab.
  // orivon:floating-ok -- closeAsking logs its own failure and never rejects
  else if (tabs.record(id) === record) void closeAsking(tabs, [id])
}

async function settle (tabs: TabManager, asked: readonly Asked[]): Promise<void> {
  const answers = await Promise.all(asked.map(async (one) => {
    if (await askPage(one.contents)) return one
    finish(tabs, one)
    return null
  }))
  for (const one of answers) {
    if (one === null) continue
    if (!stillAsked(tabs, one)) {
      pending.delete(one.record)
      continue
    }
    tabs.activateTab(one.id)
    const leave = await askToLeave(one.contents)
    if (leave) finish(tabs, one)
    else pending.delete(one.record)
  }
}
