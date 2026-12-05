// The look at a site an integration came from runs in a private session too, and stops an integration whose name changed hands. Its lines name the integration by its kind and the hash of the run,
// and quote no address of the site, as a site's own integrations' lines do; any other session's lines are as they are written.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createIntegrationUpdates } from '../integration-updates.js'
import { createTurns } from '../turns.js'
import { createUpdateKept } from '../update-kept.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ALICE, BOB, ens, updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

const PRINCIPAL = integrationPrincipal(ORIGIN, 'search') ?? ''
const LABELLED = /integration [0-9a-f]{8}/

/**
 * An integration installed, its name then changed hands, and a look at its site in a session that `privateSession` says, whose host does not stop and whose record cannot be written.
 * Returns what the look wrote to the console.
 */
async function lookAfterTheNameMoved (privateSession: boolean): Promise<string> {
  const made = createRig({ site: { integrations: [searchDeclaration()] } })
  rigs.push(made)
  const up = updatesRig(made)
  up.publishes(ens(ALICE))
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  up.publishes(ens(BOB))
  const grants = new Proxy(made.integrations.grants, {
    get: (target, property) => {
      if (property === 'put') return () => { throw new Error(`the disk refused ${ORIGIN}/grants.json`) }
      const value = Reflect.get(target, property) as unknown
      return typeof value === 'function' ? value.bind(target) as unknown : value
    }
  })
  const integrations = { ...made.integrations, grants, privateSession }
  const warned: string[] = []
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => { warned.push(args.map(String).join(' ')) })
  const sleep = async (_principal: Principal): Promise<void> => { throw new Error(`could not reach ${ORIGIN}/host`) }
  const updates = createIntegrationUpdates({ ...made.deps, integrations, hosts: { sleep, end: async () => {} }, relaunch: async () => {}, publisher: up.publisher, kept: createUpdateKept({ userData: undefined, log: () => {} }), paused: () => false }, createTurns())
  expect(await updates.check(ORIGIN)).toEqual({ outcome: 'stopped' })
  return warned.join('\n')
}

describe('the look at a site, when the integration it stops cannot be ended or written', () => {
  it('names the integration by its kind and a hash in a private session, and quotes no address of its site', async () => {
    const written = await lookAfterTheNameMoved(true)
    expect(written).toContain('did not stop when it was stopped')
    expect(written).toContain('could not be written, so it is held in memory')
    expect(written).toMatch(LABELLED)
    expect(written).not.toContain(new URL(ORIGIN).hostname)
    expect(written).not.toContain(PRINCIPAL)
  })

  it('names the integration and its site as they are in any other session', async () => {
    const written = await lookAfterTheNameMoved(false)
    expect(written).toContain(`the host of ${PRINCIPAL} did not stop when it was stopped`)
    expect(written).toContain(`${ORIGIN}/host`)
  })
})
