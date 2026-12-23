import { describe, expect, it } from 'vitest'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { isRowCarry, isSettingCarry } from '../../shipped-bundle/packet.js'
import type { PacketCarry, PacketListing } from '../../shipped-bundle/packet.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { carriedKeysOf, carriedSettingsOf } from '../carried-settings.js'
import { isSettingKey } from '../schema.js'
import { keptRetiredKeys } from '../settings-file.js'

const PACKET: PacketListing = {
  name: 'fixture',
  address: 'https://fixture.example',
  ids: ['page'],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [
    { from: 'old-row', declaration: 'page', record: 'fixture', setting: { key: 'earlier.row-switch', when: 'off', mode: 'off' } },
    { from: 'other-row', declaration: 'page', record: 'fixture', setting: { key: 'earlier.row-switch', when: 'off', mode: 'on' } },
    { from: 'no-setting-row', declaration: 'page', record: 'fixture' },
    { setting: 'earlier.page-switch', to: 'page' },
    { file: 'earlier-data', to: 'page' },
    { secret: 'fixture-credentials.json#the-key', to: 'page' }
  ]
}

const carrying = (...carries: PacketCarry[]): PacketListing => ({ ...PACKET, carries: carries })

describe('the settings the file keeps for what took them over', () => {
  it('lists the setting that switched a row and the setting a page is lent once, each key once, and nothing for a file or a secret', () => {
    expect([...carriedSettingsOf([PACKET])].sort()).toEqual(['earlier.page-switch', 'earlier.row-switch'])
  })

  it('lists nothing for a packet with no carries', () => {
    expect(carriedSettingsOf([{ name: PACKET.name, address: PACKET.address, ids: PACKET.ids, publisher: PACKET.publisher }])).toEqual([])
  })
})

describe('the keys a carry may name', () => {
  it('refuses a setting of this build, so the person\'s choice keeps reading as theirs', () => {
    const packet = carrying({ setting: 'network.tunnel.everywhere', to: 'page' }, { from: 'row', declaration: 'page', record: 'fixture', setting: { key: 'appearance.theme', when: 'dark', mode: 'off' } })
    expect(isSettingKey('network.tunnel.everywhere') && isSettingKey('appearance.theme')).toBe(true)
    expect(carriedSettingsOf([packet])).toEqual([])
    expect(keptRetiredKeys()).not.toContain('network.tunnel.everywhere')
  })

  it('refuses the two settings the registry keeps for its own migrations', () => {
    const packet = carrying({ setting: 'web3.scoreProvider', to: 'page' }, { setting: 'web3.loadOrder', to: 'page' }, { from: 'row', declaration: 'page', record: 'fixture', setting: { key: 'web3.loadOrder', when: 'x', mode: 'on' } })
    expect(carriedKeysOf([packet])).toEqual({ rows: new Set(), pages: new Set(), doors: new Set() })
  })

  it('refuses a key two pages are lent, in one packet or in two, and leaves a key named once', () => {
    const second: PacketListing = { ...PACKET, name: 'second', address: 'https://second.example', carries: [{ setting: 'earlier.shared', to: 'page' }, { setting: 'earlier.alone', to: 'page' }] }
    const first = carrying({ setting: 'earlier.shared', to: 'page' }, { setting: 'earlier.twice', to: 'page' }, { setting: 'earlier.twice', to: 'other' })
    expect([...carriedKeysOf([first, second]).pages]).toEqual(['earlier.alone'])
  })

  it('refuses a key that both switched a row and is lent to a page, so the page is not given what the row\'s move reads', () => {
    const packet = carrying({ from: 'row', declaration: 'page', record: 'fixture', setting: { key: 'earlier.both', when: 'off', mode: 'off' } }, { setting: 'earlier.both', to: 'page' })
    expect(carriedKeysOf([packet])).toEqual({ rows: new Set(), pages: new Set(), doors: new Set() })
    expect(rowCarriesOf([packet]).map((carry) => carry.setting)).toEqual([undefined])
  })

  it('leaves a row\'s setting only while it is an accepted one', () => {
    expect(rowCarriesOf([PACKET]).map((carry) => carry.setting?.key)).toEqual(['earlier.row-switch', 'earlier.row-switch', undefined])
    expect(rowCarriesOf([carrying({ from: 'row', declaration: 'page', record: 'fixture', setting: { key: 'web3.scoreProvider', when: 'x', mode: 'off' } })]).map((carry) => carry.setting)).toEqual([undefined])
  })
})

describe('a setting a package\'s own door reads', () => {
  it('is kept in the file until the door drops it, and never a setting of this build, one the registry keeps, or a key lent or switching a row', () => {
    expect(carriedSettingsOf([carrying({ keeps: 'earlier.door-switch' })])).toEqual(['earlier.door-switch'])
    const packet = carrying({ keeps: 'appearance.theme' }, { keeps: 'web3.loadOrder' }, { keeps: 'earlier.lent' }, { setting: 'earlier.lent', to: 'page' }, { keeps: 'earlier.row' }, { from: 'row', declaration: 'page', record: 'fixture', setting: { key: 'earlier.row', when: 'off', mode: 'off' } })
    expect([...carriedKeysOf([packet]).doors]).toEqual([])
  })
})

describe('the build\'s own listings', () => {
  it('carry no key a setting of this build is, nor one the registry keeps, and lend each key to one page alone', () => {
    const carries = PREINSTALLED_PACKETS.flatMap((packet) => packet.carries ?? [])
    const lent = carries.filter(isSettingCarry).map((carry) => carry.setting)
    const switches = carries.filter(isRowCarry).flatMap((carry) => carry.setting === undefined ? [] : [carry.setting.key])
    for (const key of [...lent, ...switches]) {
      expect(isSettingKey(key), `${key} is a setting of this build`).toBe(false)
      expect(['web3.scoreProvider', 'web3.loadOrder'], `${key} is the registry's`).not.toContain(key)
    }
    expect(new Set(lent).size, 'a key is lent to one page by one carry').toBe(lent.length)
    expect(lent.filter((key) => switches.includes(key)), 'a key that switched a row is lent to no page').toEqual([])
    const { rows, pages } = carriedKeysOf()
    expect([...pages].sort(), 'every carried key is accepted').toEqual([...lent].sort())
    expect([...rows].sort()).toEqual([...new Set(switches)].sort())
  })
})
