import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder } from '../../../protocols/resolution/load-order.js'
import { SETTINGS, isSettingKey } from '../schema.js'
import { NYM_HELD_SETTINGS, everywhereBeforeReady, forceSettingsFile, readSettingBeforeReady, retiredFromFile, settingsFileProblem, settingsFromFile } from '../settings-file.js'

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orivon-settings-file-'))
  file = join(dir, 'settings.json')
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('settingsFromFile', () => {
  it('keeps what differs from the default, drops what the schema refuses and counts it', () => {
    const { overrides, dropped } = settingsFromFile({ version: 1, values: { 'privacy.globalPrivacyControl': false, 'privacy.doNotTrack': false, 'appearance.theme': 'neon', 'nope': 1 } })
    expect([...overrides]).toEqual([['privacy.globalPrivacyControl', false]])
    expect(dropped).toBe(2)
  })

  it('lets a file that never named the update check follow the default, which is on, and keeps an explicit off', () => {
    expect(SETTINGS['updates.check']).toMatchObject({ default: true })
    for (const version of [1, 2]) {
      expect(settingsFromFile({ version, values: { 'appearance.theme': 'dark' } }).overrides.has('updates.check')).toBe(false)
      expect([...settingsFromFile({ version, values: { 'updates.check': true } }).overrides]).not.toContainEqual(['updates.check', true])
      expect(settingsFromFile({ version, values: { 'updates.check': false } }).overrides.get('updates.check')).toBe(false)
    }
  })

  it('reads a number setting within its bounds, and drops one that is out of them or not a whole number', () => {
    expect(settingsFromFile({ version: 2, values: { 'appearance.newTabBrightness': 40 } }).overrides.get('appearance.newTabBrightness')).toBe(40)
    expect(settingsFromFile({ version: 2, values: { 'appearance.newTabBrightness': 80 } }).overrides.has('appearance.newTabBrightness')).toBe(false)
    expect(settingsFromFile({ version: 2, values: { 'appearance.newTabBrightness': 100 } }).overrides.get('appearance.newTabBrightness')).toBe(100)
    for (const bad of [5, 500, 40.5, '40']) {
      expect(settingsFromFile({ version: 2, values: { 'appearance.newTabBrightness': bad } })).toEqual({ overrides: new Map(), dropped: 1 })
    }
  })

  describe('the retired load order and IPFS source', () => {
    const read = (values: Record<string, unknown>) => settingsFromFile({ version: 2, values })
    const retired = (values: Record<string, unknown>) => retiredFromFile({ version: 2, values })

    it('keeps the order verbatim apart from the settings, and never counts it as refused', () => {
      const own = encodeLoadOrder(DEFAULT_LOAD_ORDER.slice().reverse())
      expect(read({ 'web3.loadOrder': own, 'appearance.theme': 'dark' })).toEqual({ overrides: new Map([['appearance.theme', 'dark']]), dropped: 0 })
      expect(retired({ 'web3.loadOrder': own })).toEqual(new Map([['web3.loadOrder', own]]))
      expect(retired({ 'web3.loadOrder': 'not an order' })).toEqual(new Map([['web3.loadOrder', 'not an order']]))
    })

    it('keeps the IPFS source as the file gave it, whatever it holds, writes no order of its own for it, and never counts it as refused', () => {
      for (const source of ['gateways', 'node', 'pigeons']) {
        expect(read({ 'web3.ipfsSource': source })).toEqual({ overrides: new Map(), dropped: 0 })
        expect(retired({ 'web3.ipfsSource': source })).toEqual(new Map([['web3.ipfsSource', source]]))
      }
      expect(retiredFromFile({ version: 1, values: { 'web3.ipfsSource': 'gateways' } })).toEqual(new Map([['web3.ipfsSource', 'gateways']]))
    })

    it('keeps both when the file holds an order of its own and a source', () => {
      const own = encodeLoadOrder(DEFAULT_LOAD_ORDER)
      expect(retired({ 'web3.ipfsSource': 'gateways', 'web3.loadOrder': own })).toEqual(new Map([['web3.ipfsSource', 'gateways'], ['web3.loadOrder', own]]))
    })
  })

  describe('a switch a package\'s row took over', () => {
    const parsed = { version: 2, values: { 'web3.swarmNode': false, 'appearance.theme': 'dark' } }

    it('is kept verbatim apart from the settings until the row has been given its mode, and never counted as refused', () => {
      expect(settingsFromFile(parsed)).toEqual({ overrides: new Map([['appearance.theme', 'dark']]), dropped: 0 })
      expect(retiredFromFile(parsed)).toEqual(new Map([['web3.swarmNode', false]]))
    })

    it('is no setting of this build: the schema does not list it, so nothing can set it again', () => {
      expect(isSettingKey('web3.swarmNode')).toBe(false)
    })
  })

  describe('the retired Web3 Score provider', () => {
    it('is kept verbatim apart from the settings, and never counted as refused', () => {
      const parsed = { version: 2, values: { 'web3.scoreProvider': 'https://example.com/score', 'appearance.theme': 'dark' } }
      expect(settingsFromFile(parsed)).toEqual({ overrides: new Map([['appearance.theme', 'dark']]), dropped: 0 })
      expect(retiredFromFile(parsed)).toEqual(new Map([['web3.scoreProvider', 'https://example.com/score']]))
    })

    it('keeps the empty text of a person who asked nobody, and a value of any type, exactly as the file holds it', () => {
      expect(retiredFromFile({ version: 1, values: { 'web3.scoreProvider': '' } })).toEqual(new Map([['web3.scoreProvider', '']]))
      expect(retiredFromFile({ version: 1, values: { 'web3.scoreProvider': 7 } })).toEqual(new Map([['web3.scoreProvider', 7]]))
    })

    it('holds nothing for a file without it, and for text that is not a settings file of this version', () => {
      expect(retiredFromFile({ version: 2, values: { 'appearance.theme': 'dark' } }).size).toBe(0)
      for (const parsed of [null, 'x', [], { version: 9, values: { 'web3.scoreProvider': '' } }, { version: 1 }]) expect(retiredFromFile(parsed).size).toBe(0)
    })
  })

  it('holds nothing for text that is not a settings file of this version', () => {
    for (const parsed of [null, 'x', [], { version: 2, values: {} }, { version: 1 }, { version: 1, values: 3 }]) {
      expect(settingsFromFile(parsed)).toEqual({ overrides: new Map(), dropped: 0 })
    }
  })
})

describe('readSettingBeforeReady', () => {
  it('reads a saved value', async () => {
    await writeFile(file, JSON.stringify({ version: 1, values: { 'privacy.globalPrivacyControl': false } }))
    expect(readSettingBeforeReady(file, 'privacy.globalPrivacyControl')).toBe(false)
  })

  it('answers the default for a missing file, a corrupt one and a value that is not there', async () => {
    expect(readSettingBeforeReady(join(dir, 'none.json'), 'privacy.globalPrivacyControl')).toBe(true)
    await writeFile(file, '{ not json')
    expect(readSettingBeforeReady(file, 'privacy.globalPrivacyControl')).toBe(true)
    await writeFile(file, JSON.stringify({ version: 1, values: { 'appearance.theme': 'dark' } }))
    expect(readSettingBeforeReady(file, 'privacy.globalPrivacyControl')).toBe(true)
  })

  it('answers the default for a value the schema refuses', async () => {
    await writeFile(file, JSON.stringify({ version: 1, values: { 'privacy.globalPrivacyControl': 'off' } }))
    expect(readSettingBeforeReady(file, 'privacy.globalPrivacyControl')).toBe(true)
  })
})

describe('everywhereBeforeReady', () => {
  it('is off for a missing file and the saved value for a good one', async () => {
    expect(everywhereBeforeReady(join(dir, 'none.json'))).toBe(false)
    await writeFile(file, JSON.stringify({ version: 2, values: {} }))
    expect(everywhereBeforeReady(file)).toBe(false)
    await writeFile(file, JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': true } }))
    expect(everywhereBeforeReady(file)).toBe(true)
  })

  it('is on for a file that is there and cannot be used: broken text, a version this build does not read, or not a settings file', async () => {
    for (const text of ['{ not json', JSON.stringify({ version: 9, values: {} }), JSON.stringify([]), JSON.stringify({ version: 2 })]) {
      await writeFile(file, text)
      expect(settingsFileProblem(file), text).toBe('unreadable')
      expect(everywhereBeforeReady(file), text).toBe(true)
    }
  })
})

describe('forceSettingsFile', () => {
  it('holds the forced choices and keeps the rest, the values an earlier version left for what took a setting over included, so a private session reads them as its profile does', async () => {
    await writeFile(file, JSON.stringify({ version: 2, values: { 'web3.ipfsLookupService': false, 'web3.loadOrder': '[]', 'appearance.theme': 'dark', 'unknown.key': 1 } }))
    forceSettingsFile(file, NYM_HELD_SETTINGS)
    const written: unknown = JSON.parse(readFileSync(file, 'utf8'))
    expect(retiredFromFile(written).get('web3.ipfsLookupService')).toBe(false)
    expect(retiredFromFile(written).get('web3.loadOrder')).toBe('[]')
    const { overrides } = settingsFromFile(written)
    expect(overrides.get('appearance.theme')).toBe('dark')
    expect(overrides.get('network.tunnel.everywhere')).toBe(true)
    expect(overrides.has('unknown.key' as never)).toBe(false)
  })
})
