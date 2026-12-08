import { afterEach, describe, expect, it } from 'vitest'
import { useEngineSource } from '../../browsing/search-engines.js'
import { SHIPPED_WEB2, SHIPPED_WEB3, rowOf } from '../../browsing/tests/shipped-engines.js'
import { DEFAULT_LOAD_ORDER, ipfsSourceOf } from '../../../protocols/resolution/load-order.js'
import { SETTINGS, describeSettings, isSettingKey, validateSetting } from '../schema.js'
import type { SettingSpec } from '../schema.js'

describe('validateSetting', () => {
  const enumSpec: SettingSpec = { kind: 'enum', options: ['a', 'b'], default: 'a' }
  const boolSpec: SettingSpec = { kind: 'bool', default: false }
  const intSpec: SettingSpec = { kind: 'int', default: 5, min: 1, max: 10 }
  const textSpec: SettingSpec = { kind: 'text', default: '', maxLength: 5, check: (value) => !value.includes('!') }

  it('accepts an enum option and nothing else', () => {
    expect(validateSetting(enumSpec, 'b')).toBe('b')
    for (const bad of ['c', '', 'A', 1, null, undefined, {}, ['a']]) expect(validateSetting(enumSpec, bad)).toBeUndefined()
  })

  it('accepts a boolean and not its lookalikes', () => {
    expect(validateSetting(boolSpec, true)).toBe(true)
    for (const bad of ['true', 1, 0, null, undefined]) expect(validateSetting(boolSpec, bad)).toBeUndefined()
  })

  it('accepts an integer inside its bounds', () => {
    expect(validateSetting(intSpec, 1)).toBe(1)
    expect(validateSetting(intSpec, 10)).toBe(10)
    for (const bad of [0, 11, 2.5, NaN, Infinity, '5', null]) expect(validateSetting(intSpec, bad)).toBeUndefined()
  })

  it('accepts text within its length and its check', () => {
    expect(validateSetting(textSpec, 'hello')).toBe('hello')
    expect(validateSetting(textSpec, '')).toBe('')
    for (const bad of ['toolong', 'no!', 5, null]) expect(validateSetting(textSpec, bad)).toBeUndefined()
  })
})

describe('the search engine settings', () => {
  let stop: (() => void) | undefined
  afterEach(() => { stop?.(); stop = undefined })
  const SITE = 'https://site.eth#search'

  it('keep every value an earlier build wrote while the registry is not up: an engine\'s short id, and custom, for the start to rewrite as its row\'s id; and nothing as the choice of the first engine open', () => {
    for (const value of ['duckduckgo', 'google', 'brave', 'custom', '']) expect(validateSetting(SETTINGS['search.engine'], value), value).toBe(value)
    expect(validateSetting(SETTINGS['search.web3Engine'], 'explore')).toBe('explore')
    expect(validateSetting(SETTINGS['search.web3Engine'], '')).toBe('')
  })

  it('take the id of an engine a site added, and refuse a short id once the registry is up', () => {
    stop = useEngineSource({ web2: () => [...SHIPPED_WEB2, { id: SITE, label: 'Site search', template: 'https://search.example/?q=%s', origin: 'https://site.eth' }], web3: () => SHIPPED_WEB3 })
    expect(validateSetting(SETTINGS['search.engine'], SITE)).toBe(SITE)
    expect(validateSetting(SETTINGS['search.engine'], 'duckduckgo')).toBeUndefined()
    expect(validateSetting(SETTINGS['search.engine'], 'x'.repeat(1101))).toBeUndefined()
  })

  it('keep an engine that is turned off as the choice, which is the default again when it is on', () => {
    let engines = SHIPPED_WEB2
    stop = useEngineSource({ web2: () => engines, web3: () => SHIPPED_WEB3 })
    expect(validateSetting(SETTINGS['search.engine'], rowOf('bing'))).toBe(rowOf('bing'))
    engines = SHIPPED_WEB2.filter((engine) => engine.id !== rowOf('bing'))
    expect(validateSetting(SETTINGS['search.engine'], rowOf('bing'))).toBe(rowOf('bing'))
  })

  it('are described as text, so the page is told no list of engines that could go stale', () => {
    const described = describeSettings().filter((setting) => setting.key === 'search.engine' || setting.key === 'search.web3Engine')
    expect(described).toEqual([
      { key: 'search.web3Engine', kind: 'text', default: '', maxLength: 1100 },
      { key: 'search.engine', kind: 'text', default: '', maxLength: 1100 }
    ])
  })
})

describe('the settings schema', () => {
  it('gives every setting a default that its own validator accepts', () => {
    for (const key of Object.keys(SETTINGS) as Array<keyof typeof SETTINGS>) {
      expect(validateSetting(SETTINGS[key], SETTINGS[key].default), key).toBe(SETTINGS[key].default)
    }
  })

  it('knows its keys, and only its own', () => {
    expect(isSettingKey('appearance.theme')).toBe(true)
    for (const key of ['toString', '__proto__', 'constructor', 'nope', '', 5, null]) expect(isSettingKey(key)).toBe(false)
  })

  it('describes every setting without a function, so it can cross IPC', () => {
    const description = describeSettings()

    expect(description.map((d) => d.key).sort()).toEqual(Object.keys(SETTINGS).sort())
    expect(JSON.parse(JSON.stringify(description))).toEqual(description)
  })

  it('only offers the custom search engine a usable template', () => {
    expect(validateSetting(SETTINGS['search.customUrl'], 'https://search.example/?q=%s')).toBe('https://search.example/?q=%s')
    expect(validateSetting(SETTINGS['search.customUrl'], 'https://%s.example/')).toBeUndefined()
    expect(validateSetting(SETTINGS['search.customUrl'], 'http://search.example/?q=%s')).toBeUndefined()
  })

  it('searches the Web3 by default with the first engine on, and keeps the Web2 engine apart under its own key', () => {
    expect(SETTINGS['search.mode']).toMatchObject({ kind: 'enum', default: 'web3', options: ['web3', 'web2'], labels: { web3: 'Web3', web2: 'Web2' } })
    expect(SETTINGS['search.web3Engine']).toMatchObject({ kind: 'text', default: '' })
    expect(SETTINGS['search.engine']).toMatchObject({ kind: 'text', default: '' })
    expect(validateSetting(SETTINGS['search.mode'], 'web2')).toBe('web2')
    expect(validateSetting(SETTINGS['search.mode'], 'web4')).toBeUndefined()
  })

  it('pins an extension installed from now on only when asked, and keeps the older setting for one with no recorded pin', () => {
    expect(SETTINGS['extensions.pinInstalled']).toEqual({ kind: 'bool', default: false })
    expect(SETTINGS['extensions.pinNew'].default).toBe(true)
  })

  it('loads no integration from a folder until the person turns it on', () => {
    expect(SETTINGS['developer.unpackedIntegrations']).toEqual({ kind: 'bool', default: false })
    expect(validateSetting(SETTINGS['developer.unpackedIntegrations'], true)).toBe(true)
    expect(validateSetting(SETTINGS['developer.unpackedIntegrations'], 'on')).toBeUndefined()
  })

  it('shows the Extensions button from the first start', () => {
    expect(SETTINGS['toolbar.extensions'].default).toBe('always')
  })

  it('offers the new tab background with your own picture last, so arrowing through the drop-down never passes it', () => {
    expect(SETTINGS['appearance.newTabBackground']).toMatchObject({ kind: 'enum', default: 'orivon', options: ['orivon', 'none', 'custom'] })
  })

  it('draws the new tab picture a little dimmed by default, and lets a person dim it to a fifth or lift it to nearly twice', () => {
    const spec = SETTINGS['appearance.newTabBrightness']
    expect(spec).toEqual({ kind: 'int', default: 80, min: 20, max: 180 })
    for (const good of [20, 55, 100, 180]) expect(validateSetting(spec, good)).toBe(good)
    for (const bad of [19, 181, 99.5, '100', null, NaN]) expect(validateSetting(spec, bad)).toBeUndefined()
    expect(describeSettings().find((d) => d.key === 'appearance.newTabBrightness')).toEqual({ key: 'appearance.newTabBrightness', kind: 'int', default: 80, min: 20, max: 180 })
  })

  // The browser's own order holds no IPFS row: the package that serves IPFS declares its node row On and its gateways row asked (`carried-modes.test.ts`, the package's `declaration.test.ts`).
  it('leaves the load order to the registry, and reads IPFS from a lookup service unless told otherwise', () => {
    expect('web3.loadOrder' in SETTINGS).toBe(false)
    expect('web3.ipfsSource' in SETTINGS).toBe(false)
    expect(ipfsSourceOf(DEFAULT_LOAD_ORDER)).toBeUndefined()
    expect(SETTINGS['web3.ipfsLookupService']).toEqual({ kind: 'bool', default: true })
  })

  it('keeps published sites announced until the person turns that off', () => {
    expect(SETTINGS['web3.ipfsKeepAnnounced']).toEqual({ kind: 'bool', default: true })
    expect(validateSetting(SETTINGS['web3.ipfsKeepAnnounced'], false)).toBe(false)
  })

  it('keeps the names pages read findable until the person turns that off, and takes only a boolean', () => {
    expect(SETTINGS['web3.ipfsKeepReadNames']).toEqual({ kind: 'bool', default: true })
    expect(validateSetting(SETTINGS['web3.ipfsKeepReadNames'], false)).toBe(false)
    expect(validateSetting(SETTINGS['web3.ipfsKeepReadNames'], 'yes')).toBeUndefined()
  })

  it('opens a port for published sites until the person turns that off, and takes only a boolean', () => {
    expect(SETTINGS['web3.ipfsOpenPort']).toEqual({ kind: 'bool', default: true })
    expect(validateSetting(SETTINGS['web3.ipfsOpenPort'], false)).toBe(false)
    expect(validateSetting(SETTINGS['web3.ipfsOpenPort'], 'yes')).toBeUndefined()
  })

  it('has no relay to publish through until the person sets one, and takes only a public libp2p address with a relay id', () => {
    const relay = SETTINGS['web3.ipfsPublishRelay']
    expect(relay).toMatchObject({ kind: 'text', default: '' })
    const address = '/dns4/relay.example.org/tcp/443/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
    expect(validateSetting(relay, '')).toBe('')
    expect(validateSetting(relay, address)).toBe(address)
    expect(validateSetting(relay, '/dns4/relay.example.org/tcp/443')).toBeUndefined()
    expect(validateSetting(relay, 'https://relay.example.org')).toBeUndefined()
    expect(validateSetting(relay, '/ip4/127.0.0.1/tcp/4001/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja')).toBeUndefined()
  })

  it('leaves the Ethereum test networks off unless the person turns them on', () => {
    expect(SETTINGS['developer.ethTestnets']).toEqual({ kind: 'bool', default: false })
    expect(validateSetting(SETTINGS['developer.ethTestnets'], true)).toBe(true)
    expect(validateSetting(SETTINGS['developer.ethTestnets'], 'on')).toBeUndefined()
  })

  it('opens gateway addresses as .eth names unless told not to', () => {
    expect(SETTINGS['web3.ethGatewayRedirect']).toEqual({ kind: 'bool', default: true })
  })

  it('asks Orivon\'s Ethereum servers unless the person chose their own, and keeps no address by default', () => {
    expect(SETTINGS['web3.ethServers']).toMatchObject({ kind: 'enum', options: ['orivon', 'custom'], default: 'orivon', labels: { orivon: "Orivon's servers", custom: 'Your own servers' } })
    expect(SETTINGS['web3.ethRpcs']).toMatchObject({ kind: 'text', default: '' })
    expect(SETTINGS['web3.ethBeacon']).toMatchObject({ kind: 'text', default: '' })
    expect(validateSetting(SETTINGS['web3.ethRpcs'], 'https://mainnet.example/v3/FAKE-KEY\nhttp://127.0.0.1:8545')).toBe('https://mainnet.example/v3/FAKE-KEY\nhttp://127.0.0.1:8545')
    expect(validateSetting(SETTINGS['web3.ethRpcs'], 'http://mainnet.example/')).toBeUndefined()
    expect(validateSetting(SETTINGS['web3.ethBeacon'], 'https://beacon.example/?key=1')).toBeUndefined()
  })
})

describe('the softening setting', () => {
  it('softens high-risk requests for a Level 4 site unless told otherwise', () => {
    expect(SETTINGS['consent.softenForLevel4']).toEqual({ kind: 'bool', default: true })
  })
})

describe('the wallet connection setting', () => {
  it('connects a Level 4 site without a question unless told otherwise', () => {
    expect(SETTINGS['wallet.connectAtLevel4']).toEqual({ kind: 'bool', default: true })
  })
})

describe('the Web3 Score settings', () => {
  it('has no provider setting: the registry of integrations lists the providers, and the file keeps a retired value only for it to read', () => {
    expect(isSettingKey('web3.scoreProvider')).toBe(false)
    expect(describeSettings().some((description) => description.key === ('web3.scoreProvider' as string))).toBe(false)
  })

  it('mixes the providers that are on unless the person turns it off', () => {
    expect(SETTINGS['web3.scoreMix']).toEqual({ kind: 'bool', default: true })
  })

  it('uses every provider\'s block list until the person names the providers whose list is off', () => {
    const spec = SETTINGS['web3.scoreFilterOff']
    expect(spec).toMatchObject({ kind: 'text', default: '' })
    expect(validateSetting(spec, 'https://first.example#first\nhttps://kann.example#kann')).toBe('https://first.example#first\nhttps://kann.example#kann')
    expect(validateSetting(spec, 'a\n\nb')).toBeUndefined()
  })
})

describe('the name relay\'s switch', () => {
  it('is a boolean the person turns on, off until then, and the renderer is told its description', () => {
    expect(SETTINGS['privacy.resolveBehindProxy']).toMatchObject({ kind: 'bool', default: false })
    expect(isSettingKey('privacy.resolveBehindProxy')).toBe(true)
    expect(describeSettings().find((description) => description.key === 'privacy.resolveBehindProxy')).toMatchObject({ kind: 'bool', default: false })
  })
})
