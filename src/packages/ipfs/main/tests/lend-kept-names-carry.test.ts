// The browser lends the node's page the names sites kept, and names each principal's id for the node's own host, so a Delete of a site that ends one tells the page.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearHostOffers, hostOfferOf } from '../../../../main/integration-host/host-offer-hook.js'
import { hostIdOf } from '../../../../main/integration-host/host-pool.js'
import { KEPT_NAMES_FILE } from '../../kept-names-file.js'
import { lendKeptNamesCarry } from '../lend-kept-names-carry.js'

const NODE = 'integration:ipfs-node'
const GARDEN = 'https://garden.example'
let folder = ''
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-lend-names-')) })
afterEach(() => {
  clearHostOffers()
  rmSync(folder, { recursive: true, force: true })
})

describe('lending the names sites kept to the node\'s page', () => {
  it('asks the id of each principal for the node\'s own host, and offers the names of the ids it names', async () => {
    const asked: Array<readonly [string, string]> = []
    writeFileSync(join(folder, KEPT_NAMES_FILE), JSON.stringify({ version: 1, held: [{ site: 'id-of-garden', name: 'k51one', record: 'r', every: 3600 }] }))
    lendKeptNamesCarry({ folder, principal: NODE, principals: () => [GARDEN], idOf: () => 'id-of-garden', siteIdOf: (principal, host) => { asked.push([principal, host]); return 'id-of-garden' } })
    const make = hostOfferOf(NODE)
    expect(make).toBeDefined()
    const offer = await make?.()
    expect(offer).toHaveProperty('offered.files.length', 1)
    expect(asked).toEqual([[GARDEN, hostIdOf(NODE)]])
  })
})
