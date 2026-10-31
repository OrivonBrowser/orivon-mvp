// Tells the new-tab pages that asked for the widgets when the person's widgets change, so a page that is open (in a tab behind,
// say) draws the list again instead of showing the one it first read. A page that has left the dashboard is dropped.
import type { WebContents } from 'electron'
import { NEWTAB_WIDGETS_CHANGED_CHANNEL } from '../channels.js'
import type { NewTabWidgets } from '../dashboard/newtab-widgets.js'

export interface WidgetWatch {
  /** Remembers a page that asked for the list, and starts listening for changes with the first one. */
  watch: (contents: WebContents) => void
}

/** `widgets` is read when a page first asks: the widgets are published after this is made. */
export function createWidgetWatch (dashboardUrl: string, widgets: () => Pick<NewTabWidgets, 'onChange'> | undefined): WidgetWatch {
  const watching = new Set<WebContents>()
  const remembered = new WeakSet<WebContents>()
  let listening = false
  // Called from inside the registry's own notification: a page that is gone must not stop the rest, nor make the change throw.
  const tell = (): void => {
    for (const contents of [...watching]) {
      try {
        if (contents.isDestroyed() || contents.mainFrame.url !== dashboardUrl) watching.delete(contents)
        else contents.send(NEWTAB_WIDGETS_CHANGED_CHANNEL)
      } catch {
        watching.delete(contents)
      }
    }
  }
  return {
    watch (contents) {
      watching.add(contents)
      if (!remembered.has(contents)) {
        remembered.add(contents)
        contents.once('destroyed', () => { watching.delete(contents) })
      }
      const source = listening ? undefined : widgets()
      if (source !== undefined) {
        listening = true
        source.onChange(tell)
      }
    }
  }
}
