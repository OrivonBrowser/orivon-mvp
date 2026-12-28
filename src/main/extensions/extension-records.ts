// What Orivon keeps about an installed extension outside its folder and the registry file: the person's choices, the
// standards granted to it and its row in the registry of integrations. Written with an install, let go with the extension.
import { readExtensionFacts } from './extensions-view-runner.js'
import type { InstallContext } from './install-runner.js'
import type { InstalledExtension } from './registry.js'
import { carrierOf } from './revoked-extensions.js'

/** What the question named is what the extension now holds; a version that asks for fewer codes holds fewer. */
export async function recordExtension (ctx: InstallContext, entry: InstalledExtension, name: string, codes: readonly string[], asked: boolean): Promise<void> {
  ctx.codeGrants?.record(entry.id, codes, { asked })
  if (ctx.entries === undefined) return
  const { resolvedName } = await readExtensionFacts(entry)
  const carrier = carrierOf(entry.source)
  ctx.entries.record({ id: entry.id, name: resolvedName === '' ? name : resolvedName, installedAt: entry.installedAt, codes, ...(carrier === undefined ? {} : { carrier }) })
  if (!entry.enabled) ctx.entries.setEnabled(entry.id, false)
}

/** The id is gone: its extension was removed, or its folder now carries a manifest `key` that names another. */
export async function forgetExtension (ctx: InstallContext, id: string): Promise<void> {
  ctx.prefs?.forget(id)
  ctx.codeGrants?.forget(id)
  // The slot keeps its key, so a reinstall gets this id again: what the extension kept in a node goes with the grants, or the reinstall would read it back.
  await ctx.codeGrants?.forgetKept(id)
  ctx.entries?.forget(id)
}
