// How many listeners the app and each WebContents may take before Node warns of a leak that is not one.
import type { App } from 'electron'

/** `web-contents-created` takes a listener from each installer; past Node's default of ten it warns of a leak that is not one. */
const APP_LISTENER_ROOM = 32
/** A dozen installers also watch each page's navigation, a page no tab holds among them; the ceiling is just above, so that a listener added again and again still warns. */
const CONTENTS_LISTENER_ROOM = 16

/** Raises both limits, the second for every WebContents made after this call: it is the first to hear of a page, so the page has room before anybody watches it. */
export function makeListenerRoom (app: App): void {
  app.setMaxListeners(Math.max(app.getMaxListeners(), APP_LISTENER_ROOM))
  app.on('web-contents-created', (_event, contents) => { contents.setMaxListeners(Math.max(contents.getMaxListeners(), CONTENTS_LISTENER_ROOM)) })
}
