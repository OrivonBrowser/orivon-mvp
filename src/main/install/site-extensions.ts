// The extensions a site carries, as the install of a site's integrations reaches them: the extension subsystem's own calls
// (`../extensions/install-site-runner.ts`) over the registry of installed extensions, in the shape `../integrations/carried-extensions.ts`
// asks for. Plain TypeScript over types; it imports nothing of Electron.
import type { DialogCaller } from '../consent/request-grant.js'
import type { ExtensionsApi } from '../extensions/extensions-subsystem.js'
import type { CarriedUpdate, HeldCarried, SiteExtensions } from '../integrations/carried-extensions.js'

type Api = Pick<ExtensionsApi, 'list' | 'installFromSite' | 'updateFromSite' | 'recordSiteCheck'>

/** The tab the question is drawn in: the extension subsystem draws its question in the panel of the tab it is handed. */
function whereOf (caller: DialogCaller | undefined): { readonly contents: object } | undefined {
  const contents = caller?.contents?.()
  return typeof contents === 'object' && contents !== null ? { contents } : undefined
}

export function siteExtensionsOf (extensions: Api): SiteExtensions {
  return {
    installed: () => extensions.list().flatMap((entry): HeldCarried[] => {
      if (entry.source.kind !== 'site') return []
      const { origin, declarationId, hash } = entry.source
      const updater = entry.updater.kind === 'site' ? entry.updater : undefined
      return [{ id: entry.id, name: entry.name, origin, declarationId, hash, ...(updater?.declinedHash === undefined ? {} : { declinedHash: updater.declinedHash }), ...(updater?.refusedHash === undefined ? {} : { refusedHash: updater.refusedHash }), ...(updater?.publisher === undefined ? {} : { publisher: updater.publisher }) }]
    }),
    install: async (file, caller) => {
      const outcome = await extensions.installFromSite(file, whereOf(caller))
      return outcome.installed ? { installed: true } : { installed: false, declined: outcome.declined, reason: outcome.reason }
    },
    update: async (file, caller): Promise<CarriedUpdate> => {
      const outcome = await extensions.updateFromSite(file, whereOf(caller))
      return outcome.kind === 'updated' ? { kind: 'updated', name: outcome.name, from: outcome.from, to: outcome.to, asked: outcome.asked } : outcome
    },
    checked: async (id, result, outcome) => { await extensions.recordSiteCheck(id, result, outcome) }
  }
}
