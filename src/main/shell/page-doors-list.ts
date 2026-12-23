// The doors a tab's preload is built with (`preload/expose-page-doors.ts`): a value fixed when the view is made, handed over on the command line of the page's process like the app-tab
// flag, so a door is there before the page's first script. A view built with another list than the one in force is made again at its next navigation (`tab-partition.ts`). The list is
// the wallet's to provide; this file knows its shape only.
import type { WebContentsView } from 'electron'

/** The literal the preload reads the list after, spelled again in `preload/expose-page-doors.ts`. */
export const PAGE_DOORS_FLAG = '--orivon-page-doors='

/** What a preload draws of a door: no `asks`, which main alone reads, and of `declined` and `absent` the codes the page reads when the browser itself cannot carry a call. */
export interface DrawnDoor {
  readonly name: string
  readonly title: string
  readonly icon: string
  readonly methods: readonly string[]
  readonly constants?: Readonly<Record<string, string | number | boolean>>
  readonly events?: readonly string[]
  readonly failure: 'throws' | 'json-rpc'
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  readonly declined: { readonly code: number | string }
  readonly absent: { readonly code: number | string }
}

let provided: (() => readonly DrawnDoor[]) | undefined

export function providePageDoors (doors: (() => readonly DrawnDoor[]) | undefined): void {
  provided = doors
}

const listOf = (): readonly DrawnDoor[] => provided?.() ?? []

/** The argument a view's preload is built with, or undefined when there is no door. */
export function pageDoorsArg (): string | undefined {
  const doors = listOf()
  return doors.length === 0 ? undefined : `${PAGE_DOORS_FLAG}${Buffer.from(JSON.stringify(doors)).toString('base64')}`
}

/** What a page could tell of a list: everything but the pictures, which arrive after the list and must not make a view again. */
const signature = (): string => JSON.stringify(listOf().map(({ icon: _, ...door }) => door))

const builtWith = new WeakMap<WebContentsView, string>()

export function noteDoorsOf (view: WebContentsView): void {
  builtWith.set(view, signature())
}

/** Whether `view` was built with another list than the one in force. A view nobody noted (a popup, a test double) is left as it is. */
export function doorsStale (view: WebContentsView): boolean {
  const built = builtWith.get(view)
  return built !== undefined && built !== signature()
}
