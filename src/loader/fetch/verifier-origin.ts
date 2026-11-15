import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'

/**
 * Every name of the verifier (a `.eth` name, an `ipfs://` address's `<name>.<scheme>.orivon`, a name under a domain an installed resolver serves) reaches
 * the verifier's loopback server, whose certificate each session accepts by the run's fingerprint alone
 * (src/main/verifier/). A request to one reaches no host on the network, so
 * the public-address checks that guard every other install do not apply to
 * it: its host has no public address to check. Only `https:`; a developer
 * name over plain `http:` is never installed.
 *
 * It reads the name router and no decision (`ProtocolAddresses.namesOfTheVerifier`), because it keys which partition, session and grants an installed app
 * has: a resolver put above the engine for a domain (`*`, `.com`) that an app pinned at an ordinary origin already runs under moves nothing, and neither does a front's
 * decision for the host expiring. Only the person moving a resolver of the name's own domain above or below the engine does.
 * A reader that has to follow what the front decided for a host, as the fetch road does, asks `answeredByVerifierNow`.
 */
export function servedByVerifier (url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && BUILTIN_ADDRESSES.namesOfTheVerifier(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Whether a fetch of `url` is answered by the verifier now: a host on the integration path that no front has decided an address or the
 * engine for (`ProtocolAddresses.servedByVerifier`), on the host's own road. A host the chain answered with an address is a third party's server, which the fetch
 * road checks as any other site's. It follows the table and the decisions as they are, so it keys nothing that must hold for the run.
 */
export function answeredByVerifierNow (url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && BUILTIN_ADDRESSES.servedByVerifier(parsed.hostname)
  } catch {
    return false
  }
}
