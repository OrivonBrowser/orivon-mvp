import { describe, expect, it } from 'vitest'
import { chainServers } from '../chain-servers.js'
import { GNOSIS_ENDPOINTS } from '../endpoints.js'
import type { SettingsStore } from '../../settings/settings-store.js'

const KEY = 'FAKE-KEY-0123456789abcdef'
const ETH_RPC = `https://mainnet.example.com/v3/${KEY}`
const GNOSIS_RPC = `https://gnosis.example.com/v3/${KEY}`

function settingsOf (values: Record<string, string>): Pick<SettingsStore, 'get'> {
  const defaults: Record<string, string> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '' }
  return { get: ((key: string) => values[key] ?? defaults[key]) as SettingsStore['get'] }
}

describe('chainServers', () => {
  it('asks Orivon\'s Gnosis Chain servers while the person chose them, whatever the other settings hold', () => {
    const servers = chainServers(settingsOf({ 'web3.ethRpcs': ETH_RPC, 'web3.gnosisRpcs': GNOSIS_RPC }), () => {})
    expect(servers.gnosisServers().executionRpcs).toEqual(GNOSIS_ENDPOINTS.executionRpcs)
  })

  it('reads the settings at each ask, so a changed choice reaches the next one', () => {
    const values: Record<string, string> = { 'web3.gnosisRpcs': GNOSIS_RPC }
    const servers = chainServers(settingsOf(values), () => {})
    expect(servers.gnosisServers().own.execution).toBe(false)
    values['web3.gnosisServers'] = 'custom'
    expect(servers.gnosisServers().executionRpcs).toEqual([GNOSIS_RPC])
    expect(servers.gnosisServers('orivon').executionRpcs).toEqual(GNOSIS_ENDPOINTS.executionRpcs)
  })

  it('notes the secret parts of the person\'s own servers of both chains at once, and again on each call', () => {
    const noted: string[] = []
    const servers = chainServers(settingsOf({ 'web3.ethServers': 'custom', 'web3.ethRpcs': ETH_RPC, 'web3.gnosisServers': 'custom', 'web3.gnosisRpcs': GNOSIS_RPC }), (secret) => { noted.push(secret) })
    expect(noted.filter((secret) => secret === KEY)).toHaveLength(2)
    servers.noteEthServers()
    servers.noteGnosisServers()
    expect(noted.filter((secret) => secret === KEY)).toHaveLength(4)
  })

  it('notes the address of a server of the person\'s even when the choice now is Orivon\'s: the addresses they typed stay out of the log', () => {
    const noted: string[] = []
    chainServers(settingsOf({ 'web3.ethRpcs': ETH_RPC }), (secret) => { noted.push(secret) })
    expect(noted).toContain(KEY)
  })
})
