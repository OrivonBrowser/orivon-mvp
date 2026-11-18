import { describe, expect, it, vi } from 'vitest'
import { followIpfsSettings, ipfsSettingReaders } from '../ipfs-node-settings.js'
import type { SettingChange, SettingsStore } from '../../settings/settings-store.js'

function followed (publishing: boolean) {
  const calls: string[] = []
  let listener: ((change: SettingChange) => void) | undefined
  const settings = { onChange: (next: (change: SettingChange) => void) => { listener = next; return () => {} } } as Pick<SettingsStore, 'onChange'>
  followIpfsSettings(settings, {
    publishing: publishing ? { settingsChanged: () => { calls.push('publishing') } } : undefined,
    port: { changed: () => { calls.push('port') } },
    changed: (setting) => { calls.push(setting) }
  })
  const change = (key: string): string[] => {
    calls.length = 0
    listener?.({ key } as SettingChange)
    return [...calls]
  }
  return { change }
}

describe('followIpfsSettings', () => {
  it('starts again, in order, what each of the five settings is published or mapped by', () => {
    const { change } = followed(true)
    expect(change('web3.ipfsLookupService')).toEqual(['lookupService'])
    expect(change('web3.ipfsPublishRelay')).toEqual(['publishing', 'relay'])
    expect(change('web3.ipfsKeepAnnounced')).toEqual(['publishing', 'port', 'announce'])
    expect(change('web3.ipfsKeepReadNames')).toEqual(['names'])
    expect(change('web3.ipfsOpenPort')).toEqual(['publishing', 'port', 'port'])
  })

  it('still restarts the node and the port while nothing publishes yet', () => {
    expect(followed(false).change('web3.ipfsKeepAnnounced')).toEqual(['port', 'announce'])
  })

  it('leaves every other setting alone, whatever its name starts with', () => {
    const { change } = followed(true)
    expect(change('web3.ipfsGatewayRedirect')).toEqual([])
    expect(change('web3.swarmNode')).toEqual([])
    expect(change('constructor')).toEqual([])
  })
})

describe('ipfsSettingReaders', () => {
  it('reads each setting at each ask, so a change reaches the next start', () => {
    const values: Record<string, unknown> = { 'web3.ipfsLookupService': true, 'web3.ipfsPublishRelay': '', 'web3.ipfsKeepAnnounced': true, 'web3.ipfsKeepReadNames': true, 'web3.ipfsOpenPort': true }
    const get = vi.fn((key: string) => values[key])
    const readers = ipfsSettingReaders({ get: get as SettingsStore['get'] })
    expect(readers.ipfsOpenPort()).toBe(true)
    values['web3.ipfsOpenPort'] = false
    values['web3.ipfsPublishRelay'] = '/dns4/relay.example/tcp/4001/p2p/QmRelay'
    expect(readers.ipfsOpenPort()).toBe(false)
    expect(readers.ipfsPublishRelay()).toBe('/dns4/relay.example/tcp/4001/p2p/QmRelay')
    expect([readers.ipfsLookupService(), readers.ipfsKeepAnnounced(), readers.ipfsKeepReadNames()]).toEqual([true, true, true])
  })
})
