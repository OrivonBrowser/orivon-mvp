// `chrome.commands`: a key the person pressed reaches its extension. `getAll` and `onChanged` are the browser's own.
import type { WebContents } from 'electron'
import type { Commands, PlatformCore, TabDetails, TabDetailsSource } from '../types.js'

export function installCommands (core: PlatformCore, details: TabDetailsSource): Commands {
  // The key press is an invocation, so `activeTab` counts for what the extension is told of the tab.
  const told = (extensionId: string, tab: WebContents): TabDetails | undefined => {
    try {
      const extension = core.session.extensions.getExtension(extensionId)
      if (extension === null || tab.isDestroyed() || core.record.tabById(tab.id) !== tab) return undefined
      return details.asInvoked(extension, tab)
    } catch (error) {
      console.error('[extensions] a command goes without its tab:', error)
      return undefined
    }
  }

  return {
    send: (extensionId, name, tab) => {
      if (core.session.extensions.getExtension(extensionId) === null) return
      const seen = tab === undefined ? undefined : told(extensionId, tab)
      core.router.send(extensionId, 'commands.onCommand', ...(seen === undefined ? [name] : [name, seen]))
    }
  }
}
