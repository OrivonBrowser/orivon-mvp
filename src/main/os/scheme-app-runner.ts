// The scheme-app domain wired to the real machine: the default-browser host, the registry's rows, the claims the address table holds and the program the
// system hands a scheme's links to. Nothing here registers anything: the registration is made only when the person presses the control of a row.
import { app } from 'electron'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { setSchemeAppsReader } from '../diagnostics/scheme-apps-hook.js'
import { readSystemApps, holderWords } from '../integrations/scheme-holder.js'
import { isOpenedFromOutside } from '../launch/orivon-link.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { defaultBrowserHost } from './default-browser-runner.js'
import { countSchemeApps } from './scheme-app.js'
import { schemeAppDomain } from './scheme-app-domain.js'
import { systemLinkAppsOf } from './system-link-apps.js'

export function schemeAppDomainFor (isPrivate: boolean, entries: () => readonly IntegrationEntry[]): InternalDomain {
  const systemApp = systemLinkAppsOf(app)
  setSchemeAppsReader(async () => isPrivate ? 0 : await countSchemeApps(defaultBrowserHost, BUILTIN_ADDRESSES.claimedSchemes().map((claim) => claim.scheme).filter(isOpenedFromOutside)))
  return schemeAppDomain({
    host: defaultBrowserHost,
    isPrivate,
    entries,
    served: isOpenedFromOutside,
    holder: async (scheme) => {
      const name = (await readSystemApps(systemApp, [scheme])).get(scheme)
      return name === undefined ? undefined : holderWords({ kind: 'system', name })
    },
    wait: async (ms) => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }
  })
}
