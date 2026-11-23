// What an address must be before the browser reads a public page from it, in two steps. `writtenAddressRefusal` judges the address as written, before anything
// is asked or sent; `checkReach` then asks the address fence of the verifier host (`url-fence.ts`, which also judges the names a record points at) whether the
// name leads to a public address, and runs again for every redirect. They are kept apart because a caller answers their failures differently: an address that is
// wrong as written is the caller's own text at fault, and a name that does not resolve or resolves inside is told alike, so a caller cannot use the difference to
// learn which names exist on the person's network. The first judges no scheme, which is each reader's own rule; the second asks as for an https address unless it is told another.
import { canonicalAddress, classifyAddress, isPublicUnicast } from '../../../broker/policy/address.js'
import { isLocalhostName } from '../../../broker/policy/origin.js'
import { raceAbort } from '../../../loader/fetch/budget.js'
import { checkUrl, type FenceHost } from '../../../protocols/verifier-host/url-fence.js'

/** The longest address a read takes, a redirect's address included. */
export const MAX_ADDRESS_LENGTH = 2048

/** Why an address is refused as written. `not-public` covers this computer and a local network, by name or as a literal. */
export type WrittenRefusal = 'bad-address' | 'credentials' | 'port' | 'not-public'

/** The host of `url` as the fence names it: no brackets round an IPv6 address, no trailing dot. */
export const addressHostName = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')

/** The length of `url` without its fragment, which is never sent. */
function sentLength (url: URL): number {
  const sent = new URL(url.href)
  sent.hash = ''
  return sent.href.length
}

/**
 * Why `url` may not be read as it is written, or undefined: a user name or a password, an address longer than `MAX_ADDRESS_LENGTH`, a port not in `ports` (the
 * scheme's own default is the empty port, and always passes), no host, this computer by name, or a literal that is not a public unicast address or has no canonical
 * spelling to hand on (a zone id), which is this computer or a network behind it.
 */
export function writtenAddressRefusal (url: URL, ports: readonly string[]): WrittenRefusal | undefined {
  if (url.username !== '' || url.password !== '') return 'credentials'
  if (sentLength(url) > MAX_ADDRESS_LENGTH) return 'bad-address'
  if (url.port !== '' && !ports.includes(url.port)) return 'port'
  const name = addressHostName(url)
  if (name === '') return 'bad-address'
  if (isLocalhostName(name)) return 'not-public'
  if (classifyAddress(name) !== 'unparseable' && (!isPublicUnicast(name) || canonicalAddress(name) === null)) return 'not-public'
  return undefined
}

/** `inside`: the fence refused the name (it resolves to a non-public address, to none, or it only means something on a local network). `unresolved`: the lookup failed. */
export type ReachRefusal = 'inside' | 'unresolved'

export type Reach = { readonly ok: true } | { readonly ok: false, readonly refusal: ReachRefusal }

/**
 * Whether the name of `url` leads to a public address, `host` being the lookup the request will use. `ports` are those `url` may name beside the scheme's default. `scheme` is the one `url` is read over: https unless a caller names http.
 * With a `signal`, an abort ends the check at once as `unresolved`, whatever the lookup is doing: the resolvers behind `host` take no signal, so one that never answers is left to its own end and no longer holds the caller.
 */
export async function checkReach (url: URL, host: FenceHost, ports: readonly string[], scheme: 'https' | 'http' = 'https', signal?: AbortSignal): Promise<Reach> {
  if (signal?.aborted === true) return { ok: false, refusal: 'unresolved' }
  try {
    const checking = checkUrl(url.href, host, { scheme, ports })
    const check = signal === undefined ? await checking : await raceAbort(checking, signal, () => new Error('the check was ended'))
    return check.ok ? { ok: true } : { ok: false, refusal: 'inside' }
  } catch {
    return { ok: false, refusal: 'unresolved' }
  }
}
