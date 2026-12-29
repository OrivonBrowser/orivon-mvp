// The two sinks the sites' own integrations say their lines through, and the cut any part of the integrations writes its private session's lines with. A site's own integration is run for a site the person visited, so a private session's line
// says nothing of that site: a principal is written by its kind and the hash of the run, the host of a standard code is a mask, and any address a text quotes (a stage's reason, an error's message or stack) is cut to its scheme and
// the kind of its site. Any other session's lines are as they are written.
import { redactAddresses } from '../diagnostics/address-redact.js'
import { codeHostsIn, hostLabelsIn } from '../integration-host/host-label.js'

/** `text` as a private session may log it: its principals labelled first, since an address cut first would no longer read as part of one, then the hosts of its standard codes masked and its addresses cut. */
export const hiddenIn = (text: string): string => redactAddresses(codeHostsIn(hostLabelsIn(text, true), true))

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
