import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { choiceFor, MAIN_GROUP_ID } from '../../../wallet/address-groups.js'
import { CONNECTIONS_FILE, createConnections } from '../connections.js'
import { shortAddress } from '../address-views.js'
import { createDoorAlso } from '../page-door-also.js'
import { createWalletConnect } from '../wallet-connect.js'
import { applyChoices } from '../site-choice.js'
import { createWalletSite } from '../site-wallet.js'
import { BTC_ADDRESS_0, ETH_ADDRESS_0, OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'

const UNLOCKED = { unlock: true, autoConnectOn: true }
const WALLET_ROWS = [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'ETH_0_1', group: 'sign' }]

async function connected () {
  const fixture = await walletFixture()
  const connections = createConnections({ triage: fixture.triage, log: () => {} })
  const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections })
  return { ...fixture, connections, connect }
}

const blockedDirs: string[] = []
afterEach(() => { for (const dir of blockedDirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('whether a question is answered without being drawn', () => {
  it('is not, while what the person switched off could not be read', async () => {
    const fixture = await walletFixture()
    const dir = mkdtempSync(join(tmpdir(), 'wallet-connect-'))
    blockedDirs.push(dir)
    mkdirSync(join(dir, CONNECTIONS_FILE))
    const connections = createConnections({ dir, triage: fixture.triage, log: () => {} })
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections })
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(false)
    expect(connect.marksUnknown(SITE)).toBe(true)
    const readable = await connected()
    expect((await readable.connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    expect(readable.connect.marksUnknown(SITE)).toBe(false)
  })

  it('is not for a site a record this build cannot read may name, and is for another site', async () => {
    const fixture = await walletFixture()
    const dir = mkdtempSync(join(tmpdir(), 'wallet-connect-'))
    blockedDirs.push(dir)
    const record = { code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: ['sign'] }
    writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [{ principal: SITE, ...record, how: 'trusted' }] }))
    const connections = createConnections({ dir, triage: fixture.triage, log: () => {} })
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections })
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(false)
    expect((await connect.offer(OTHER_SITE, 'other.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    expect(connect.marksUnknown(SITE)).toBe(true)
    expect(connect.marksUnknown(OTHER_SITE)).toBe(false)
  })

  it('is not for a site whose record has a key this build does not know, which may hold a switch-off, and is for another site', async () => {
    const fixture = await walletFixture()
    const dir = mkdtempSync(join(tmpdir(), 'wallet-connect-'))
    blockedDirs.push(dir)
    writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [{ principal: SITE, code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: [], paused: true }, { principal: OTHER_SITE, code: 'ETH_0_1', connectedAt: 1, how: 'asked', switchedOff: [] }] }))
    const connections = createConnections({ dir, triage: fixture.triage, log: () => {} })
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections })
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(false)
    expect((await connect.offer(OTHER_SITE, 'other.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    expect(connect.marksUnknown(SITE)).toBe(true)
    expect(connect.marksUnknown(OTHER_SITE)).toBe(false)
  })

  it('is, for a Level 4 site that asks only for wallet codes, and not when one row is a network or a store of files (the whole plan is then asked)', async () => {
    const { connect } = await connected()
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    expect((await connect.offer(SITE, 'shop.example', [...WALLET_ROWS, { code: 'ETH_NET_0_1', group: 'broadcast' }], UNLOCKED))?.silent).toBe(false)
    expect((await connect.offer(SITE, 'shop.example', [...WALLET_ROWS, { code: 'IPFS_0_1', group: 'store' }], UNLOCKED))?.silent).toBe(false)
    expect((await connect.offer(SITE, 'shop.example', [...WALLET_ROWS, { code: 'MYSTERY_0_1', group: undefined }], UNLOCKED))?.silent).toBe(false)
  })

  it('is, for a Level 4 site, also when the connect rides a read-only network row, and not when that row asks for more than a read', async () => {
    const { connect } = await connected()
    expect((await connect.offer(SITE, 'shop.example', [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'ETH_NET_0_1_READONLY', group: 'read' }], UNLOCKED))?.silent).toBe(true)
    expect((await connect.offer(SITE, 'shop.example', [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'ETH_NET_0_1_READONLY', group: 'other' }], UNLOCKED))?.silent).toBe(false)
  })

  it('is not for a site the score does not unlock, or while the person has the rule off', async () => {
    const { connect } = await connected()
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true }))?.silent).toBe(false)
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: true, autoConnectOn: false }))?.silent).toBe(false)
  })

  it('is not for a group the person switched off, until they switch it on, and not for another code or another group', async () => {
    const { connect, connections } = await connected()
    connections.switchOff(SITE, 'ETH_0_1', 'sign')
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(false)
    expect((await connect.offer(OTHER_SITE, 'other.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    expect((await connect.offer(SITE, 'shop.example', [{ code: 'BTC_0_1', group: 'addresses' }], UNLOCKED))?.silent).toBe(true)
    expect((await connect.offer(SITE, 'shop.example', [{ code: 'ETH_0_1', group: 'addresses' }], UNLOCKED))?.silent).toBe(true)
    connections.switchOn(SITE, 'ETH_0_1', 'sign')
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
  })

  it('is still not after Only this time, nor after Allow with the switched-off group left off, and is after Allow with it on', async () => {
    const { connect, connections } = await connected()
    connections.switchOff(SITE, 'ETH_0_1', 'addresses')
    connections.switchOff(SITE, 'ETH_0_1', 'sign')
    const silent = async () => (await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent
    const asked = async () => await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })

    await (await asked())?.settle('asked', { codes: ['ETH_0_1'], separate: false, decision: 'this-time', groups: [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }] })
    expect(await silent()).toBe(false)
    expect(connections.get(SITE, 'ETH_0_1')?.switchedOff).toEqual(['addresses', 'sign'])

    await (await asked())?.settle('asked', { codes: ['ETH_0_1'], separate: false, decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses'] }] })
    expect(connections.get(SITE, 'ETH_0_1')?.switchedOff).toEqual(['sign'])
    expect(await silent()).toBe(false)

    await (await asked())?.settle('asked', { codes: ['ETH_0_1'], separate: false, decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['sign'] }] })
    expect(connections.get(SITE, 'ETH_0_1')?.switchedOff).toEqual([])
    expect(await silent()).toBe(true)
  })

  it('is not after the unchecked-source question took a group back', async () => {
    const { connect, connections, service, triage } = await connected()
    const site = createWalletSite({ service, triage, connections })
    const held = [{ code: 'ETH_0_1', group: 'sign', givenUnder: 'checked' }]
    const { heldCodeGrants } = await import('../../verifier/held-code-grants.js')
    const source = heldCodeGrants({
      use: { granted: () => held as never, hasGrantsSync: () => true, revoke: () => true, confirmGivenUnder: () => true },
      view: { describe: () => ({ code: 'ETH_0_1', title: 'ETH', definedBy: 'ETH', groups: [{ id: 'sign', words: 'sign', risk: 8 }] }) as never },
      iconOf: () => 'code-network',
      onRevoked: (origin, code, group) => { site.switched(origin, code, group, false) }
    })
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(true)
    await source.revoke(SITE, 'use:ETH_0_1:sign')
    expect((await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED))?.silent).toBe(false)
  })

  it('offers nothing for a question with no wallet code, or when no Account can answer one', async () => {
    const { connect } = await connected()
    expect(await connect.offer(SITE, 'shop.example', [{ code: 'IPFS_0_1', group: 'store' }], UNLOCKED)).toBeUndefined()
    const bare = await walletFixture()
    const none = createWalletConnect({ service: { ...bare.service, siteAddress: async () => ({ ok: false, reason: 'no-account' }) }, triage: bare.triage, connections: createConnections({ triage: bare.triage, log: () => {} }) })
    expect(await none.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED)).toBeUndefined()
  })
})

describe('what the question says', () => {
  it('names the address the site would be given, cut, and whose Account holds it', async () => {
    const { connect } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    expect(offer?.lines).toEqual([`Address: ${shortAddress(ETH_ADDRESS_0)} (Main account)`])
    expect(offer?.separateLabel).toBe('Use a separate address for this site')
  })

  it('names each code on its own line when several are asked, and offers no list then', async () => {
    const { connect } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', [...WALLET_ROWS, { code: 'BTC_0_1', group: 'addresses' }], { unlock: false, autoConnectOn: true })
    expect(offer?.lines.map((line) => line.split(':')[0])).toEqual(['Ethereum address', 'Bitcoin address'])
    expect(offer?.lists).toBeUndefined()
  })

  it('offers the lists of a single code when more than one is on, the default first and selected, each with the address it gives', async () => {
    const { connect } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    expect(offer?.lists?.code).toBe('ETH_0_1')
    expect(offer?.lists?.offers.length).toBeGreaterThan(1)
    expect(offer?.lists?.offers[0]?.id).toBe(offer?.lists?.selected)
    expect(offer?.lists?.offers[0]?.address).toBe(shortAddress(ETH_ADDRESS_0))
    // Two paths agree at index 0 (MetaMask and Ledger Live both start at m/44'/60'/0'/0/0); the legacy path does not.
    expect(new Set(offer?.lists?.offers.map((list) => list.address)).size).toBeGreaterThan(1)
  })

  it('draws nothing in the page: the offer is computed in main from the triage and holds no group id and no caller', async () => {
    const { connect } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    expect(JSON.stringify(offer)).not.toContain('"groupId"')
  })
})

describe('what is kept when the question is answered', () => {
  it('records the connection and keeps the main address when nothing else was chosen', async () => {
    const { connect, connections, triage } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED)
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false })
    expect(connections.get(SITE, 'ETH_0_1')).toMatchObject({ how: 'asked', switchedOff: [] })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toBeUndefined()
  })

  it('records a Level 4 connection as made by the rule', async () => {
    const { connect, connections } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, UNLOCKED)
    await offer?.settle('level-4', { codes: ['ETH_0_1'], separate: false })
    expect(connections.get(SITE, 'ETH_0_1')?.how).toBe('level-4')
  })

  it('gives the site an address of its own when asked, which no other site and not the main group holds', async () => {
    const { connect, connections, triage, service } = await connected()
    const main = await service.siteAddress(OTHER_SITE, 'ETH_0_1')
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: true })
    const own = choiceFor(triage.state(), SITE, 'ETH_0_1')
    expect(own?.groupId).not.toBe(MAIN_GROUP_ID)
    const given = await service.siteAddress(SITE, 'ETH_0_1')
    expect(given.ok && main.ok && given.address.index !== main.address.index).toBe(true)
    expect(connections.get(SITE, 'ETH_0_1')?.how).toBe('asked')
  })

  it('stores the list only when it differs from the one the site has, and refuses a list that is not on for the code', async () => {
    const { connect, triage, service } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    const [first, second] = offer?.lists?.offers ?? []
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false, listId: first?.id ?? '' })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toBeUndefined()
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false, listId: second?.id ?? '' })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toMatchObject({ groupId: MAIN_GROUP_ID, listId: second?.id })
    expect(await applyChoices({ service, triage }, SITE, new Map([['ETH_0_1', { listId: 'builtin:not-a-list' }]]), 'x')).toBe('refused')
  })

  it('ignores a code that was not asked and a list that is not the single code\'s', async () => {
    const { connect, connections } = await connected()
    const offer = await connect.offer(SITE, 'shop.example', WALLET_ROWS, { unlock: false, autoConnectOn: true })
    await offer?.settle('asked', { codes: ['BTC_0_1'], separate: true })
    expect(connections.list()).toEqual([])
  })
})

describe('what the question also names when a door\'s ask step noted it', () => {
  it('is a line under the noting Crypto\'s name, for that site and code only, until the note ends', async () => {
    const fixture = await walletFixture()
    const connections = createConnections({ triage: fixture.triage, log: () => {} })
    const also = createDoorAlso()
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections, also })
    const lines = async (principal: string, code: string) => (await connect.offer(principal, 'shop.example', [{ code, group: 'addresses' }], { unlock: false, autoConnectOn: true }))?.lines
    const end = also.note(SITE, 'BTC_0_1', 'Bitcoin', [{ label: 'Ordinals address', address: 'bc1pexampleordinalsaddress' }])
    expect(await lines(SITE, 'BTC_0_1')).toHaveLength(2)
    expect((await lines(SITE, 'BTC_0_1'))?.[1]).toMatch(/^Bitcoin \(as it names itself\) adds Ordinals address: bc1p/)
    expect(await lines(SITE, 'ETH_0_1')).toHaveLength(1)
    expect(await lines('https://third.example', 'BTC_0_1')).toHaveLength(1)
    end()
    expect(await lines(SITE, 'BTC_0_1')).toHaveLength(1)
  })

  it('puts the name of the Crypto that adds an address before its words, and never as the browser\'s own', async () => {
    const fixture = await walletFixture()
    const connections = createConnections({ triage: fixture.triage, log: () => {} })
    const also = createDoorAlso()
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections, also })
    also.note(SITE, 'BTC_0_1', 'Orivon', [{ label: 'Checked by Orivon', address: BTC_ADDRESS_0 }])
    const offer = await connect.offer(SITE, 'shop.example', [{ code: 'BTC_0_1', group: 'addresses' }], { unlock: false, autoConnectOn: true })
    expect(offer?.lines[1]).toBe(`Orivon (as it names itself) adds Checked by Orivon: ${shortAddress(BTC_ADDRESS_0)}`)
  })
})
