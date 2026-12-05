// The one line a host instance's refused dial leaves in the report (orivon://report). The broker refuses a name-bound dial as `denied` and tells the app nothing more, so what
// the person (or a tester) can read of why is this line: the broker's own reason in words, naming no host, address or origin, said once for each host since it started, so
// a host that dials a refused name in a loop fills no log.
import type { ConnectDenialReason } from '../../broker/policy/connect.js'

const WORDS: Readonly<Record<ConnectDenialReason, string>> = {
  'not-declared': 'its grant names no place to connect to',
  'too-many-patterns': 'its grant holds more patterns than a check will read',
  'bad-port': 'the port it asked for is no port',
  'bad-host': 'the host it asked for is no name this browser reads',
  'non-canonical-host': 'the host it asked for is an address in a spelling this browser does not accept',
  'no-pattern-possible': 'no pattern of its grant could name that host and port',
  'empty-resolution': 'the name answered no address',
  'too-many-answers': 'the name answered more addresses than a check will read',
  'bad-answer': 'the name answered something that is no address in canonical form',
  'no-pattern-match': 'an address it asked for, or one its name answered, is one its grant does not reach (a private, reserved or unlisted one); a pattern that names a host never reaches a private address',
  'reserved-port': 'the port is one no wildcard grant reaches',
  'own-address': 'the name answered an address of a fake-IP proxy that this computer itself holds, which reaches this computer and no proxy'
}

/** The line a host says of its refused dial: `say(reason)` writes it the first time and nothing after, so each host (and so each run of it) says one. */
export function createAnswerRefusalLine (log: (message: string) => void): (reason: ConnectDenialReason) => void {
  let said = false
  return (reason) => {
    if (said) return
    said = true
    log(`[integration-host] a connection an integration asked for was refused because ${WORDS[reason]}; this is said once for each host, and names none`)
  }
}
