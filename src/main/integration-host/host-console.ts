// What a hosted page may write to main's log. The log ring holds a thousand lines for the whole process and nobody watches a host,
// so a page that logs in a loop would push every other line out of a bug report; each host gets a few lines a minute, cut short.
// The warnings the browser itself prints at the start of every host are no line of the page and use none of its allowance.

/** The most lines of one page that are written in a minute; the rest are left out. */
export const HOST_CONSOLE_LINES_PER_MINUTE = 20

/** The longest a page's line is written, in characters. */
export const HOST_CONSOLE_MESSAGE_LIMIT = 500

const WINDOW_MS = 60_000

/** How a limit says that it left lines out, unless told otherwise. */
const PAGE_LEFT_OUT = 'more lines of this page are left out until the minute ends'

/**
 * The summary the page runtime of the SDK writes when its own budget (the same twenty lines of five hundred characters) left lines out: `... 12 more lines dropped this
 * minute`, after the id the runtime was given in square brackets, when it has one. It is written when the page's minute ends, which can be a moment before this one does,
 * so it gets one line of its own in each minute: a developer is told that lines are missing, not only that the browser left some out.
 */
const DROP_SUMMARY = /^(?:\[[^\]\n]{1,64}\] )?\.\.\. \d{1,9} more lines dropped this minute$/

/** The warning a renderer of Electron prints about its own content security policy (`%c`, a style, then the text), which says nothing of the page. */
const ELECTRON_WARNING = /^(?:%c)?Electron Security Warning \(/
/** What Chromium's own scripts report their source as: the page's own scripts have an address. */
const BROWSER_SCRIPT = /^node:/
/** Chromium's warning that the sandbox every host document is given (scripts and its own origin together) can be escaped by an iframe: said for the document itself, and nothing of the page's own. */
const OWN_SANDBOX = /^An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing\.?$/

/** One thing a hosted page wrote to its console: its level (`warning`, `error`, or another that is never relayed), its text and the script it came from. */
export interface HostConsoleMessage {
  readonly level: string
  readonly message: string
  readonly sourceId: string
}

/** The level a line is written at: a warning stays a warning. */
export type HostConsoleLevel = 'warn' | 'error'

/**
 * Whether a message is one the browser's own code prints at the start of a host: Electron's security warning about the policy of the page, which it prints from its own
 * script, and the warning about the sandbox. A page that writes the same words from a script of its own is heard like any other line.
 */
export function isBrowsersOwnMessage (heard: Pick<HostConsoleMessage, 'message' | 'sourceId'>): boolean {
  return OWN_SANDBOX.test(heard.message) || (ELECTRON_WARNING.test(heard.message) && BROWSER_SCRIPT.test(heard.sourceId))
}

/** The level a line of a page is written at, or null for a line that is not relayed: only warnings and errors are, and the browser's own are not the page's. */
export function relayedLevel (heard: HostConsoleMessage): HostConsoleLevel | null {
  if (isBrowsersOwnMessage(heard)) return null
  if (heard.level === 'warning') return 'warn'
  return heard.level === 'error' ? 'error' : null
}

export interface HostConsoleLimitOptions {
  /** The longest a line is written; the default is a page's. */
  readonly messageLimit?: number
  /** What the one line that says lines were left out reads; the default speaks of a page. */
  readonly leftOut?: string
}

/** A function that writes what a page said through `write`, within the allowance and at the level it was said at; `now` reads the clock. */
export function createHostConsoleLimit (write: (text: string, level: HostConsoleLevel) => void, now: () => number = () => performance.now(), options: HostConsoleLimitOptions = {}): (message: string, level?: HostConsoleLevel) => void {
  const messageLimit = options.messageLimit ?? HOST_CONSOLE_MESSAGE_LIMIT
  const leftOut = options.leftOut ?? PAGE_LEFT_OUT
  let windowStart = -Infinity
  let written = 0
  let told = false
  let summarised = false
  return (message, level = 'error') => {
    const time = now()
    if (time < windowStart || time - windowStart >= WINDOW_MS) {
      windowStart = time
      written = 0
      told = false
      summarised = false
    }
    if (written >= HOST_CONSOLE_LINES_PER_MINUTE) {
      if (DROP_SUMMARY.test(message) && !summarised) {
        summarised = true
        write(message, level)
        return
      }
      if (!told) write(leftOut, 'warn')
      told = true
      return
    }
    written += 1
    write(message.length > messageLimit ? `${message.slice(0, messageLimit)}...` : message, level)
  }
}
