// Which apps may take a link of a scheme. An app the broker has loaded this session that holds a grant now and lists the
// scheme in its manifest's `protocols` (d-0596); or an integration the person installed that declares it, which needs no
// grant: the install question named the scheme, so installing the row was the consent. A site's row covers its own schemes
// and no others, and the manifest's list is still a request that only a grant turns into an offer. An app that did not list
// the scheme, or a site whose row is off, is never offered and never handed a link.
import type { Broker } from '../../broker/broker-contracts.js'
import { isHandableScheme, type AppLinkOption } from '../sessions/external-links.js'

export type DirectoryBroker = { readonly app: Pick<Broker['app'], 'registeredOriginsSync' | 'hasGrantsSync' | 'manifest'> }

export interface AppDirectory {
  /** Every app that may take `scheme`, in the order the broker loaded them. */
  appsFor: (scheme: string) => Promise<readonly AppLinkOption[]>
  /** The app at `origin` when it may take `scheme`. */
  appAt: (origin: string, scheme: string) => Promise<AppLinkOption | undefined>
  /** Whether an installed row of the site at `origin` names `scheme` (any scheme with none): what lets the control channel reach it without a grant. */
  declares: (origin: string, scheme?: string) => boolean
}

/**
 * `declared` names the integrations the person installed that declare a scheme, with the names their declarations carry;
 * `declaresAny` says whether the site at an origin holds a row of any scheme.
 */
export function createAppDirectory (
  broker: () => DirectoryBroker | undefined,
  declared: (scheme: string) => readonly AppLinkOption[] = () => [],
  declaresAny: (origin: string) => boolean = () => false
): AppDirectory {
  const installedAt = (origin: string, scheme: string): AppLinkOption | undefined => declared(scheme).find((handler) => handler.origin === origin)

  async function appAt (origin: string, scheme: string): Promise<AppLinkOption | undefined> {
    const live = broker()
    if (live === undefined || !isHandableScheme(scheme)) return undefined
    if (live.app.hasGrantsSync(origin)) {
      try {
        const manifest = await live.app.manifest(origin)
        if (manifest.capabilities.protocols?.includes(scheme) === true) return { origin, name: manifest.name }
      } catch {
        // The manifest is not readable: an installed declaration may still say it.
      }
    }
    return installedAt(origin, scheme)
  }
  return {
    appAt,
    async appsFor (scheme) {
      const origins = [...new Set([...(broker()?.app.registeredOriginsSync() ?? []), ...declared(scheme).map((handler) => handler.origin)])]
      const found = await Promise.all(origins.map(async (origin) => await appAt(origin, scheme)))
      return found.filter((app): app is AppLinkOption => app !== undefined)
    },
    declares: (origin, scheme) => scheme === undefined ? declaresAny(origin) : isHandableScheme(scheme) && installedAt(origin, scheme) !== undefined
  }
}
