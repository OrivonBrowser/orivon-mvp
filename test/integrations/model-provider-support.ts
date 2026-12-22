// What the specs that need a model connection share: a connection made on the AI models package's page (the browser's own connections are gone), placed first among the rows that answer `LLM_0_1`, and
// the record of the model calls the browser keeps, read through the test build's hook.
import type { ElectronApplication } from 'playwright'
import { addConnection as addOnPage, connectionsPage, placePackageFirst } from '../../src/packages/models/e2e/models-package-support.js'
import type { Added } from '../../src/packages/models/e2e/models-package-support.js'
import type { ConnectionRow } from '../../src/packages/models/gui-wire.js'
import type { DevModelsHook } from '../../src/main/dev/dev-models.js'

export { FIXTURE_KEY, KEYRING_ENV } from '../../src/packages/models/e2e/models-package-support.js'

export async function hook<T> (app: ElectronApplication, method: keyof DevModelsHook): Promise<T> {
  return await app.evaluate(async (_electron, name) => {
    const found = (globalThis as unknown as { __orivonDevModels?: Record<string, () => unknown> }).__orivonDevModels
    if (found === undefined) throw new Error('the models hook is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name]!()
  }, method) as T
}

/** Adds a connection on the package's page and returns its row; throws when it is refused. */
export async function addConnection (app: ElectronApplication, input: Added): Promise<ConnectionRow> {
  return await addOnPage(app, await connectionsPage(app), input)
}

/** Puts the package's row first among the rows that answer `LLM_0_1`, so its connections answer. */
export const placeFirst = async (app: ElectronApplication): Promise<void> => { await placePackageFirst(app) }
