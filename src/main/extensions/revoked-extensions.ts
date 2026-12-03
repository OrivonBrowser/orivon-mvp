// What a revocation list does to the extensions installed: one a Web3site carries, or a package of this build carries in its own files, is switched
// off when the list names its file or its carrier, and stays off while it does. The list names nothing else of an extension, because a copy from the
// store, a file or a folder has no carrier that offers it and no hash a declaration pinned. Nothing here reads a file or the clock.
import type { RevocationSubject } from '../../integrations/revocations.js'
import { builtinPackageNamed } from '../integrations/builtins/packages.js'
import type { ExtensionSource, InstalledExtension } from './registry.js'

/** Why a list names a subject, or undefined when it does not: `IntegrationsService.revocationFor`. */
export type ReasonFor = (subject: RevocationSubject) => string | undefined

/** The origin and the file's hash a copy was added with, or undefined for a copy nothing carries: the site of a Web3site's copy, the package's own origin for a copy a package of this build carries. */
export function carrierOf (source: ExtensionSource): { readonly origin: string, readonly hash: string } | undefined {
  if (source.kind === 'site') return { origin: source.origin, hash: source.hash }
  if (source.kind !== 'bundled' || source.package === undefined || source.hash === undefined) return undefined
  const origin = builtinPackageNamed(source.package)?.origin
  return origin === undefined ? undefined : { origin, hash: source.hash }
}

/** Why Orivon turned this extension off, or undefined when the list does not name it. */
export function revocationOfExtension (reasonFor: ReasonFor, extension: Pick<InstalledExtension, 'source'>): string | undefined {
  const carrier = carrierOf(extension.source)
  return carrier === undefined ? undefined : reasonFor({ origin: carrier.origin, hashes: [carrier.hash], codes: [] })
}

export interface TurnOffRevokedDeps {
  readonly list: () => readonly InstalledExtension[]
  readonly reasonFor: ReasonFor
  /** Switches the extension off the way its own switch does, which keeps it off across a start. */
  readonly turnOff: (id: string) => Promise<void>
  readonly log?: (line: string) => void
}

/** Switches off every enabled extension the list names, one at a time. Answers their ids, and never throws: one that cannot be switched off is logged and the rest still are. */
export async function turnOffRevokedExtensions (deps: TurnOffRevokedDeps): Promise<readonly string[]> {
  const log = deps.log ?? ((line: string) => { console.warn(line) })
  const off: string[] = []
  for (const extension of deps.list()) {
    const reason = extension.enabled ? revocationOfExtension(deps.reasonFor, extension) : undefined
    if (reason === undefined) continue
    try {
      await deps.turnOff(extension.id)
      off.push(extension.id)
      log(`[extensions] ${extension.id} was turned off by Orivon: ${reason}`)
    } catch (error) {
      log(`[extensions] ${extension.id} is named by the revocation list (${reason}) and could not be turned off: ${String(error)}`)
    }
  }
  return off
}
