// An install tests a page node before anything of it is written (`node-hosting.ts`): the host runs under a principal that has no row yet, or, for an update, under a test
// id of its own, and in both cases no grant. The secrets door asks the rows (`integrationRuns`), where the host-pool's switch counts a host under test as on. These cases show
// that no install check can be given `secrets`: the broker refuses a principal with no grant by itself, so the door admitting such a host would change no answer.
import { describe, expect, it } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { integrationRuns } from '../integration-off.js'
import { secretsDoor } from '../secrets-bridge.js'

const ORIGIN = 'https://node.example'
const UNDER_TEST = integrationPrincipal(ORIGIN, 'node') ?? ''
const BYTES = new Uint8Array([1, 2, 3])
const rowOf = (principal: string, state: 'on' | 'off'): Pick<IntegrationEntry, 'principal' | 'state' | 'type'> => ({ principal, state, type: 'network-node' } as Pick<IntegrationEntry, 'principal' | 'state' | 'type'>)

const failure = async (call: () => Promise<unknown>): Promise<{ code?: unknown }> => {
  try {
    await call()
  } catch (error) {
    return error as { code?: unknown }
  }
  throw new Error('the call was answered')
}

describe('the secrets of a host an install is testing', () => {
  it('are refused by the door, which reads the rows and finds none', async () => {
    const broker = createBroker(baseDeps())
    const door = secretsDoor(UNDER_TEST, () => broker, createControlLimiter(() => 0), () => integrationRuns([], UNDER_TEST as never, true))
    for (const method of ['secrets.available', 'secrets.encrypt', 'secrets.decrypt']) {
      expect((await failure(async () => await door(method, { plaintext: BYTES, ciphertext: BYTES }))).code, method).toBe('denied')
    }
  })

  it('are refused by the broker as well when the door admits the host, so admitting it would change no answer: no grant, no secret', async () => {
    const broker = createBroker(baseDeps())
    const door = secretsDoor(UNDER_TEST, () => broker, createControlLimiter(() => 0), () => true)
    expect(await door('secrets.available', undefined)).toBe(false)
    expect((await failure(async () => await door('secrets.encrypt', { plaintext: BYTES }))).code).toBe('denied')
    expect((await failure(async () => await door('secrets.decrypt', { ciphertext: BYTES }))).code).toBe('denied')
  })

  it('are never opened for a row that is off, whatever the grants of the installed integration say', async () => {
    const rows = [rowOf(UNDER_TEST, 'off')]
    expect(integrationRuns(rows, UNDER_TEST as never, true)).toBe(false)
    expect(integrationRuns([rowOf(UNDER_TEST, 'on')], UNDER_TEST as never, true)).toBe(true)
  })
})
