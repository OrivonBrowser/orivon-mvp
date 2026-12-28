// What the specs that need a model connection share: a connection made on the AI models package's page (the browser's own connections are gone), placed first among the rows that answer `LLM_0_1`.
import type { ElectronApplication } from 'playwright'
import { addConnection as addOnPage, connectionsPage, placePackageFirst } from '../../src/packages/models/e2e/models-package-support.js'
import type { Added } from '../../src/packages/models/e2e/models-package-support.js'
import type { ConnectionRow } from '../../src/packages/models/gui-wire.js'

export { FIXTURE_KEY, KEYRING_ENV } from '../../src/packages/models/e2e/models-package-support.js'

/** Adds a connection on the package's page and returns its row; throws when it is refused. */
export async function addConnection (app: ElectronApplication, input: Added): Promise<ConnectionRow> {
  return await addOnPage(app, await connectionsPage(app), input)
}

/** Puts the package's row first among the rows that answer `LLM_0_1`, so its connections answer. */
export const placeFirst = async (app: ElectronApplication): Promise<void> => { await placePackageFirst(app) }
