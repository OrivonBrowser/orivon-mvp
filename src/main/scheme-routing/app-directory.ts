// Which apps may take a link of a scheme: an app the broker has loaded this session that holds a grant now and either lists
// the scheme in its manifest's `protocols` (d-0596) or is an integration the person installed that declares it. Declaring a
// scheme is a request, never a claim: an app with no grant, or one that did not list the scheme, is never offered and never
// handed a link.
import type { Broker } from '../../broker/broker-contracts.js'
import { isHandableScheme, type AppLinkOption } from '../sessions/external-links.js'

export type DirectoryBroker = { readonly app: Pick<Broker['app'], 'registeredOriginsSync' | 'hasGrantsSync' | 'manifest'> }

export interface AppDirectory {
  /** Every app that may take `scheme`, in the order the broker loaded them. */
  appsFor: (scheme: string) => Promise<readonly AppLinkOption[]>
  /** The app at `origin` when it may take `scheme`. */
  appAt: (origin: string, scheme: string) => Promise<AppLinkOption | undefined>
}

/** `declared` names the integrations the person installed that declare a scheme, with the names their declarations carry. */
export function createAppDirectory (broker: () => DirectoryBroker | undefined, declared: (scheme: string) => readonly AppLinkOption[] = () => []): AppDirectory {
  async function appAt (origin: string, scheme: string): Promise<AppLinkOption | undefined> {
    const live = broker()
    if (live === undefined || !isHandableScheme(scheme) || !live.app.hasGrantsSync(origin)) return undefined
    try {
      const manifest = await live.app.manifest(origin)
      if (manifest.capabilities.protocols?.includes(scheme) === true) return { origin, name: manifest.name }
    } catch {
      // The manifest is not readable: an installed declaration may still say it.
    }
    return declared(scheme).find((handler) => handler.origin === origin)
  }
  return {
    appAt,
    async appsFor (scheme) {
      const origins = [...new Set([...(broker()?.app.registeredOriginsSync() ?? []), ...declared(scheme).map((handler) => handler.origin)])]
      const found = await Promise.all(origins.map(async (origin) => await appAt(origin, scheme)))
      return found.filter((app): app is AppLinkOption => app !== undefined)
    }
  }
}
