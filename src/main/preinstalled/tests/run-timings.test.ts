import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { InstallRunner } from '../../integrations/install-runner.js'
import { createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createPreinstallRecord } from '../record.js'
import { createPreinstaller } from '../run.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const ORIGIN = 'https://app.example.com'

/** A pre-installer whose clock moves `stepMs` each time it is read, over one site that installs or is refused for a passing reason. */
async function passOf (outcome: 'installed' | 'refused', stepMs: number, privateSession = false) {
  setProblemNoter(() => 'note')
  const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
  rigs.push(made)
  const runner: InstallRunner = {
    install: async () => outcome === 'installed'
      ? { outcome: 'installed', ids: [`${ORIGIN}#trade`], bundleHash: undefined }
      : { outcome: 'refused', refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] }
  }
  const lines: string[] = []
  let clock = 0
  const preinstaller = createPreinstaller({
    sites: [await listedFrom(made, ['trade'])],
    record: createPreinstallRecord({ userData: undefined, log: () => {} }),
    privateSession,
    runnerFor: () => runner,
    log: (line) => { lines.push(line) },
    now: () => { clock += stepMs; return clock }
  })
  return { preinstaller, lines }
}

describe('what a pass says of the time it took', () => {
  it('names each site with the time its try took and how it ended, and the time of the whole pass', async () => {
    const { preinstaller, lines } = await passOf('installed', 100)
    await preinstaller.run()
    expect(lines).toEqual(['[preinstalled] the pass took 300 ms: app.example.com 100 ms (installed)'])
  })

  it('says beside a try that started no test host that the build checked it', async () => {
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const lines: string[] = []
    let clock = 0
    const preinstaller = createPreinstaller({
      sites: [await listedFrom(made, ['trade'])],
      record: createPreinstallRecord({ userData: undefined, log: () => {} }),
      privateSession: false,
      runnerFor: () => ({ install: async () => ({ outcome: 'installed' as const, ids: [`${ORIGIN}#trade`], bundleHash: undefined }) }),
      checkedByBuild: (_site, origin) => origin === ORIGIN,
      log: (line) => { lines.push(line) },
      now: () => { clock += 100; return clock }
    })
    await preinstaller.run()
    expect(lines).toEqual(['[preinstalled] the pass took 300 ms: app.example.com 100 ms (installed; checked by the build)'])
  })

  it('says nothing of the build\'s checks beside a try that did not add the site', async () => {
    const made = createRig({ site: { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } } })
    rigs.push(made)
    const lines: string[] = []
    let clock = 0
    const preinstaller = createPreinstaller({
      sites: [await listedFrom(made, ['trade'])],
      record: createPreinstallRecord({ userData: undefined, log: () => {} }),
      privateSession: false,
      runnerFor: () => ({ install: async () => ({ outcome: 'refused' as const, refusals: [{ code: 'bundle-unavailable', words: 'Not now.' }] }) }),
      checkedByBuild: () => true,
      log: (line) => { lines.push(line) },
      now: () => { clock += 100; return clock }
    })
    await preinstaller.run()
    expect(lines.at(-1)).toMatch(/\(refused-[a-z-]+\)$/)
    expect(lines.at(-1)).not.toContain('checked by the build')
  })

  it('says the second round of a site refused for a passing reason is its own', async () => {
    const { preinstaller, lines } = await passOf('refused', 50)
    await preinstaller.run()
    await preinstaller.again()
    expect(lines).toEqual([
      '[preinstalled] the pass took 150 ms: app.example.com 50 ms (refused-bundle-unavailable)',
      '[preinstalled] the second round took 150 ms: app.example.com 50 ms (refused-bundle-unavailable)'
    ])
  })

  it('says nothing when no site was tried, as in a private window', async () => {
    const { preinstaller, lines } = await passOf('installed', 100, true)
    await preinstaller.run()
    expect(lines).toEqual([])
  })
})
