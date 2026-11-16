// `--host-resolver-rules` has one owner, because a second copy of the switch
// replaces the first rather than adding to it. The first matching clause
// wins, so the order is: developer-mode names, then every `.localhost` name to
// the IPv4 loopback address, then whatever the command line already carried
// (a test run's hermetic rules).
//
// The `.localhost` clause is what makes a page under `web.embed`'s local
// pattern reach the app's own listener, which binds 127.0.0.1: left to
// itself Chromium resolves such a name to both families and tries IPv6
// first, so another program on `[::1]` would answer instead. An `EXCLUDE`
// clause anywhere on the command line beats every `MAP`, whatever the order,
// so a command line that excludes `.localhost` names switches this off.
//
// The last clauses refuse every name under a domain found for a proxy when the
// browser starts (`../route/found-domains-store.ts`): a name Chromium would
// resolve itself goes to no resolver, whichever session, process or code path
// asks. This is a second line: the proxy's own tab reaches such a name through
// Orivon's front, which Chromium never resolves for, and every other session is
// stopped before it asks (`../route/found-domain-fence.ts`). A request that goes
// through a proxy is not resolved here at all, so a name sent on to the person's
// own SOCKS5 tunnel is unaffected. They come after the rules already given, so a
// test run's own mapping of such a name to a local server wins. A domain found
// after the start has none until the next one.
//
// No name a protocol or an installed resolver serves is mapped here: those
// reach the verifier through a front (`../route/`), decided by the name router
// at each request, and a root-dot spelling of one is refused by that front.

import { namespaceOf } from '../../protocols/found-domains.js'

/** Every `.localhost` name, to the IPv4 loopback address (the port is kept). */
const LOCALHOST_CLAUSE = 'MAP *.localhost 127.0.0.1'

/** Every name under `domain`, a found domain as a namespace (`.tunnelled`), with or without the root dot: not found, whatever resolver would have been asked. Nothing for a text that is no namespace. */
function foundClauses (domain: string): string[] {
  const name = namespaceOf(domain)
  return name === undefined ? [] : [`MAP *${name} ~NOTFOUND`, `MAP *${name}. ~NOTFOUND`]
}

/** The value to set, never empty: every `.localhost` name reaches IPv4 loopback, and no name under a domain found for a proxy is looked up anywhere. */
export function composeResolverRules (parts: { readonly devClauses: string, readonly existing: string, readonly found?: readonly string[] }): string {
  return [parts.devClauses, LOCALHOST_CLAUSE, parts.existing, ...(parts.found ?? []).flatMap(foundClauses)]
    .map((clause) => clause.trim())
    .filter((clause) => clause !== '')
    .join(',')
}

/** The part of Electron's command line this writes to. */
export interface CommandLineSwitches {
  readonly getSwitchValue: (name: string) => string
  readonly appendSwitch: (name: string, value: string) => void
}

/** Puts the resolver rules on the command line. `found`: the domains found for a proxy as the record held them at launch. */
export function answerNamesHere (commandLine: CommandLineSwitches, parts: { readonly devClauses: string, readonly found?: readonly string[] }): void {
  commandLine.appendSwitch('host-resolver-rules', composeResolverRules({ ...parts, existing: commandLine.getSwitchValue('host-resolver-rules') }))
}
