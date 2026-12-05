// What the first start grants the record page: the groups it asks for and no others. The question is answered as it is drawn, and an origin that holds a group serves every page of it, so a
// group the page never asks (the series or the plan of the keys code, the read of the nodes code) must not be among them.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { createRig, ORIGIN } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { listedFrom } from '../../../../main/preinstalled/tests/site-fixture.js'
import { ENS_PACKET } from '../../main/index.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ENTRY, ENS_RECORDS_ID } from '../declaration.js'
import { KEYS_GROUPS, SEND_GROUPS } from '../groups.js'

const PAGE = integrationPrincipal(ORIGIN, ENS_RECORDS_ID) ?? ''
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#5298ff"/></svg>'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

/** The record page added at a first start, from the listing `starts` gives (the packet's own, or none). */
async function firstStart (starts: typeof ENS_PACKET.starts): Promise<Rig> {
  const source = rig({ site: { integrations: [ENS_RECORDS_DECLARATION], files: { [ENS_RECORDS_ENTRY]: '<!doctype html><title>records</title>', 'icon.svg': ICON } } })
  const listed = await listedFrom(source, [ENS_RECORDS_ID], starts === undefined ? {} : { starts })
  const made = rig()
  const [result] = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
  expect(result).toMatchObject({ outcome: 'installed' })
  return made
}

const grantedOf = (made: Rig, code: string): readonly string[] => made.registry.view.groupsFor(code).filter((group) => made.ledger.has(PAGE, code, group))

describe('the record page added at a first start', () => {
  it('holds the groups it asks for: the addresses and the signing of the keys code, the broadcast of the nodes code, and the read of the nodes', async () => {
    const made = await firstStart(ENS_PACKET.starts)
    expect(grantedOf(made, 'ETH_0_1')).toEqual(KEYS_GROUPS)
    expect(grantedOf(made, 'ETH_NET_0_1')).toEqual(SEND_GROUPS)
    expect(grantedOf(made, 'ETH_NET_0_1_READONLY')).toEqual(['read'])
  })

  it('never holds the series or the plan of the keys code, nor the read of the nodes code, and the record holds exactly the groups it asks for', async () => {
    const made = await firstStart(ENS_PACKET.starts)
    for (const group of ['series', 'plan']) expect(made.ledger.has(PAGE, 'ETH_0_1', group), group).toBe(false)
    expect(made.ledger.has(PAGE, 'ETH_NET_0_1', 'read')).toBe(false)
    expect(made.integrations.grants.get(PAGE)?.uses).toEqual([
      { code: 'ETH_NET_0_1_READONLY', groups: ['read'] },
      { code: 'ETH_0_1', groups: KEYS_GROUPS },
      { code: 'ETH_NET_0_1', groups: SEND_GROUPS }
    ])
  })

  it('would hold every group of both codes if the listing named none, so the listing is what narrows', async () => {
    const made = await firstStart(undefined)
    expect(grantedOf(made, 'ETH_0_1')).toEqual(expect.arrayContaining(['series', 'plan']))
    expect(grantedOf(made, 'ETH_NET_0_1')).toEqual(expect.arrayContaining(['read']))
  })
})
