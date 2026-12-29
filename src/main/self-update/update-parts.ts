// The automatic update's two working parts, made for this process: the reader of signed releases and the installer of
// this copy. A run from source has an installer that says it cannot, and a test build may stand a recording one in.
import type { App } from 'electron'
import { join } from 'node:path'
import { systemIsEnding, whenPagesAllow } from '../shell/closing/quit-gate.js'
import type { ReleaseReader, UpdateInstaller } from './auto-update-types.js'
import { runningFacts } from './install/at-start.js'
import { createInstaller } from './install/installer.js'
import { createBrowserReleaseReader } from './release-reader-runner.js'
import { testUpdateInstaller } from './update-test-seam.js'

export interface UpdateParts {
  readonly reader: ReleaseReader
  readonly installer: UpdateInstaller
}

export interface UpdatePartsOptions {
  readonly app: App
  /** The folder every profile and private session of this install shares. */
  readonly registryDir: string
  /** Whether the person lets Orivon install updates, read now. */
  readonly installEnabled: () => boolean
  readonly log: (line: string) => void
}

function sourceInstaller (registryDir: string): UpdateInstaller {
  return {
    ability: async () => ({ ok: false, reason: 'source', words: 'This copy runs from the source, so it does not update itself.' }),
    downloadDir: join(registryDir, 'updates', 'download'),
    claim: () => null,
    prepare: async () => { throw new Error('a run from source installs no update') },
    ready: () => null,
    discard: async () => {},
    othersOpen: () => false,
    restartNow: () => {}
  }
}

function realInstaller ({ app, registryDir, installEnabled, log }: UpdatePartsOptions): UpdateInstaller {
  if (!app.isPackaged) return sourceInstaller(registryDir)
  return createInstaller({
    app,
    facts: runningFacts(app.isPackaged),
    argv: process.argv,
    registryDir,
    profileDir: app.getPath('userData'),
    installEnabled,
    systemEnding: systemIsEnding,
    whenPagesAllow,
    log
  })
}

export function createUpdateParts (options: UpdatePartsOptions): UpdateParts {
  return {
    reader: createBrowserReleaseReader(options.log),
    installer: testUpdateInstaller(options.app.getPath('userData')) ?? realInstaller(options)
  }
}
