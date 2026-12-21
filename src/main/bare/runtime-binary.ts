// The Bare runtime of this system, as the rest of main asks for it: the one program Orivon starts a Pear desktop app's
// worker with. The pin is compiled into the app from resources/bare-runtime/bare-runtime.json (the same way a local
// node's files are pinned), and the file is checked against it every time it is asked for, so a file that is missing
// or altered is refused with the reason before a process is started. runtime-pin.ts holds the checks.

import { app } from 'electron'
import pin from '../../../resources/bare-runtime/bare-runtime.json'
import { isStoreInstall } from '../os/windows-store.js'
import { checkRuntime, pinnedVersion, statusOf } from './runtime-pin.js'
import type { BareRuntime, BareRuntimePin, BareRuntimeStatus, BareRuntimeWhere } from './runtime-pin.js'

export type { BareRuntime, BareRuntimeStatus }

const PIN: BareRuntimePin = pin

const here = (): BareRuntimeWhere => ({
  platform: process.platform,
  arch: process.arch,
  storeInstall: isStoreInstall(),
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  sourceRoot: app.getAppPath()
})

/** Verifies the pinned file's size and SHA-256 before every start: an unchecked file never reaches a spawn. */
export async function resolveBareRuntime (): Promise<BareRuntime> {
  return (await checkRuntime(PIN, here())).result
}

/** The pinned runtime's version, known without touching the disk, for `orivon.bare.versions`; null where this system has none pinned. */
export function bareRuntimeVersion (): string | null {
  return pinnedVersion(PIN, { platform: process.platform, arch: process.arch })
}

/** Where the runtime stands, for the report: checked now, so a file altered since the last start shows. */
export async function bareRuntimeStatus (): Promise<BareRuntimeStatus> {
  return statusOf(PIN, await checkRuntime(PIN, here()))
}
