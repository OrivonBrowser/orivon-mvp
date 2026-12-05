// What a node page says of its node (a log line, the last lines of a failed run, a reason) with the node's secret taken out. A node is started with a password in its arguments, so
// a node that echoes its arguments puts it into its own output, which a condition and so a report would carry. The browser's own scrubbing of a report does not know a password
// only the page holds, so the page replaces it before it says anything. Plain TypeScript: it runs in a Chromium page and under plain vitest.

/** What replaces the secret in a word. */
export const SCRUBBED = '[secret]'

/**
 * The function that takes `secret` out of a text, wherever it stands. A text with none of it is returned as it came; with no secret (a run with none) every text is.
 * Nothing the node writes is split across two calls: the caller scrubs whole lines and whole reasons.
 */
export function scrubbedOf (secret: string | undefined): (text: string) => string {
  if (secret === undefined || secret === '') return (text) => text
  return (text) => text.includes(secret) ? text.split(secret).join(SCRUBBED) : text
}
