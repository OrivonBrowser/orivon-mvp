// Which addresses open as a name, and which name: the rule the web-request handler (./gateway-redirect.ts) and every tab hook share.
// Durable: no `electron`, so session restore may use it.
import { isDevEthName } from '../dev/eth-resolver.js'
import { verifierServesName } from '../verifier/verifier-access.js'
import { gatewayTarget } from './gateway-address.js'
import { GATEWAY_TABLE } from './gateway-table.js'

/** The setting that turns the redirect on. */
export const GATEWAY_SETTING = 'web3.ethGatewayRedirect'

export interface GatewaySettings {
  get: (key: typeof GATEWAY_SETTING) => boolean
}

/**
 * The address of the name `url` opens as, or undefined when it opens as it is: no settings yet, the setting off, no gateway in force names it, or
 * a name the verifier cannot load now (`serves`). `isDevName` says which names load over plain http, as developer mode serves them.
 */
export function gatewayRedirectFor (settings: GatewaySettings | undefined, url: string, serves: (name: string) => boolean = verifierServesName, isDevName: (name: string) => boolean = isDevEthName): string | undefined {
  if (settings?.get(GATEWAY_SETTING) !== true) return undefined
  const target = gatewayTarget(url, GATEWAY_TABLE.list(), isDevName)
  if (target === undefined) return undefined
  return serves(new URL(target).hostname) ? target : undefined
}

/** `entries` with each gateway address replaced by the name's address it opens as, for a back and forward list given to a tab whose view was built for the mapped address: such a view may sit in a session no web-request handler covers. */
export function gatewayEntries<T extends { readonly url: string }> (settings: GatewaySettings | undefined, entries: ReadonlyArray<T>, serves: (name: string) => boolean = verifierServesName): T[] {
  return entries.map((entry) => {
    const target = gatewayRedirectFor(settings, entry.url, serves)
    return target === undefined ? entry : { ...entry, url: target }
  })
}
