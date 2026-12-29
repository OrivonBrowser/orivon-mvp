// What the update specs of an installed app ask of every page of the origin once its origin has settled after the pin moved: no page runs
// the earlier build, none is left at `about:blank` or a `blob:` address, no cache holds an entry of the earlier build, and a page holds the
// grants of the build it shows. The specs of an app in a partition of its own and of one where websites run read the same things.
import type { ElectronApplication } from 'playwright'
import { delay } from '../support/smoke-helpers.mjs'
import { describePartitionPage, describeRemovals, partitionPages, removalsOf } from './app-update-own-hostile-support.js'
import type { PagesBy, PartitionPage } from './app-update-own-hostile-support.js'
import { readAt } from './app-update-worker-support.js'
import type { Reading } from './app-update-worker-support.js'

export type Check = (name: string, ok: boolean, detail?: string) => void

/** Where a spec looks for the pages of its origin and which tab it reads. */
export interface Where { readonly origin: string, readonly address: string, readonly by: PagesBy }

/** What a reading must show of a page of `build` that holds the grants its manifest declares. */
export function expectPageOf (check: Check, tag: string, reading: Reading, build: 'A' | 'B'): void {
  check(`${tag}: the page shows build ${build}`, reading.page === build && reading.ran === build)
  check(`${tag}: the page holds the grants of the build it shows`, reading.grants === 'granted:https.connect')
}

/** What an update must leave once the origin has settled: nothing of build A in a page, a cache or a registration. */
export function expectNothingOfA (check: Check, tag: string, reading: Reading): void {
  expectPageOf(check, tag, reading, 'B')
  check(`${tag}: what the app kept in its storage is still there`, reading.kept === 'A/A')
  const workers = [reading.controller, reading.active, reading.waiting, reading.installing]
  check(`${tag}: no cache holds an entry of build A`, !reading.held.includes('A') && workers.every((worker) => !(worker?.held ?? []).includes('A')))
  check(`${tag}: no registration is build A's`, workers.every((worker) => worker === null || worker.build !== 'A'))
}

/** The pages of the origin that show no `https:` address of it: the popups at `about:blank` and at a `blob:` address. */
export const strangePages = (pages: readonly PartitionPage[], origin: string): PartitionPage[] => pages.filter((page) => !page.url.startsWith(`${origin}/`))

/** Prints every page of the origin, one line each, and the removals so far. */
export async function describePartition (app: ElectronApplication, where: Where, label: string, moment: string): Promise<PartitionPage[]> {
  const removals = await removalsOf(app)
  const pages = await partitionPages(app, where.origin, 4_000, where.by)
  console.log(`${label} ${moment}: ${describeRemovals(removals)}`)
  for (const page of pages) console.log(`${label} ${moment} page ${describePartitionPage(page, removals)}`)
  return pages
}

/**
 * Reads the origin for 30 s after the mark: every page that runs build A, every page at `about:blank` or a `blob:` address, and what the
 * first tab's reading holds. Fails the case when any look finds build A in a page or an entry of build A in a cache.
 */
export async function holdAfterMark (app: ElectronApplication, check: Check, where: Where, label: string): Promise<void> {
  const until = Date.now() + 30_000
  const ranA = new Set<string>()
  const strange = new Set<string>()
  const held = new Set<string>()
  for (let look = 1; Date.now() < until; look += 1) {
    const pages = await partitionPages(app, where.origin, 4_000, where.by)
    const reading = await readAt(app, where.address)
    for (const page of pages) {
      if (page.ranA) ranA.add(`wc=${String(page.id)} ${page.url}`)
    }
    for (const page of strangePages(pages, where.origin)) strange.add(`wc=${String(page.id)} ${page.url}`)
    if (reading?.held.includes('A') === true) held.add(`look ${String(look)}`)
    console.log(`${label} hold look ${String(look)}: ${String(pages.length)} pages, ${String(pages.filter((page) => page.ranA).length)} run build A, ${String(strangePages(pages, where.origin).length)} at about:blank or a blob: address; the first tab ran=${reading?.ran ?? 'none'} held=${reading?.held.join(',') ?? 'none'}`)
    await delay(3_000)
  }
  check(`${label}: for 30 s after the mark no page of the origin runs build A`, ranA.size === 0, [...ranA].join(' | '))
  check(`${label}: for 30 s after the mark no page at about:blank or a blob: address is open`, strange.size === 0, [...strange].join(' | '))
  check(`${label}: for 30 s after the mark no cache of the origin holds an entry of build A`, held.size === 0, [...held].join(' | '))
}
