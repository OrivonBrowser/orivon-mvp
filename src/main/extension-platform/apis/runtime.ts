// `chrome.runtime`: the pages an extension has open, its options page, and native messaging, which the browser refuses.
import type { Extension } from 'electron'
import type { OffscreenDocuments, PlatformCore, ToolbarActions } from '../types.js'
import { contextsOf, filtered } from './runtime-contexts.js'

const NO_NATIVE = 'Native messaging is not supported in Orivon'

/** The address of the extension's options page; undefined when it declares none inside its own origin. */
function optionsUrl (extension: Extension): string | undefined {
  const manifest = extension.manifest as { options_ui?: { page?: unknown }, options_page?: unknown }
  const page = manifest.options_ui === undefined ? manifest.options_page : manifest.options_ui?.page
  const origin = `chrome-extension://${extension.id}/`
  if (typeof page !== 'string' || page === '' || !URL.canParse(page, origin)) return undefined
  const url = new URL(page, origin).href
  return url.startsWith(origin) ? url : undefined
}

export function installRuntime (core: PlatformCore, offscreen: OffscreenDocuments, actions: Pick<ToolbarActions, 'openPopup'>): void {
  core.router.handle('runtime.getContexts', ({ extension }, filter?: unknown) =>
    filtered(contextsOf(core, offscreen, actions, extension), filter))

  core.router.handle('runtime.openOptionsPage', async ({ extension }) => {
    const url = optionsUrl(extension)
    if (url === undefined) return
    try {
      if (core.host.activateTabShowing?.(url) === true) return
      await core.record.createTab({ url, active: true })
    } catch (error) {
      console.error('[extensions] the options page did not open:', error)
    }
  })

  // No desktop program is ever started: each call fails, so an extension is never left waiting.
  for (const name of ['runtime.connectNative', 'runtime.disconnectNative', 'runtime.sendNativeMessage']) {
    core.router.handle(name, () => { throw new Error(NO_NATIVE) }, { permission: 'nativeMessaging' })
  }
}
