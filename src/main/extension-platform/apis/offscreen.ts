// `chrome.offscreen`: one hidden document for an extension.
import { WebContentsView } from 'electron'
import type { WebContents } from 'electron'
import type { ExtensionCall, OffscreenDocuments, PlatformCore } from '../types.js'

const REASONS: ReadonlySet<unknown> = new Set([
  'TESTING', 'AUDIO_PLAYBACK', 'IFRAME_SCRIPTING', 'DOM_SCRAPING', 'BLOBS', 'DOM_PARSER', 'USER_MEDIA',
  'DISPLAY_MEDIA', 'WEB_RTC', 'CLIPBOARD', 'LOCAL_STORAGE', 'WORKERS', 'BATTERY_STATUS', 'MATCH_MEDIA', 'GEOLOCATION'
])
const PERMISSION = { permission: 'offscreen' }

interface Document {
  readonly contents: WebContents
  /** Held so that the view outlives the call that made it. */
  readonly view: WebContentsView
  /** Settles a load that is still under way. */
  readonly abandon: (reason: Error) => void
}

/** The address to load, or a refusal. `extensionId` owns every address the document may hold. */
function documentUrl (extensionId: string, params: unknown): string {
  const { reasons, justification, url } = (typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>
  if (!Array.isArray(reasons) || reasons.length === 0) throw new Error('At least one reason is required.')
  const bad = (reasons as unknown[]).findIndex((reason) => !REASONS.has(reason))
  if (bad !== -1) {
    const reason: unknown = reasons[bad]
    throw new Error(`Invalid reason: ${typeof reason === 'string' ? reason : typeof reason}.`)
  }
  if (typeof justification !== 'string' || justification === '') throw new Error('A justification is required.')
  const own = `chrome-extension://${extensionId}/`
  const resolved = typeof url === 'string' && url !== '' && URL.canParse(url, own) ? new URL(url, own).href : ''
  if (!resolved.startsWith(own)) throw new Error('The url must be a page of this extension.')
  return resolved
}

const alive = (contents: WebContents): boolean => !contents.isDestroyed() && !contents.isCrashed()

export function installOffscreen ({ session, router }: PlatformCore): OffscreenDocuments {
  const documents = new Map<string, Document>()

  const forget = (extensionId: string, document: Document): void => {
    if (documents.get(extensionId) !== document) return
    documents.delete(extensionId)
    document.abandon(new Error('The offscreen document was closed before it finished loading.'))
  }

  const close = (extensionId: string, document: Document): void => {
    forget(extensionId, document)
    // Closing a crashed page hangs, and Chromium then ends the process.
    if (alive(document.contents)) document.contents.close()
  }

  const documentOf = (extensionId: string): WebContents | undefined => {
    const document = documents.get(extensionId)
    return document !== undefined && alive(document.contents) ? document.contents : undefined
  }

  const create = async ({ extension }: ExtensionCall, params: unknown): Promise<void> => {
    const id = extension.id
    const before = documents.get(id)
    if (before !== undefined) {
      if (alive(before.contents)) throw new Error('Only a single offscreen document may be created.')
      forget(id, before)
    }
    const url = documentUrl(id, params)
    // Nobody watches this page, so a dialog of it could never be answered.
    const view = new WebContentsView({ webPreferences: { session, sandbox: true, disableDialogs: true } })
    const contents = view.webContents
    let abandon: (reason: Error) => void = () => {}
    const abandoned = new Promise<never>((_resolve, reject) => { abandon = reject })
    abandoned.catch(() => {})
    const document: Document = { contents, view, abandon }
    documents.set(id, document)

    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const stayHome = (event: { url: string, isMainFrame: boolean, preventDefault: () => void }): void => {
      if (event.isMainFrame && !event.url.startsWith(`chrome-extension://${id}/`)) event.preventDefault()
    }
    contents.on('will-navigate', stayHome)
    contents.on('will-redirect', stayHome)
    contents.on('render-process-gone', () => { forget(id, document) })
    contents.on('destroyed', () => { forget(id, document) })

    try {
      await Promise.race([contents.loadURL(url), abandoned])
      if (documents.get(id) !== document) await abandoned
    } catch (error) {
      close(id, document)
      throw error
    }
  }

  router.handle('offscreen.createDocument', create, PERMISSION)
  router.handle('offscreen.closeDocument', ({ extension }) => {
    const document = documents.get(extension.id)
    if (document !== undefined) close(extension.id, document)
  }, PERMISSION)
  router.handle('offscreen.hasDocument', ({ extension }) => documentOf(extension.id) !== undefined, PERMISSION)

  const events = session.extensions ?? session
  events.on('extension-unloaded', (_event, extension) => {
    const document = documents.get(extension.id)
    if (document !== undefined) close(extension.id, document)
  })

  return { documentOf }
}
