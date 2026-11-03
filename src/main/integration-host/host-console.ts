// What a hosted page may write to main's log. The log ring holds a thousand lines for the whole process and nobody watches a host,
// so a page that logs in a loop would push every other line out of a bug report; each host gets a few lines a minute, cut short.

/** The most lines of one page that are written in a minute; the rest are left out. */
export const HOST_CONSOLE_LINES_PER_MINUTE = 20

/** The longest a page's line is written, in characters. */
export const HOST_CONSOLE_MESSAGE_LIMIT = 500

const WINDOW_MS = 60_000

/** A function that writes what a page said through `write`, within the allowance; `now` reads the clock. */
export function createHostConsoleLimit (write: (text: string) => void, now: () => number = () => performance.now()): (message: string) => void {
  let windowStart = -Infinity
  let written = 0
  let told = false
  return (message) => {
    const time = now()
    if (time < windowStart || time - windowStart >= WINDOW_MS) {
      windowStart = time
      written = 0
      told = false
    }
    if (written >= HOST_CONSOLE_LINES_PER_MINUTE) {
      if (!told) write('more lines of this page are left out until the minute ends')
      told = true
      return
    }
    written += 1
    write(message.length > HOST_CONSOLE_MESSAGE_LIMIT ? `${message.slice(0, HOST_CONSOLE_MESSAGE_LIMIT)}...` : message)
  }
}
