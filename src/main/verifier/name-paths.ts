// What the verifier host is told of the name router: the sets of top-level domains on each path, the ways the resolvers write their names, and the domains found for a proxy, in the config of a host that starts
// and in a `name-paths` message at every change while it runs. The host has no tab route, so it never looks a name up under a found domain; it is told them whatever
// their state, since a domain switched off is no more the host's to look up.

import { namespaceOf } from '../../protocols/found-domains.js'
import type { FoundDomain } from '../../protocols/found-domains.js'
import type { NameRouter } from '../../protocols/name-router.js'
import type { NamePaths, ToHost } from '../../protocols/verifier-host/protocol.js'
import type { FormSource, FoundSource } from './name-router-feed.js'

type Paths = Pick<NameRouter, 'integrationDomains' | 'engineDomains' | 'otherPath'>

/** The domains of `found` without their dots, as the router's own sets are. */
const labelsOf = (found: readonly FoundDomain[]): readonly string[] => found.flatMap((entry) => {
  const domain = namespaceOf(entry.domain)
  return domain === undefined ? [] : [domain.slice(1)]
})

export const namePathsOf = (router: Paths, found?: Pick<FoundSource, 'list'>, forms?: Pick<FormSource, 'list'>): NamePaths => {
  const written = forms?.list() ?? []
  return { integration: router.integrationDomains(), engine: router.engineDomains(), other: router.otherPath(), found: labelsOf(found?.list() ?? []), ...(written.length > 0 && { forms: written }) }
}

/**
 * Tells the running host the new paths at each change of `router`, of the record of found domains `found` and of the forms of names `forms`; says nothing when none runs, whose next start is given them
 * in its config, and nothing when the paths are the ones last sent. Returns how to stop.
 */
export function followNamePaths (router: Paths & Pick<NameRouter, 'onChange'>, send: (message: ToHost) => void, found?: FoundSource, forms?: FormSource): () => void {
  let last = ''
  const tell = (): void => {
    const paths = namePathsOf(router, found, forms)
    const text = JSON.stringify(paths)
    if (text === last) return
    last = text
    send({ type: 'name-paths', paths })
  }
  const stops = [router.onChange(tell), ...found === undefined ? [] : [found.onChange(tell)], ...forms === undefined ? [] : [forms.onChange(tell)]]
  return () => { for (const stop of stops) stop() }
}
