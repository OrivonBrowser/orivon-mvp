// The one channel internal pages speak to main on. Every call is checked
// against what the shell knows, not against anything the caller claims: the
// sender must be a top frame the shell opened as an internal page, in the
// internal session, sitting on that page's own address, and must ask for a
// domain that page is allowed. A refusal is silent, like the other channels',
// so a page probing for the channel learns nothing.
import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, Session, WebContents } from 'electron'
import { INTERNAL_COMMAND_CHANNEL } from '../channels.js'
import { INTERNAL_SCHEME, pageAt } from './internal-pages.js'
import type { InternalPageId } from './internal-pages.js'
import type { InternalPageRegistry } from './internal-registry.js'

export interface InternalCaller {
  readonly page: InternalPageId
  readonly contents: WebContents
}

export interface InternalDomain {
  /** The pages that may use this domain. */
  readonly pages: readonly InternalPageId[]
  handle: (command: unknown, caller: InternalCaller) => unknown
}

export interface CallFacts {
  readonly isTopFrame: boolean
  readonly frameUrl: string
  /** The page the shell opened this webContents as, if it did. */
  readonly registeredAs: InternalPageId | undefined
  readonly inInternalSession: boolean
}

/** The page a call comes from, or null when it must be refused. */
export function authorizeCall (facts: CallFacts): InternalPageId | null {
  if (!facts.isTopFrame || !facts.inInternalSession || facts.registeredAs === undefined) return null
  let url: URL
  try {
    url = new URL(facts.frameUrl)
  } catch {
    return null
  }
  // The address the shell opened it at: a page that has navigated elsewhere,
  // to another internal page included, is no longer the page it was.
  return url.protocol === `${INTERNAL_SCHEME}:` && pageAt(url.hostname, url.pathname) === facts.registeredAs ? facts.registeredAs : null
}

interface Envelope {
  readonly domain: string
  readonly command: unknown
}

function isEnvelope (value: unknown): value is Envelope {
  return typeof value === 'object' && value !== null && typeof (value as { domain?: unknown }).domain === 'string'
}

export type InternalDomains = Readonly<Record<string, InternalDomain>>

/** A table built when `build` is called: `domains` is what the channel waits on. A table that throws rejects it and throws again, to whoever asked. */
export function domainsBuiltLater (table: () => InternalDomains): { readonly domains: Promise<InternalDomains>, readonly build: () => void } {
  let provide: (built: InternalDomains) => void = () => {}
  let abandon: (error: unknown) => void = () => {}
  const domains = new Promise<InternalDomains>((resolve, reject) => { provide = resolve; abandon = reject })
  return {
    domains,
    build: () => {
      try {
        provide(table())
      } catch (error) {
        abandon(error)
        throw error
      }
    }
  }
}

/**
 * Once per process: `ipcMain.handle` refuses a second registration. `domains` may be a promise, so the channel exists before the table is built:
 * a caller that is no internal page is refused at once, and any other call made meanwhile waits for the table and is then checked again, against
 * the page as it is by then. A table that failed to build answers nothing.
 */
export function registerInternalIpc (
  registry: InternalPageRegistry,
  internalSession: () => Session | undefined,
  domains: InternalDomains | Promise<InternalDomains>
): void {
  let table: InternalDomains | undefined
  let built: Promise<unknown> | undefined
  if (domains instanceof Promise) built = domains.then((ready) => { table = ready }, (error: unknown) => { console.error('[internal-ipc] the pages\' domains could not be built:', error) })
  else table = domains
  const pageCalling = (event: IpcMainInvokeEvent): InternalPageId | null => {
    const frame = event.senderFrame
    if (frame === null) return null
    return authorizeCall({
      isTopFrame: frame === event.sender.mainFrame,
      frameUrl: frame.url,
      registeredAs: registry.pageOf(event.sender),
      inInternalSession: event.sender.session === internalSession()
    })
  }
  ipcMain.handle(INTERNAL_COMMAND_CHANNEL, async (event: IpcMainInvokeEvent, envelope: unknown): Promise<unknown> => {
    let page = pageCalling(event)
    if (page === null || !isEnvelope(envelope)) return undefined
    if (table === undefined) {
      await built
      page = pageCalling(event)
    }
    if (page === null || table === undefined || !Object.hasOwn(table, envelope.domain)) return undefined
    const domain = table[envelope.domain] as InternalDomain
    if (!domain.pages.includes(page)) return undefined
    return await domain.handle(envelope.command, { page, contents: event.sender })
  })
}

