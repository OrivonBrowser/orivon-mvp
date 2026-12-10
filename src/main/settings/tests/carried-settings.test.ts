import { describe, expect, it } from 'vitest'
import type { PacketListing } from '../../shipped-bundle/packet.js'
import { carriedSettingsOf } from '../carried-settings.js'

const PACKET: PacketListing = {
  name: 'fixture',
  address: 'https://fixture.example',
  ids: ['page'],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  carries: [
    { from: 'old-row', declaration: 'page', record: 'fixture', setting: { key: 'earlier.row-switch', when: 'off', mode: 'off' } },
    { from: 'other-row', declaration: 'page', record: 'fixture' },
    { setting: 'earlier.page-switch', to: 'page' },
    { setting: 'earlier.row-switch', to: 'page', state: 'earlier-settings-move.json' },
    { file: 'earlier-data', to: 'page' },
    { secret: 'fixture-credentials.json#the-key', to: 'page' }
  ]
}

describe('the settings the file keeps for what took them over', () => {
  it('lists the setting that switched a row and the setting a page is lent once, each key once, and nothing for a file or a secret', () => {
    expect([...carriedSettingsOf([PACKET])].sort()).toEqual(['earlier.page-switch', 'earlier.row-switch'])
  })

  it('lists nothing for a packet with no carries', () => {
    expect(carriedSettingsOf([{ name: PACKET.name, address: PACKET.address, ids: PACKET.ids, publisher: PACKET.publisher }])).toEqual([])
  })
})
