// The names pages find coins under, handed to each document of a tab that asks for them (`preload/expose-page-doors.ts`): synchronously, as the document starts and before the page's first
// script, and from memory. So a page has the names in force when it loads, and no view is made again when they change (./DESIGN.md). The list is the wallet's to provide; this file knows
// its shape only. Tied to Electron through the IPC.
import { ipcMain } from 'electron'
import type { IpcMainEvent } from 'electron'
import type { PageDoorConnection, PageDoorOlder, PageDoorValue } from '../../contracts/index.js'
import { PAGE_DOORS_CHANNEL } from '../channels.js'
import { topFrameOrigin } from '../sessions/top-frame-origin.js'
import type { ShellInstaller } from './shell-installers.js'

/** What a preload draws of a door: no `asks`, which main alone reads, and of `declined` and `absent` the codes the page reads when the browser itself cannot carry a call. */
export interface DrawnDoor {
  readonly name: string
  readonly title: string
  readonly icon: string
  readonly methods: readonly string[]
  readonly constants?: Readonly<Record<string, string | number | boolean>>
  readonly events?: readonly string[]
  readonly values?: Readonly<Record<string, PageDoorValue>>
  readonly connection?: PageDoorConnection
  readonly older?: PageDoorOlder
  readonly initialized?: true
  readonly failure: 'throws' | 'json-rpc'
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  readonly declined: { readonly code: number | string }
  readonly absent: { readonly code: number | string }
}

let provided: (() => readonly DrawnDoor[]) | undefined

export function providePageDoors (doors: (() => readonly DrawnDoor[]) | undefined): void {
  provided = doors
}

/** The doors in force, for the top frame of a page; none for any other sender. */
export function pageDoorsFor (event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>): readonly DrawnDoor[] {
  return topFrameOrigin(event) === undefined ? [] : provided?.() ?? []
}

export const installPageDoorsList: ShellInstaller = {
  name: 'page-doors-list',
  install: () => {
    // Always answered: the document waits on a synchronous call until it is.
    ipcMain.on(PAGE_DOORS_CHANNEL, (event) => {
      let doors: readonly DrawnDoor[] = []
      try {
        doors = pageDoorsFor(event)
      } catch (error) {
        console.error('[shell] the names a page finds coins under could not be read:', error)
      }
      event.returnValue = doors
    })
  }
}
