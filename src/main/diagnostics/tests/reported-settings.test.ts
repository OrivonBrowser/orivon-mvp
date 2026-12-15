import { describe, expect, it } from 'vitest'
import { SETTINGS, type SettingKey } from '../../settings/schema.js'
import { channelOf, REPORTED_SETTINGS, reportedSettings } from '../diagnostics-facts.js'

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
    for (const key of ['appearance.theme', 'privacy.secureDns', 'web3.ethGatewayRedirect', 'updates.check', 'developer.tools', 'developer.unpackedIntegrations', 'consent.softenForLevel4', 'network.route.kind', 'network.nym.enabled', 'network.tunnel.everywhere']) expect(REPORTED_SETTINGS).toContain(key)
    for (const key of ['web3.scoreProvider', 'web3.ethRpcs', 'web3.ethBeacon', 'web3.gnosisRpcs', 'web3.gnosisBeacon', 'home.url', 'startup.pages', 'downloads.folder', 'performance.keepAwake']) expect(REPORTED_SETTINGS).not.toContain(key)
  })

  it('states neither chain\'s choice of servers: the carry resets those settings, so they would read Orivon\'s whatever the person chose', () => {
    for (const key of ['web3.ethServers', 'web3.gnosisServers']) expect(REPORTED_SETTINGS).not.toContain(key)
    const stated = reportedSettings(() => 'custom')
    for (const key of ['web3.ethServers', 'web3.gnosisServers']) expect(stated).not.toHaveProperty(key)
    expect(stated).toHaveProperty(['web3.ethGatewayRedirect'])
  })

  it('states neither of the earlier version\'s light client switches: nothing writes them now, so they would read as a live switch the package\'s row does not follow', () => {
    for (const key of ['web3.lightClient', 'web3.nodeLightClient']) expect(REPORTED_SETTINGS).not.toContain(key)
    const stated = reportedSettings(() => false)
    for (const key of ['web3.lightClient', 'web3.nodeLightClient']) expect(stated).not.toHaveProperty(key)
    // What the carry did with them stays stated: whether each was carried into the package's rows.
    for (const key of ['web3.lightClientCarried', 'web3.nodeLightClientCarried']) expect(stated).toHaveProperty(key, false)
  })

  it('leaves out exactly the choices of servers by their name and the earlier version\'s two light client switches, and keeps every other web3 switch and choice: a new one that ends in Servers must be decided, not dropped unseen', () => {
    const web3 = (Object.keys(SETTINGS) as SettingKey[]).filter((key) => key.startsWith('web3.') && (SETTINGS[key].kind === 'bool' || SETTINGS[key].kind === 'enum'))
    const left = web3.filter((key) => !REPORTED_SETTINGS.includes(key))
    expect(left).toEqual(['web3.lightClient', 'web3.nodeLightClient', 'web3.ethServers', 'web3.gnosisServers'])
    for (const key of ['web3.lightClientCarried', 'web3.nodeLightClientCarried', 'web3.scoreMix', 'web3.ethGatewayRedirect']) expect(REPORTED_SETTINGS).toContain(key)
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
    expect(values['web3.ethGatewayRedirect']).toBe(true)
  })
})
