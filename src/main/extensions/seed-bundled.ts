// Installs the extensions that ship with Orivon into a profile that has never installed one, and puts one back when the person
// asks for it. A profile that ran before is never seeded, so an extension the person removed stays removed until they ask.
import { readFile } from 'node:fs/promises'
import { bundledExtensions } from '../default-profile/default-profile.js'
import { verifyCrx3 } from './crx.js'
import { installBundled, type InstallContext, type InstallOutcome } from './install-runner.js'

/** One extension that fails to install is logged and the rest still go in: the browser starts either way. */
export async function seedBundledExtensions (install: InstallContext, dir: string): Promise<void> {
  const log = (problem: string): void => { console.error(`[extensions] bundled: ${problem}`) }
  for (const extension of await bundledExtensions(dir, log)) {
    try {
      const outcome = await installBundled(install, extension.path, { pinned: extension.pinned })
      if (!outcome.installed) log(`${extension.name} was not installed: ${outcome.reason}`)
    } catch (error) {
      log(`${extension.name} was not installed: ${String(error)}`)
    }
  }
}

/** The id of the extension a packed file holds, or undefined when the file cannot be read or is not an extension. */
async function idOfPacked (path: string): Promise<string | undefined> {
  try {
    return verifyCrx3(await readFile(path), { requirePublisherProof: false }).id
  } catch {
    return undefined
  }
}

/**
 * Installs the extension this build ships with the id `extensionId` from the same signed file a new profile gets, with no question:
 * the person pressed to have it back, so there is nobody else to ask. Never throws.
 */
export async function restoreBundledExtension (install: InstallContext, dir: string, extensionId: string): Promise<InstallOutcome> {
  const log = (problem: string): void => { console.error(`[extensions] bundled: ${problem}`) }
  for (const extension of await bundledExtensions(dir, log)) {
    if (await idOfPacked(extension.path) !== extensionId) continue
    try {
      return await installBundled(install, extension.path, { pinned: extension.pinned })
    } catch (error) {
      return { installed: false, reason: String(error) }
    }
  }
  return { installed: false, reason: 'the build does not ship that extension' }
}

/** The part of the extensions subsystem `turnOnBundledExtension` works through. */
export interface BundledExtensionControl {
  readonly list: () => readonly { readonly id: string }[]
  readonly setEnabled: (id: string, enabled: boolean) => Promise<void>
  readonly restoreBundled: (id: string) => Promise<InstallOutcome>
}

const turningOn = new Map<string, Promise<boolean>>()

/** Turns on a shipped extension: loads it when it is installed and off, installs it again when the person removed it. Answers whether it is on. A second call for the same extension joins the first. */
export function turnOnBundledExtension (control: BundledExtensionControl, extensionId: string): Promise<boolean> {
  const running = turningOn.get(extensionId)
  if (running !== undefined) return running
  const started = turnOn(control, extensionId).finally(() => { turningOn.delete(extensionId) })
  turningOn.set(extensionId, started)
  return started
}

async function turnOn (control: BundledExtensionControl, extensionId: string): Promise<boolean> {
  if (control.list().some((extension) => extension.id === extensionId)) {
    await control.setEnabled(extensionId, true)
    return true
  }
  const outcome = await control.restoreBundled(extensionId)
  if (!outcome.installed) console.error(`[extensions] bundled: ${extensionId} was not installed again: ${outcome.reason}`)
  return outcome.installed
}
