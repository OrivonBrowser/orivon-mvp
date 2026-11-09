// The icons the Integrations page and the install question draw beside an installed integration's name. Each is read from
// the site's files, vetted (`icon-vetting.ts`) and handed on as a `data:` URL, so the renderer is never given a path, an
// address or a file. An icon that fails, or would stand in for a built-in, is left out and the letter tile is drawn.
import { INTEGRATION_LIMITS } from '../../contracts/index.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { MARK_IDS } from './builtins/marks.js'
import { type BuiltInNames, builtInNamesOf, takesBuiltInPlace, vetIcon } from './icon-vetting.js'
import type { IconVerdict } from './icon-vetting.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'

/** How many files' verdicts are kept: the page asks again at every change of the registry. */
const KEPT = 64

export interface InstalledIcons {
  /** The URL to draw beside each installed integration of `entries` that names a good icon, by id. The files read are the ones pinned for the offering site. */
  readonly urlsFor: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  /** The URL to draw beside `declaration` in the question that offers it, from the files just fetched; undefined when it names none or the file fails. */
  readonly fromFetched: (bundle: FetchedBundle, declaration: Integration, entries: readonly IntegrationEntry[]) => Promise<string | undefined>
}

export function createInstalledIcons (bundles: Pick<IntegrationBundles, 'pinnedHash' | 'readFile' | 'readFetched'>): InstalledIcons {
  const verdicts = new Map<string, Promise<IconVerdict | undefined>>()

  /** Reads and vets once for each file of each pinned tree. A file that could not be read is asked again next time. */
  const pinned = async (origin: string, path: string): Promise<IconVerdict | undefined> => {
    const tree = await bundles.pinnedHash(origin)
    if (tree === undefined) return undefined
    const key = `${origin}\n${tree}\n${path}`
    const known = verdicts.get(key)
    if (known !== undefined) return await known
    const reading = bundles.readFile(origin, path, INTEGRATION_LIMITS.iconBytes).then((bytes) => bytes === undefined ? undefined : vetIcon(bytes)).catch(() => undefined)
    verdicts.set(key, reading)
    if (verdicts.size > KEPT) verdicts.delete(verdicts.keys().next().value as string)
    const verdict = await reading
    if (verdict === undefined) verdicts.delete(key)
    return verdict
  }

  const namesOf = (entries: readonly IntegrationEntry[]): BuiltInNames => builtInNamesOf(entries.filter((entry) => entry.builtIn), MARK_IDS)
  const drawn = (verdict: IconVerdict | undefined, name: string, builtIns: BuiltInNames): string | undefined =>
    verdict?.ok === true && !takesBuiltInPlace(name, verdict.digest, builtIns) ? verdict.url : undefined

  return {
    urlsFor: async (entries) => {
      const wanted = new Map<string, { readonly origin: string, readonly path: string, readonly name: string }>()
      for (const { id, builtIn, origin, declaration, name } of entries) {
        if (!builtIn && origin !== undefined && declaration?.icon !== undefined && !wanted.has(id)) wanted.set(id, { origin, path: declaration.icon, name })
      }
      if (wanted.size === 0) return new Map()
      const builtIns = namesOf(entries)
      const urls = await Promise.all([...wanted].map(async ([id, { origin, path, name }]) => [id, drawn(await pinned(origin, path), name, builtIns)] as const))
      return new Map(urls.flatMap(([id, url]) => url === undefined ? [] : [[id, url] as const]))
    },
    fromFetched: async (bundle, declaration, entries) => {
      if (declaration.icon === undefined) return undefined
      const bytes = await bundles.readFetched(bundle, declaration.icon, INTEGRATION_LIMITS.iconBytes).catch(() => undefined)
      return bytes === undefined ? undefined : drawn(vetIcon(bytes), declaration.name, namesOf(entries))
    }
  }
}
