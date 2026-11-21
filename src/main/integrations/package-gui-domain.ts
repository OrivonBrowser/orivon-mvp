// What the package page asks of main: the package a name stands for (installed, or the catalogue entries that offer it), the install of one of those entries, and where the installed package's own page is drawn.
// The page is untrusted data, so every request is read against what main knows: an install is only of an address one of the catalogues offered for that very name, and the package whose page is drawn is the
// one the tab's own address names, never one the request names. No Electron: the drawing is `../integration-host/package-gui.ts`, which is handed in.
import { addableUrl } from '../../integrations/catalogue-feed.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { PackageGuiHost, PackageGuiReply } from '../integration-host/package-gui.js'
import { reportedRect } from '../integration-host/package-gui-place.js'
import type { OfferedCandidate } from './catalogue-service.js'
import type { InstallFromReply } from './install-entry-points.js'
import type { PackageCommands } from './package-commands.js'
import { isText, MAX_ADDRESS_LENGTH } from './request-fields.js'

export interface PackageGuiDomainDeps {
  readonly packages: PackageCommands
  /** The catalogue entries that offer the package `name`, from the feeds already read. */
  readonly candidatesFor: (name: string) => Promise<readonly OfferedCandidate[]>
  /** Opens the install question of the site at `address`. A person who declines has done nothing wrong, so that is `ok` too. */
  readonly installFrom: (address: string, caller: InternalCaller) => Promise<InstallFromReply | { readonly ok: false, readonly reason: 'unavailable' }>
  /** The name of the package the site at `origin` offers on this browser now, or undefined when it holds nothing here. */
  readonly nameHeldBy: (origin: string) => string | undefined
  /** Read at each call: the hosts are published after the pages start. Without it the page of a package cannot be drawn. */
  readonly gui: () => Pick<PackageGuiHost, 'place' | 'hide'> | undefined
}

export type PackageGuiInstallReply =
  /** `installed`: the name of the package the site holds after the question, which is the manifest's and may not be the one the person looked for; absent when the person declined. */
  | { readonly ok: true, readonly installed?: string }
  | { readonly ok: false, readonly reason: 'invalid-request' | 'private-session' | 'failed' | 'unavailable', readonly detail?: string }

export type PackagePlaceReply = PackageGuiReply | { readonly ok: false, readonly reason: 'invalid-request' | 'unavailable' }

export function packageGuiDomain (deps: PackageGuiDomainDeps): InternalDomain {
  async function install (name: unknown, address: unknown, caller: InternalCaller): Promise<PackageGuiInstallReply> {
    if (typeof name !== 'string' || !isText(address, MAX_ADDRESS_LENGTH)) return { ok: false, reason: 'invalid-request' }
    // The entry is found again here, from the catalogues, so a page can only ask for what the person was shown for this name.
    const offered = (await deps.candidatesFor(name)).find((candidate) => candidate.entry.address === address)
    const url = offered === undefined ? undefined : addableUrl(offered.entry.address)
    if (url === undefined) return { ok: false, reason: 'invalid-request' }
    const reply = await deps.installFrom(url, caller)
    if (!reply.ok) return reply
    const origin = originFromUrl(url)
    const installed = origin === null ? undefined : deps.nameHeldBy(origin)
    return installed === undefined ? { ok: true } : { ok: true, installed }
  }

  async function place (rect: unknown, caller: InternalCaller): Promise<PackagePlaceReply> {
    const gui = deps.gui()
    if (gui === undefined) return { ok: false, reason: 'unavailable' }
    const wanted = reportedRect(rect)
    if (wanted === undefined) return { ok: false, reason: 'invalid-request' }
    return await gui.place(caller.contents, wanted)
  }

  return {
    pages: ['package-gui'],
    handle: async (command, caller) => {
      if (typeof command !== 'object' || command === null) return undefined
      const request = command as Record<string, unknown>
      switch (request.type) {
        case 'find': return await deps.packages.handle({ type: 'findPackage', name: request.name })
        case 'install': return await install(request.name, request.address, caller)
        case 'place': return await place(request.rect, caller)
        case 'hide': deps.gui()?.hide(caller.contents); return { ok: true }
        default: return undefined
      }
    }
  }
}
