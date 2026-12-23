// The picture an integration of the build's own packages is drawn with once it is installed, read from the files the build carries: for a window that offers what those packages declare and holds
// none of them (a private window with no profile behind it).
import type { Integration } from '../../contracts/index.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { vetIcon } from '../integrations/icon-vetting.js'
import { originOf } from '../integrations/install-entry-points.js'
import type { ListedSite } from './listed.js'
import { checkSnapshot } from './snapshot.js'

/** Reads the icon `declaration` names, from the first of `packets` that lists it; undefined when it names none, no packet lists it or the file is no picture the browser draws. */
export function listedIconOf (packets: readonly ListedSite[]): (declaration: Integration) => Promise<string | undefined> {
  return async (declaration) => {
    const { id, icon } = declaration
    const listed = packets.find((each) => each.declarations?.some((one) => one.id === id && one.icon === icon) === true)
    if (icon === undefined || listed?.read === undefined) return undefined
    const path = entryCanonicalPath(originOf(listed.site), icon)
    const bytes = path === null ? undefined : (await checkSnapshot(listed.site, await listed.read())).get(path)
    const verdict = bytes === undefined ? undefined : vetIcon(bytes)
    return verdict?.ok === true ? verdict.url : undefined
  }
}
