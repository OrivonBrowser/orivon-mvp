// The record page runs as the site of its origin, so it is the site's grants that let it sign and send, asked of the person at the page's own use. The integration's principal is never a caller
// of it, so whatever the install grants that principal holds nothing of the page: it must hold no group of the keys code and none of the code that sends, on every way the page is added.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { createRig, ORIGIN } from '../../../../main/integrations/tests/install-rig.js'
import type { Rig } from '../../../../main/integrations/tests/install-rig.js'
import { createTurns } from '../../../../main/integrations/turns.js'
import { startPreinstalls } from '../../../../main/preinstalled/start.js'
import { listedFrom } from '../../../../main/preinstalled/tests/site-fixture.js'
import { ENS_PACKET } from '../../main/index.js'
import { ENS_RECORDS_DECLARATION, ENS_RECORDS_ENTRY, ENS_RECORDS_ID } from '../declaration.js'

const PAGE = integrationPrincipal(ORIGIN, ENS_RECORDS_ID) ?? ''
const SIGNS = 'ETH_0_1'
const SENDS = 'ETH_NET_0_1'
const READS = 'ETH_NET_0_1_READONLY'
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#5298ff"/></svg>'
const FILES = { [ENS_RECORDS_ENTRY]: '<!doctype html><title>records</title>', 'icon.svg': ICON }

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

/** The record page added at a first start, from the listing the package gives and its question answered as it is drawn. */
async function firstStart (): Promise<Rig> {
  const source = rig({ site: { integrations: [ENS_RECORDS_DECLARATION], files: FILES } })
  const listed = await listedFrom(source, [ENS_RECORDS_ID], ENS_PACKET.starts === undefined ? {} : { starts: ENS_PACKET.starts })
  const made = rig()
  const [result] = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed] })
  expect(result).toMatchObject({ outcome: 'installed' })
  return made
}

/** The record page added from a site by a person who leaves every row of the question on. */
async function addedFromSite (): Promise<Rig> {
  const made = rig({ site: { integrations: [ENS_RECORDS_DECLARATION], files: FILES } })
  expect(await made.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  return made
}

const heldOf = (made: Rig, code: string): readonly string[] => made.registry.view.groupsFor(code).filter((group) => made.ledger.has(PAGE, code, group))
const recordOf = (made: Rig): readonly string[] => made.integrations.grants.get(PAGE)?.uses.map((use) => use.code) ?? []

describe.each([['at the first start', firstStart], ['from a site, every row left on', addedFromSite]] as const)('the record page added %s', (_way, add) => {
  it('is granted the read of the nodes and no group of the code that signs or of the code that sends', async () => {
    const made = await add()
    expect(heldOf(made, READS)).toEqual(['read'])
    expect(heldOf(made, SIGNS)).toEqual([])
    expect(heldOf(made, SENDS)).toEqual([])
    expect(recordOf(made)).toEqual([READS])
  })
})

describe('the question the record page is added with', () => {
  it('draws no row for the signing or the sending, which the page asks of the person as a site at its own use', async () => {
    const made = await addedFromSite()
    expect(made.asked).toHaveLength(1)
    const drawn = JSON.stringify(made.asked)
    expect(drawn).not.toContain(SIGNS)
    expect(drawn).not.toContain(`"${SENDS}"`)
  })

  it('is the declaration that names no group of either code: it uses only the read of the nodes', () => {
    expect(ENS_RECORDS_DECLARATION.uses?.map((use) => use.code)).toEqual([READS])
  })
})
