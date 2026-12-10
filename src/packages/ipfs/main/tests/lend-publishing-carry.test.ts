// The browser lends the node's page the word of whether the node held something published, which an earlier version kept in the profile.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearHostOffers, hostOfferOf } from '../../../../main/integration-host/host-offer-hook.js'
import { PUBLISHING_CARRY_PATH, PUBLISHING_FILE } from '../../publishing-file.js'
import { lendPublishingCarry } from '../lend-publishing-carry.js'

const NODE = 'integration:ipfs-node'
let folder = ''
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-ipfs-lend-publishing-')) })
afterEach(() => {
  clearHostOffers()
  rmSync(folder, { recursive: true, force: true })
})

describe('lending the node\'s page the word of whether the node held something published', () => {
  it('offers the word to the node\'s page and to no other host', async () => {
    writeFileSync(join(folder, PUBLISHING_FILE), JSON.stringify({ version: 1, held: true }))
    lendPublishingCarry({ folder, principal: NODE })
    expect(hostOfferOf('integration:ipfs-reader')).toBeUndefined()
    expect(await hostOfferOf(NODE)?.()).toMatchObject({ offered: { files: [{ path: PUBLISHING_CARRY_PATH }] } })
  })
})
