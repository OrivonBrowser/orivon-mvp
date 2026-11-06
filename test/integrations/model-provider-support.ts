// What the specs of the model providers share: the test build's hook for adding, listing and removing a connection, a connection to a fixture, and the
// files a connection leaves in the profile.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import type { DevModelsHook } from '../../src/main/dev/dev-models.js'
import type { AddResult, ConnectionRequest, ConnectionView } from '../../src/main/standards/model-providers/model-service.js'
import { seam } from './install-seam-support.js'

/** The placeholder key a fixture is given; a fixture checks nothing about it. */
export const FIXTURE_KEY = 'sk-e2e-placeholder-0123456789'

/** A server at `baseUrl` that speaks the OpenAI-compatible format; the models it lists are the fixture's. */
export const connectionTo = (baseUrl: string, over: Partial<ConnectionRequest> = {}): ConnectionRequest => ({ kind: 'openai-compatible', name: 'Fixture service', baseUrl, ...over })

/** The environment that gives a test build a keyring that encrypts, so a key is kept as the next launch reads it. */
export const KEYRING_ENV = { ORIVON_TEST_PASSWORD_KEYRING: '1' }

export async function hook<T> (app: ElectronApplication, method: keyof DevModelsHook, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevModels?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevModels
    if (found === undefined) throw new Error('the models hook is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

/** Adds a connection through the hook and returns what the browser answered. */
export async function tryConnection (app: ElectronApplication, input: ConnectionRequest, key: string | undefined): Promise<AddResult> {
  return await hook<AddResult>(app, 'add', input, key)
}

/** Adds a connection through the hook and throws when the browser refuses it. */
export async function addConnection (app: ElectronApplication, input: ConnectionRequest, key: string | undefined): Promise<ConnectionView> {
  const added = await tryConnection(app, input, key)
  if (!added.ok) throw new Error(`the connection was refused: ${added.reason} ${added.failure ?? ''}`)
  return added.connection
}

/** Puts the row of a connection first among the rows that answer `LLM_0_1`. */
export async function placeFirst (app: ElectronApplication, connectionId: string): Promise<void> {
  const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `builtin:${connectionId}`, 'LLM_0_1', 0)
  if (!placed.ok) throw new Error(`the row was not placed first: ${JSON.stringify(placed)}`)
}

/** The text of a profile file of the models, or an empty string while there is none. */
export const profileFile = (profile: string, name: 'model-connections.json' | 'model-credentials.json' | 'model-calls.json'): string => {
  const path = join(profile, name)
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
