// The three parts of an install runner that read a site: its manifest, its files and its icons. Here they are made over files already in hand (a packet's checked snapshot), so the runner
// reads, fetches, verifies and pins them through the loader's own path and reaches no network and no name. The first start's pre-install and the page of a package the build carries
// (`served.ts`) both use them, so a copy added from the build's files is the same copy either adds.
import { originFromUrl } from '../../broker/policy/origin.js'
import { fetchManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import { bundlesNamedBy, createIntegrationBundles } from '../integrations/integration-bundles.js'
import { createInstalledIcons } from '../integrations/installed-icons.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import { FILES_RESOLVER, filesFetch } from '../shipped-bundle/files-fetch.js'

/** What of an install's own deps the parts are made from. */
export type OverFilesBase = Pick<InstallRunDeps, 'loader' | 'now' | 'integrations' | 'packageNames'>

/**
 * The loader, the bundles and the icons of a runner that reads `origin` from `files` and no other site. `ownPackage`: the files are those of a package this build carries, held to its
 * pin before they came here, so the icon they give is the build's own and is drawn beside a name the build keeps.
 */
export function overFiles (base: OverFilesBase, userData: string, origin: string, files: ReadonlyMap<string, Uint8Array>, ownPackage: boolean): Pick<InstallRunDeps, 'loader' | 'bundles' | 'icons'> {
  const fetch = filesFetch(origin, files)
  const bundles = createIntegrationBundles({ userData, fetch, resolve: FILES_RESOLVER, now: base.now, named: () => bundlesNamedBy(base.integrations.grants) })
  return {
    loader: {
      ...(base.loader.pinFor === undefined ? {} : { pinFor: base.loader.pinFor }),
      readManifest: async (hintedUrl) => {
        if (originFromUrl(hintedUrl) !== origin) return { kind: 'unread', reason: `${hintedUrl} is not the site this snapshot holds` }
        const read = await fetchManifestAtRoot(fetch, FILES_RESOLVER, origin, undefined)
        return read.kind === 'app' ? { kind: 'app', canonicalOrigin: origin, manifest: read.manifest, bytes: read.bytes, content: undefined } : read
      }
    },
    bundles,
    icons: createInstalledIcons(bundles, () => ownPackage)
  }
}
