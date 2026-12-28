// Opens a gateway address (`<labels>.<host>` of a gateway in force) as the name it stands for, while the setting is on and the verifier can
// load that name: a tab's own address and everything a page loads. Tied to Electron through the web-request owner of each session a website
// runs in. This file is the web-request half; the tab hooks that map an address before a tab loads it use the same rule (./gateway-rule.ts).
import type { NameGateway } from '../../contracts/index.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import type { WebRequestHandlerHandle } from '../sessions/web-request-owner.js'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'
import { isGatewayAddress } from './gateway-address.js'
import { MappedRequests, mapsResourceType, withGatewayCors } from './gateway-embedded.js'
import { GATEWAY_SETTING, gatewayRedirectFor } from './gateway-rule.js'
import { GATEWAY_TABLE } from './gateway-table.js'

/** Before HTTPS-only (10), content settings (30) and extensions (1000+), so every later handler sees the name's address. */
const GATEWAY_ORDER = 5

const gatewayUrls = (gateways: readonly NameGateway[]): string[] => gateways.flatMap((gateway) => [`http://*.${gateway.host}/*`, `https://*.${gateway.host}/*`])

/** Where a mapped request lands: a host of a namespace a gateway serves, over https or, for a developer-mode name, http. */
const nameUrls = (gateways: readonly NameGateway[]): string[] => [...new Set(gateways.map((gateway) => gateway.namespace))].flatMap((namespace) => [`http://*${namespace}/*`, `https://*${namespace}/*`])

export const installNameGatewayRedirect: ShellInstaller = {
  name: 'name-gateway-redirect',
  install: (_app, services) => {
    const { settings } = services
    forEachWebsiteSession((website) => {
      const owner = webRequestOwnerFor(website)
      const moved = new MappedRequests()
      const register = (gateways: readonly NameGateway[]): WebRequestHandlerHandle => {
        // No `types` in the filter: the type list Electron takes has no `other`, and a page loads some files as that.
        const redirect = owner.onBeforeRequest(GATEWAY_ORDER, { urls: gatewayUrls(gateways) }, (url) => isGatewayAddress(url, gateways), (details, current) => {
          if (!mapsResourceType(details.resourceType)) return current
          const target = gatewayRedirectFor(settings, details.url)
          if (target === undefined) return current
          if (details.resourceType !== 'mainFrame') moved.add(details.id)
          return { redirectURL: target }
        })
        // A gateway answers every request with CORS headers, so a page reads what it fetched there; the verifier sends none, so the answer to a moved request gets them.
        const cors = owner.onHeadersReceived(GATEWAY_ORDER, { urls: nameUrls(gateways) }, () => true, (details, current) => {
          if (!moved.has(details.id)) return current
          if (details.statusCode < 300 || details.statusCode >= 400) moved.forget(details.id)
          return { ...current, responseHeaders: withGatewayCors(current.responseHeaders) }
        })
        return { remove: () => { redirect.remove(); cors.remove() } }
      }
      // The handler exists only while the setting is on and a gateway is in force, for the hosts in force: one more host, or one fewer, is another handler.
      let held: { readonly key: string, readonly handle: WebRequestHandlerHandle } | undefined
      const sync = (): void => {
        const gateways = settings.get(GATEWAY_SETTING) === true ? GATEWAY_TABLE.list() : []
        const key = JSON.stringify(gateways)
        if ((held?.key ?? '[]') === key) return
        held?.handle.remove()
        held = gateways.length === 0 ? undefined : { key, handle: register(gateways) }
      }
      sync()
      settings.onChange(() => { sync() })
      GATEWAY_TABLE.onChange(sync)
    })
  }
}
