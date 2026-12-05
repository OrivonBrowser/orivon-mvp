// Which console messages of a renderer belong in the log: those of Orivon's own pages (the window UI, the
// overlays, `orivon://` pages), never those of a website or an app, whose messages are theirs; what a report calls
// each kind of process that died; and the log line for each death. Pure.
import { INTERNAL_SCHEME } from '../pages/internal-pages.js'
import { SHELL_HOST, SHELL_SCHEME, isShellSchemeUrl } from '../shell/shell-session.js'
import { originOnly } from '../shell/tab-log-lines.js'
import { errorFacts } from './crash-records.js'

/** The name of the shell page `url` is, or undefined when it is not one of Orivon's own. `devOrigin` is the renderer dev server's origin, when one is running. */
export function shellPageName (url: string, devOrigin: string | undefined): string | undefined {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return undefined
  }
  if (parsed.protocol === `${INTERNAL_SCHEME}:`) return parsed.hostname === '' ? undefined : parsed.hostname
  const own = parsed.protocol === `${SHELL_SCHEME}:` ? parsed.hostname === SHELL_HOST : devOrigin !== undefined && parsed.origin === devOrigin
  if (!own) return undefined
  const [first] = parsed.pathname.split('/').filter((part) => part !== '')
  return first === undefined || first === 'index.html' ? 'chrome' : first
}

export type RendererLevel = 'info' | 'warning' | 'error' | 'debug'

/** The line for one message, or undefined when it is not a warning or an error: the shell's routine output is not worth a report's 1000 lines. */
export function rendererLine (level: RendererLevel, page: string, message: string, sourceId: string, lineNumber: number): { level: 'warn' | 'error', text: string } | undefined {
  if (level !== 'warning' && level !== 'error') return undefined
  const source = sourceId === '' ? '' : ` (${sourceId.split('/').slice(-2).join('/')}:${lineNumber})`
  return { level: level === 'error' ? 'error' : 'warn', text: `[renderer:${page}] ${message}${source}` }
}

/** How many lines of a failed preload's stack are written: the message and the first frames. */
const PRELOAD_STACK_LINES = 5

/** The line for a preload of one of Orivon's own pages that threw, so the page lacks what the preload gives it. */
export function preloadLine (page: string, preloadPath: string, error: unknown): string {
  const { message, stack } = errorFacts(error)
  const where = preloadPath.split(/[\\/]/).slice(-2).join('/')
  return `[renderer:${page}] its preload threw (${where}): ${(stack === '' ? message : stack).split('\n').slice(0, PRELOAD_STACK_LINES).join('\n')}`
}

/** What a report calls the page process of an integration's host. */
export const INTEGRATION_HOST_PROCESS = 'integration-host'

export interface ProcessFacts {
  /** The page is an integration's host page, the hidden page which no tab shows: its address is the site's that offered it. */
  readonly integrationHost?: boolean
  /** The id of the internal page this is, when it is one. */
  readonly internalPage: string | undefined
  readonly isTab: boolean
  readonly url: string
  readonly devOrigin: string | undefined
}

/** What a page process that ended is told as: its name, the line of the log and the address of its record. */
export interface PageEnd {
  readonly name: string
  readonly line: string
  /** The address the record keeps, when it keeps one: never a host's, whose address names the site that offered it, and never a private session's. */
  readonly page: string | undefined
}

/** The name, the log line and the record's address of a page process that ended. */
export function pageEnd (facts: ProcessFacts, reason: string, exitCode: number, privateSession: boolean): PageEnd {
  const name = processName(facts)
  return {
    name,
    line: rendererGoneLine(name, reason, exitCode, facts.url, privateSession),
    page: facts.url === '' || isShellSchemeUrl(facts.url) || facts.integrationHost === true || privateSession ? undefined : facts.url
  }
}

/** What a report calls the page process that died: `integration-host` for an integration's host page (the hidden page an integration runs in), `page:<id>` for an `orivon://` page, `tab`, `extension`, `app-host` (an app's hidden child host) or `shell` (the window's own UI). */
export function processName (facts: ProcessFacts): string {
  if (facts.integrationHost === true) return INTEGRATION_HOST_PROCESS
  if (facts.internalPage !== undefined) return `page:${facts.internalPage}`
  if (facts.isTab) return 'tab'
  if (facts.url.startsWith('chrome-extension:')) return 'extension'
  if (facts.url.includes('/.well-known/orivon/child-host')) return 'app-host'
  return shellPageName(facts.url, facts.devOrigin) === undefined ? 'tab' : 'shell'
}

/** The line for a page process that ended: what it was (`processName`), why, and, for a website's or an extension's page, only the origin it showed. A private session's line names no address: its log outlives the window. */
export function rendererGoneLine (name: string, reason: string, exitCode: number, url: string, privateSession = false): string {
  const shows = !privateSession && (name === 'tab' || name === 'extension' || name === 'app-host')
  return `[orivon][renderer] the ${name} process ended: ${reason} (exit code ${String(exitCode)})${shows && url !== '' ? ` on ${originOnly(url)}` : ''}`
}

export interface ChildFacts {
  readonly type: string
  readonly serviceName: string | undefined
  readonly name: string | undefined
}

/** `GPU`, `Utility:<service>` and the like: the process type, with a utility process named by its service. */
export function childProcessName (child: ChildFacts): string {
  if (child.type !== 'Utility') return child.type
  const service = child.serviceName ?? child.name
  return service === undefined || service === '' ? 'Utility' : `Utility:${service}`
}

/** The line for a child process of the browser (GPU, utility, network service) that ended. */
export function childGoneLine (child: ChildFacts & { readonly reason: string, readonly exitCode: number }): string {
  const named = [`type ${child.type}`, ...(child.serviceName === undefined || child.serviceName === '' ? [] : [`service ${child.serviceName}`]), ...(child.name === undefined || child.name === '' ? [] : [`name ${child.name}`])]
  return `[orivon][child] a process ended: ${named.join(', ')}, reason ${child.reason}, exit code ${String(child.exitCode)}`
}

/**
 * Whether a process that went away did so in the course of things, so there is nothing to report. Orivon itself
 * kills its utility processes (an idle sleep, a closed capture, the task manager); the system reclaims a renderer
 * under memory pressure; a quit ends every process. A renderer that was killed outside a quit stays a record,
 * since the operating system may have ended it. The network service is one Orivon never ends itself, so its `killed` is
 * ordinary only in a quit, like a renderer's.
 */
export function isOrdinaryEnd (scope: 'renderer' | 'child' | 'network-service', reason: string, quitting: boolean): boolean {
  if (reason === 'clean-exit' || reason === 'memory-eviction') return true
  if (reason !== 'killed') return false
  return scope === 'child' || quitting
}

/** What the end of a page's renderer asks of diagnostics: nothing, a record, or (for an integration host that no record will name) the note that its dump is not to be kept. */
export type RendererEnd = 'ignore' | 'record' | 'host-end'

/**
 * Decides what a renderer's end asks of diagnostics. A page whose end is no crash (an ordinary end, a page already destroyed, one Orivon ended itself on the person's word) is not recorded; but a host that Orivon ended itself
 * or that was destroyed first may still have left a dump, written by the crash `forcefullyCrashRenderer` makes, and a host's memory may hold the seed of an Account, so no record naming it is no reason to keep that dump.
 */
export function rendererEnd (end: { readonly reason: string, readonly quitting: boolean, readonly destroyed: boolean, readonly endedOnPurpose: boolean, readonly integrationHost: boolean }): RendererEnd {
  if (isOrdinaryEnd('renderer', end.reason, end.quitting)) return 'ignore'
  if (end.destroyed || end.endedOnPurpose) return end.integrationHost ? 'host-end' : 'ignore'
  return 'record'
}
