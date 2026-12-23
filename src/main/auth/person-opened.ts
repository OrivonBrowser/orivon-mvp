// Whether the page a tab is loading was asked for by the person: typed, a reload, a bookmark, or a click or key on the page before
// it. A page that loads itself again, or a refresh, is not. Kept for each web contents from the start of its last navigation.

import type { App, WebContents } from 'electron'
import { tabInteraction } from '../site-settings/site-popups.js'
import type { Interaction } from '../site-settings/tab-interaction.js'

/** A click or key counts for a navigation that starts within this long of it. */
export const INPUT_MS = 5_000

/** `initiator`: the frame that started the navigation, none for one the browser started. */
export function startedByPerson (initiator: unknown, input: Interaction, now: number): boolean {
  if (initiator === null || initiator === undefined) return true
  return input.at !== null && now - input.at <= INPUT_MS
}

const opened = new WeakMap<WebContents, boolean>()

/** True, too, for web contents nothing was seen of: their first load is somebody's. */
export function openedByPerson (contents: WebContents): boolean {
  return opened.get(contents) ?? true
}

export function watchOpenings (app: Pick<App, 'on'>): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) opened.set(contents, startedByPerson(details.initiator, tabInteraction.read(contents), Date.now()))
    })
  })
}
