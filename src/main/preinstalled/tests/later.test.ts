// The ids a later build gives a site it already added, over the real install runner: a profile that holds the site's rows is given each once, and one that removed them is not.
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createTurns } from '../../integrations/turns.js'
import { createUpdateKept } from '../../integrations/update-kept.js'
import type { UpdateExtras } from '../../integrations/integration-updates.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { createPreinstallRecord, laterKey } from '../record.js'
import { startPreinstalls } from '../start.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const second = standardDeclaration(tradeFile('SWAP_0_1'), { id: 'swap', name: 'Swap', module: 'swap.json', code: `SWAP_0_1@${new URL(ORIGIN).hostname}` })
const earlierSite = { integrations: [standardDeclaration()], files: { 'trade.json': tradeFile() } }
const laterSite = { integrations: [standardDeclaration(), second], files: { 'trade.json': tradeFile(), 'swap.json': tradeFile('SWAP_0_1') } }

const EXTRAS: UpdateExtras = {
  hosts: { sleep: async () => {}, end: async () => {} },
  relaunch: async () => {},
  publisher: async () => ({ ok: false, reason: 'not used' }),
  kept: createUpdateKept({ userData: undefined }),
  paused: () => false
}

const earlier = async () => await listedFrom(rig({ site: earlierSite }), ['trade'])
const later = async () => await listedFrom(rig({ site: laterSite }), ['trade', 'swap'], { later: ['swap'] })

async function preinstall (made: Rig, listed: Awaited<ReturnType<typeof earlier>>, updateExtras: UpdateExtras | null = EXTRAS) {
  return await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], ...(updateExtras === null ? {} : { updateExtras }) })
}
const ids = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)
const outcomeOfLater = (made: Rig): string | undefined => createPreinstallRecord({ userData: made.userData }).outcomeOf(laterKey(ORIGIN, 'swap'))

describe('an id a later build gives a site the profile holds', () => {
  it('is added once beside the rows that move to the build\'s files, and a removal of it stays', async () => {
    const made = rig()
    await preinstall(made, await earlier())
    const build = await later()
    await preinstall(made, build)
    expect(ids(made).sort()).toEqual([`${ORIGIN}#swap`, `${ORIGIN}#trade`])
    expect(made.integrations.grants.list().map((grant) => grant.bundleHash)).toEqual([build.site.bundleHash, build.site.bundleHash])
    expect(outcomeOfLater(made)).toBe('installed')
    expect(made.asked).toEqual([])
    expect(made.integrations.uninstall(`${ORIGIN}#swap`).ok).toBe(true)
    await preinstall(made, build)
    expect(ids(made)).toEqual([`${ORIGIN}#trade`])
  })

  it('is refused while the rows run other files and nothing can move them', async () => {
    const made = rig()
    await preinstall(made, await earlier())
    await preinstall(made, await later(), null)
    expect(ids(made)).toEqual([`${ORIGIN}#trade`])
    expect(outcomeOfLater(made)).toBe('refused-other-bundle')
  })

  it('is not added to a profile the whole site was removed from, then or after an add of its own', async () => {
    const made = rig()
    await preinstall(made, await earlier())
    expect(made.integrations.uninstall(`${ORIGIN}#trade`).ok).toBe(true)
    await preinstall(made, await later())
    expect(ids(made)).toEqual([])
    expect(outcomeOfLater(made)).toBe('refused-removed')
  })

  it('comes with the rest on a profile that never held the site, and is not added again after a removal', async () => {
    const made = rig()
    const build = await later()
    await preinstall(made, build)
    expect(ids(made).sort()).toEqual([`${ORIGIN}#swap`, `${ORIGIN}#trade`])
    expect(made.integrations.uninstall(`${ORIGIN}#swap`).ok).toBe(true)
    await preinstall(made, build)
    expect(ids(made)).toEqual([`${ORIGIN}#trade`])
  })

  it('is left for another start while the rows are of a later version than the build carries', async () => {
    const made = rig()
    await preinstall(made, await earlier())
    const [grant] = made.integrations.grants.list()
    made.integrations.grants.put({ ...grant!, version: '99.0.0' })
    await preinstall(made, await later())
    expect(ids(made)).toEqual([`${ORIGIN}#trade`])
    expect(made.integrations.grants.list()[0]?.bundleHash).not.toBe(undefined)
    expect(outcomeOfLater(made)).not.toBe('installed')
    expect(createPreinstallRecord({ userData: made.userData }).mayTry(laterKey(ORIGIN, 'swap'))).toBe(true)
  })
})
