import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { appRootDirectoryName } from '../../../loader/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { createInstallRunner } from '../install-runner.js'
import type { InstallRunResult } from '../install-runner.js'
import type { NodeHosting, NodeStart, StartedNode } from '../node-hosting.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'

const CODE = 'DATA_GATHERING_0_1'
const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const source = (id: string, over: Record<string, unknown> = {}): Integration =>
  ({ type: 'data-gathering', id, name: `Source ${id}`, records: ['arw'], entry: 'source.html', ...over }) as Integration
const files = { 'source.html': '<!doctype html><title>source</title>' }
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const refusalCodes = (result: InstallRunResult): readonly string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []
const bundleDirectory = (made: Rig): string => join(made.userData, 'integrations', 'bundles', appRootDirectoryName(ORIGIN))

/** What a correct source does with the three vectors of the module, none of which needs a network: refuses each as invalid. */
const correct = async (): Promise<unknown> => { throw Object.assign(new Error('invalid'), { code: 'invalid' }) }

interface Fake {
  readonly nodes: NodeHosting
  readonly started: NodeStart[]
  readonly ended: string[]
  readonly asked: string[]
}

function fakeHost (answer: (fn: string) => Promise<unknown> = correct, over: { refuseStart?: boolean, failEnd?: boolean } = {}): Fake {
  const started: NodeStart[] = []
  const ended: string[] = []
  const asked: string[] = []
  const nodes: NodeHosting = {
    start: async (request): Promise<StartedNode> => {
      started.push(request)
      if (over.refuseStart === true) return { ok: false, reason: 'at-capacity' }
      return {
        ok: true,
        invokeFor: (code): ConformanceInvoke => async (fn) => { asked.push(`${request.declaration.id}:${code}.${fn}`); return await answer(fn) },
        end: async () => {
          ended.push(request.declaration.id)
          if (over.failEnd === true) throw new Error('the host did not exit')
        }
      }
    }
  }
  return { nodes, started, ended, asked }
}

/** A runner with no developer seam: the gate is the production one and the only way to reach the page is the host. */
const runnerOf = (made: Rig, fake: Fake | undefined) => createInstallRunner({ ...made.deps, ...(fake === undefined ? {} : { nodes: fake.nodes }) })

function expectUntouched (made: Rig): void {
  expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
  expect(made.integrations.grants.list()).toEqual([])
  expect(made.ledger.granted(principalOf('a'))).toEqual([])
  expect(existsSync(join(bundleDirectory(made), 'pin.json'))).toBe(false)
  expect(existsSync(join(bundleDirectory(made), 'staging'))).toBe(false)
}

describe('adding a data source that runs as a page', () => {
  it('starts its host over the pinned bundle before the question, puts mount, read and report to it, ends the host, and records what passed', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    const fake = fakeHost()
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'installed', ids: [`${ORIGIN}#a`] })
    expect(fake.started).toHaveLength(1)
    expect(fake.started[0]).toMatchObject({ origin: ORIGIN, bundleHash: result.outcome === 'installed' ? result.bundleHash : '' })
    expect(fake.asked).toEqual([`a:${CODE}.mount`, `a:${CODE}.read`, `a:${CODE}.report`])
    expect(fake.ended).toEqual(['a'])
    expect(made.integrations.grants.get(principalOf('a'))?.conformance).toEqual({ passed: 3, answered: 0, ran: 3, skipped: 0, failed: [], at: 1234 })
    expect(made.asked[0]?.facts).toContain('Checked: 3 tests passed')
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#a`])
  })

  it('refuses a source whose page answers a call the module expects refused, says which code, and leaves nothing behind', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    const fake = fakeHost(async (fn) => fn === 'mount' ? { mountId: 'm1', identity: null, pointers: [], ddoc: { status: 'unchecked', refusals: [] } } : await correct())
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['conformance-failed'])
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe(`Source a did not pass the tests for ${CODE}: 1 of 3 failed.`)
    expect(fake.ended).toEqual(['a'])
    expect(made.asked).toHaveLength(0)
    expectUntouched(made)
  })

  it('refuses a source that fails with another code than the one the module names', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    const fake = fakeHost(async () => { throw Object.assign(new Error('x'), { code: 'unavailable' }) })
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' ? result.refusals[0]?.words : '').toBe(`Source a did not pass the tests for ${CODE}: 3 of 3 failed.`)
    expect(fake.ended).toEqual(['a'])
    expectUntouched(made)
  })

  it('refuses a source whose host does not start, with nothing left behind', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    const result = await runnerOf(made, fakeHost(correct, { refuseStart: true })).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['node-not-started'])
    expectUntouched(made)
  })

  it('refuses a source that passed but whose host would not leave, since its session could not be cleared', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    const result = await runnerOf(made, fakeHost(correct, { failEnd: true })).install({ hintedUrl: ORIGIN })
    expect(refusalCodes(result)).toEqual(['node-not-stopped'])
    expectUntouched(made)
  })

  it('refuses a source when this build has no way to start its page, rather than add it untested', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    expect(refusalCodes(await runnerOf(made, undefined).install({ hintedUrl: ORIGIN }))).toEqual(['node-unchecked'])
    expectUntouched(made)
  })

  it('takes the host and the bundle back when the person says no', async () => {
    const made = rig({ site: { integrations: [source('a')], files } })
    made.script.press = 0
    const fake = fakeHost()
    expect(await runnerOf(made, fake).install({ hintedUrl: ORIGIN })).toEqual({ outcome: 'cancelled' })
    expect(fake.ended).toEqual(['a'])
    expectUntouched(made)
  })

  it('refuses the whole question when one of two sources fails, and ends the host of the one that passed too', async () => {
    const made = rig({ site: { integrations: [source('a'), source('b')], files } })
    const fake = fakeHost(async () => fake.asked.at(-1)?.startsWith('b:') === true ? 'wrong' : await correct())
    expect(refusalCodes(await runnerOf(made, fake).install({ hintedUrl: ORIGIN }))).toEqual(['conformance-failed'])
    expect(fake.ended).toEqual(['a', 'b'])
    expectUntouched(made)
  })

  it('starts no host for a source that asks a server, which has no page to run', async () => {
    const made = rig({ site: { integrations: [source('a', { entry: undefined, hosting: 'page', endpoint: 'https://store.example' })], files } })
    const fake = fakeHost()
    const result = await runnerOf(made, fake).install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('installed')
    expect(fake.started).toEqual([])
  })
})
