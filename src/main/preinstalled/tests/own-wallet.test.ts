// What the build's own answer to the install question may give: nothing of the person's keys, addresses or payments, but for a packet the build lists as
// its own wallet. A packet that would be given any is not added, and the person adds it themself. The pre-install and the runner run whole over the install rig.
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { createTurns } from '../../integrations/turns.js'
import { ORIGIN, createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { PREINSTALLED_SITES } from '../sites.js'
import { startPreinstalls } from '../start.js'
import { listedFrom } from './site-fixture.js'
import type { PreinstalledSite } from '../sites.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const agent = (optional: boolean): Integration =>
  ({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: [{ code: 'NAMES_0_2', why: 'Points your names.', optional }] }) as unknown as Integration
const served = (optional: boolean) => ({ integrations: [agent(optional)], files: { 'agent.html': '<!doctype html>', 'panel.html': '<!doctype html>' } })

async function preinstalled (optional: boolean, over: Partial<PreinstalledSite> = {}) {
  const listed = await listedFrom(rig({ site: served(optional) }), ['helper'], over)
  const made = rig()
  const results = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
  const rows = made.integrations.entries().filter((entry) => !entry.builtIn)
  return { outcome: results[0]?.outcome, rows, made }
}

describe('the build answering its own install question', () => {
  it('does not add a packet it would give the person\'s keys to', async () => {
    const { outcome, rows } = await preinstalled(false)
    expect(outcome).toBe('refused-needs-the-person')
    expect(rows).toEqual([])
  })

  it('adds it when the list says the packet is the build\'s own wallet', async () => {
    const { outcome, rows } = await preinstalled(false, { ownWallet: true })
    expect(outcome).toBe('installed')
    expect(rows).toHaveLength(1)
  })

  it('adds a packet whose groups that reach keys start off, and grants none of them', async () => {
    const { outcome, rows, made } = await preinstalled(true)
    expect(outcome).toBe('installed')
    expect(rows).toHaveLength(1)
    expect(JSON.stringify(made.integrations.grants.list())).not.toContain('manage')
  })

  it('lists the wallet package and the air-gapped wallet site as the build\'s own, and nothing else', () => {
    expect(PREINSTALLED_PACKETS.filter((packet) => packet.ownWallet === true).map((packet) => packet.name)).toEqual(['wallet'])
    expect(PREINSTALLED_SITES.filter((site) => site.ownWallet === true).map((site) => site.folder)).toEqual(['qr-wallet'])
  })

  it('leaves the same install by the person as it was', async () => {
    const made = rig({ site: served(false) })
    expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  })
})
