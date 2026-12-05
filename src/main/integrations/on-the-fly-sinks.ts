// The two sinks the sites' own integrations say their lines through. A site's own integration is run for a site the person visited, so a private session's line
// says nothing of that site: a principal is written by its kind and the hash of the run, and any address a text quotes (a stage's reason, an error's message or stack) is cut to its scheme and
// the kind of its site. Any other session's lines are as they are written.
import { redactAddresses } from '../diagnostics/address-redact.js'
import { hostLabelsIn } from '../integration-host/host-label.js'

/** `text` as a private session may log it: its principals labelled first, since an address cut first would no longer read as part of one. */
const hiddenIn = (text: string): string => redactAddresses(hostLabelsIn(text, true))

export interface OnTheFlySinks {
  /** A line of the log's warnings. */
  readonly warn: (message: string) => void
  /** A failure the part caught: `message`, then what the error says (its stack, in a private session as text). */
  readonly failed: (message: string, error: unknown) => void
}

export function onTheFlySinks (privateSession: boolean): OnTheFlySinks {
  return {
    warn: (message) => { console.warn(privateSession ? hiddenIn(message) : message) },
    failed: (message, error) => {
      if (privateSession) console.error(hiddenIn(`${message} ${error instanceof Error ? error.stack ?? error.message : String(error)}`))
      else console.error(message, error)
    }
  }
}
