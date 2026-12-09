// The icons the Integrations page and the install question draw beside an installed integration's name. Each is read from
// the site's files, vetted (`icon-vetting.ts`) and handed on as a `data:` URL, so the renderer is never given a path, an
// address or a file. An icon that fails, or would stand in for a built-in, is left out and the letter tile is drawn, except the icon of a package the
// build's own list pairs with the origin that offers it: that origin is the one the build was made with, so its icon is the one the package carries.
import { INTEGRATION_LIMITS, PACKAGE_LIMITS } from '../../contracts/index.js'
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { type BuiltInNames, builtInNamesOf, shippedMarkWords, takesBuiltInPlace, vetIcon } from './icon-vetting.js'
import type { IconVerdict, ShippedLook } from './icon-vetting.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { PackageNames } from './package-names.js'

/** How many files' verdicts are kept: the page asks again at every change of the registry. */
const KEPT = 64

/** The picture a package names: the path in the files its origin pinned, and the name it is drawn beside. */
export interface PackagePicture {
  readonly origin: string
  readonly title: string
  readonly path: string
}

/**
 * `rows` and the built-in rows among `all`, once each. The marks and names the built-in rows hold are the words an icon is vetted against, so a caller that asks for the
 * icons of some rows hands those in beside them, whatever it asks for.
 */
export const withBuiltInRows = (rows: readonly IntegrationEntry[], all: readonly IntegrationEntry[]): readonly IntegrationEntry[] => {
  const shown = new Set(rows.map((row) => row.id))
  return [...rows, ...all.filter((row) => row.builtIn && !shown.has(row.id))]
}

export interface InstalledIcons {
  /** The URL to draw beside each installed integration of `entries` that names a good icon, by id. The files read are the ones pinned for the offering site. */
  readonly urlsFor: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  /**
   * The URL to draw on the card of each package whose manifest names a picture, by the origin that offers it. The file is read from the files pinned for the origin and vetted
   * as an icon is, with the larger size a picture may have, and refused beside the name of a built-in as an icon is: `title` is the name the package shows.
   */
  readonly picturesFor: (pictures: readonly PackagePicture[], entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  /**
   * The URL to draw beside `declaration` in the question that offers it, from the files just fetched; undefined when it names none or the file fails. `offered` is the package
   * name and origin the question is about, which the record of names does not hold yet.
   */
  readonly fromFetched: (bundle: FetchedBundle, declaration: Integration, entries: readonly IntegrationEntry[], offered?: { readonly origin: string, readonly name: string }) => Promise<string | undefined>
  /** The URL to draw on the sheet that offers a package, from the picture its manifest names in the files just fetched; vetted as a card's picture is, and refused beside the name of a built-in. */
  readonly pictureFromFetched: (bundle: FetchedBundle, path: string, title: string, entries: readonly IntegrationEntry[]) => Promise<string | undefined>
}

/**
 * `names` is how the build's list is read: a package it pairs with its origin keeps the icon it carries, and every other icon is vetted against the built-ins' marks and names.
 * `shipped` is what the packages the build lists look like (their names and marks, read from the files the build carries): those are vetted against too, so a package that left core
 * is protected as the built-in it was, and a service the build ships a bundled mark for is a word no installed integration's name may hold beside an icon of its own. It never rejects.
 */
export function createInstalledIcons (bundles: Pick<IntegrationBundles, 'pinnedHash' | 'readFile' | 'readFetched'>, names?: Pick<PackageNames, 'of' | 'paired'>, shipped?: () => Promise<ShippedLook>): InstalledIcons {
  const verdicts = new Map<string, Promise<IconVerdict | undefined>>()

  /** Reads and vets once for each file of each pinned tree. A file that could not be read is asked again next time. */
  const pinned = async (origin: string, path: string, maxBytes: number = INTEGRATION_LIMITS.iconBytes): Promise<IconVerdict | undefined> => {
    const tree = await bundles.pinnedHash(origin)
    if (tree === undefined) return undefined
    const key = `${origin}\n${tree}\n${path}\n${String(maxBytes)}`
    const known = verdicts.get(key)
    if (known !== undefined) return await known
    const reading = bundles.readFile(origin, path, maxBytes).then((bytes) => bytes === undefined ? undefined : vetIcon(bytes, maxBytes)).catch(() => undefined)
    verdicts.set(key, reading)
    if (verdicts.size > KEPT) verdicts.delete(verdicts.keys().next().value as string)
    const verdict = await reading
    if (verdict === undefined) verdicts.delete(key)
    return verdict
  }

  const namesOf = async (entries: readonly IntegrationEntry[]): Promise<BuiltInNames> => {
    const look = await shipped?.()
    const builtIns = entries.filter((entry) => entry.builtIn)
    // The services and features whose marks the built-in rows show are words no installed integration may hold beside an icon of its own: each mark a row names stands for one. A library is a copy of a program the browser keeps, not a service the person reads a name for, so its mark is no word.
    const marked = builtIns.flatMap((entry) => entry.icon === undefined || entry.type === 'library' ? [] : [entry.icon])
    return builtInNamesOf(builtIns, [...new Set(marked), ...shippedMarkWords(look?.names ?? []), ...look?.words ?? []], look)
  }
  const listed = (origin: string, packageName: string | undefined): boolean => packageName !== undefined && names?.paired(packageName, origin) === true
  const drawn = (verdict: IconVerdict | undefined, name: string, builtIns: BuiltInNames, kept: boolean): string | undefined =>
    verdict?.ok === true && (kept || !takesBuiltInPlace(name, verdict.digest, builtIns)) ? verdict.url : undefined

  return {
    urlsFor: async (entries) => {
      const wanted = new Map<string, { readonly origin: string, readonly path: string, readonly name: string }>()
      for (const { id, builtIn, origin, declaration, name } of entries) {
        if (!builtIn && origin !== undefined && declaration?.icon !== undefined && !wanted.has(id)) wanted.set(id, { origin, path: declaration.icon, name })
      }
      if (wanted.size === 0) return new Map()
      const builtIns = await namesOf(entries)
      const urls = await Promise.all([...wanted].map(async ([id, { origin, path, name }]) => [id, drawn(await pinned(origin, path), name, builtIns, listed(origin, names?.of(origin)?.name))] as const))
      return new Map(urls.flatMap(([id, url]) => url === undefined ? [] : [[id, url] as const]))
    },
    picturesFor: async (pictures, entries) => {
      if (pictures.length === 0) return new Map()
      const builtIns = await namesOf(entries)
      const urls = await Promise.all(pictures.map(async ({ origin, title, path }) => [origin, drawn(await pinned(origin, path, PACKAGE_LIMITS.pictureBytes), title, builtIns, listed(origin, names?.of(origin)?.name))] as const))
      return new Map(urls.flatMap(([origin, url]) => url === undefined ? [] : [[origin, url] as const]))
    },
    fromFetched: async (bundle, declaration, entries, offered) => {
      if (declaration.icon === undefined) return undefined
      const bytes = await bundles.readFetched(bundle, declaration.icon, INTEGRATION_LIMITS.iconBytes).catch(() => undefined)
      return bytes === undefined ? undefined : drawn(vetIcon(bytes), declaration.name, await namesOf(entries), offered !== undefined && listed(offered.origin, offered.name))
    },
    pictureFromFetched: async (bundle, path, title, entries) => {
      const bytes = await bundles.readFetched(bundle, path, PACKAGE_LIMITS.pictureBytes).catch(() => undefined)
      return bytes === undefined ? undefined : drawn(vetIcon(bytes, PACKAGE_LIMITS.pictureBytes), title, await namesOf(entries), false)
    }
  }
}
