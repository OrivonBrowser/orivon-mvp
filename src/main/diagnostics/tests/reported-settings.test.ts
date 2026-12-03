import { describe, expect, it } from 'vitest'
import { channelOf, REPORTED_SETTINGS, reportedOwnServers, reportedSettings } from '../diagnostics-facts.js'

describe('channelOf', () => {
  const base = { development: false, packaged: true, platform: 'linux', appImage: false }
  it('names how this copy runs', () => {
    expect(channelOf({ ...base, development: true })).toBe('development')
    expect(channelOf({ ...base, packaged: false })).toBe('source')
    expect(channelOf({ ...base, appImage: true })).toBe('appimage')
    expect(channelOf(base)).toBe('linux-package')
    expect(channelOf({ ...base, platform: 'win32' })).toBe('windows')
    expect(channelOf({ ...base, platform: 'darwin' })).toBe('macos')
  })
})

describe('reportedSettings', () => {
  it('lists the allowlist, and every web3 switch or choice, and no setting that is an address or text', () => {
    for (const key of ['appearance.theme', 'privacy.secureDns', 'web3.lightClient', 'web3.ethServers', 'web3.ethGatewayRedirect', 'updates.check', 'developer.tools', 'developer.unpackedIntegrations', 'consent.softenForLevel4', 'network.route.kind', 'network.nym.enabled', 'network.tunnel.everywhere']) expect(REPORTED_SETTINGS).toContain(key)
    for (const key of ['web3.scoreProvider', 'web3.ethRpcs', 'web3.ethBeacon', 'home.url', 'startup.pages', 'downloads.folder', 'performance.keepAwake']) expect(REPORTED_SETTINGS).not.toContain(key)
  })

  it('reports whether Gnosis Chain\'s servers are Orivon\'s or the person\'s, and never an address of theirs', () => {
    expect(REPORTED_SETTINGS).toContain('web3.gnosisServers')
    for (const key of ['web3.gnosisRpcs', 'web3.gnosisBeacon']) expect(REPORTED_SETTINGS).not.toContain(key)
  })

  it('counts the servers the person named for each chain, and carries no address', () => {
    const values: Record<string, string> = {
      'web3.ethServers': 'custom', 'web3.ethRpcs': 'https://eth.example/FAKE-KEY-1\nhttp://127.0.0.1:8545\n', 'web3.ethBeacon': '',
      'web3.gnosisServers': 'custom', 'web3.gnosisRpcs': 'https://gnosis.example/FAKE-KEY-2', 'web3.gnosisBeacon': 'https://beacon.example/FAKE-KEY-3'
    }
    const counts = reportedOwnServers((key) => values[key])
    expect(counts).toEqual({ ethereum: { execution: 2, beacon: 0 }, gnosis: { execution: 1, beacon: 1 } })
    expect(JSON.stringify(counts)).not.toContain('FAKE-KEY')
  })

  it('counts none while Orivon\'s servers are chosen, whatever addresses the settings still hold', () => {
    const values: Record<string, string> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': 'https://eth.example/k', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': 'https://gnosis.example/k', 'web3.gnosisBeacon': 'https://beacon.example' }
    expect(reportedOwnServers((key) => values[key])).toEqual({ ethereum: { execution: 0, beacon: 0 }, gnosis: { execution: 0, beacon: 0 } })
  })

  it('states how the new tab picture is chosen and how bright it is drawn, a number only for a setting that is one', () => {
    const values = reportedSettings((key) => key === 'appearance.newTabBrightness' ? 60 : key === 'appearance.newTabBackground' ? 'custom' : 'x')
    expect(values['appearance.newTabBrightness']).toBe(60)
    expect(values['appearance.newTabBackground']).toBe('custom')
    expect(reportedSettings(() => 60)).not.toHaveProperty('appearance.theme')
  })

  it('reads values only, and skips anything that is not a string or a flag', () => {
    const values = reportedSettings((key) => key === 'privacy.secureDns' ? 'quad9' : key === 'appearance.theme' ? 3 : true)
    expect(values['privacy.secureDns']).toBe('quad9')
    expect(values).not.toHaveProperty('appearance.theme')
    expect(values['web3.lightClient']).toBe(true)
  })
})
