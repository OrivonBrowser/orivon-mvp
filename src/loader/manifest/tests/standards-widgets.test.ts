// `Manifest.standards` and `Manifest.widgets`: the same stance as the integrations beside them.

import { describe, expect, it } from 'vitest'
import { INTEGRATION_LIMITS } from '../../../contracts/index.js'
import { parseManifest } from '../manifest.js'

const manifestWith = (fields: Record<string, unknown>): string => JSON.stringify({
  orivonApiVersion: 0, id: 'app.test', name: 'Test', version: '1.0.0', entry: 'index.html', capabilities: {}, ...fields
})

function read (fields: Record<string, unknown>) {
  const result = parseManifest(manifestWith(fields))
  if (!result.ok) throw new Error(result.reason)
  return result
}

function rejection (fields: Record<string, unknown>): string {
  const result = parseManifest(manifestWith(fields))
  if (result.ok) throw new Error('expected the manifest to be rejected, and it parsed instead')
  return result.reason
}

describe('manifest.standards', () => {
  it('reads codes back unchanged', () => {
    expect(read({ standards: ['BTC_NET_0_1', 'TRADE_0_1@bisq.eth'] }).manifest.standards).toEqual(['BTC_NET_0_1', 'TRADE_0_1@bisq.eth'])
  })

  it.each([
    ['not an array', 'BTC_0_1', 'standards must be an array'],
    ['empty', [], 'standards must not be empty'],
    ['a code of the wrong grammar', ['btc_0_1'], 'standards[0] is not a standard code'],
    ['a code that is not a string', [3], 'standards[0] must be a string'],
    ['a code twice', ['BTC_0_1', 'BTC_0_1'], 'standards lists "BTC_0_1" twice']
  ])('refuses a field that is %s', (_label, standards, reason) => {
    expect(rejection({ standards })).toContain(reason)
  })

  it('accepts exactly the most codes allowed', () => {
    const codes = Array.from({ length: INTEGRATION_LIMITS.standards }, (_, index) => `CODE${String(index)}_0_1`)
    expect(read({ standards: codes }).manifest.standards).toEqual(codes)
  })

  it('ignores the whole field past the most codes allowed, and says so', () => {
    const codes = Array.from({ length: INTEGRATION_LIMITS.standards + 1 }, (_, index) => `CODE${String(index)}_0_1`)
    const result = read({ standards: codes })
    expect(result.manifest.standards).toBeUndefined()
    expect(result.ignoredIntegrations).toEqual([expect.stringContaining('standards has 17 codes')])
  })

  it('is a known top-level field, so it is not reported as unknown', () => {
    expect(read({ standards: ['BTC_0_1'], integrations: [{ type: 'dashboard', id: 'h', name: 'H' }], widgets: [{ id: 'w', name: 'W', entry: 'w.html' }] }).ignoredFields).toEqual([])
  })
})

describe('manifest.widgets', () => {
  const widget = { id: 'price', name: 'Bitcoin price', entry: 'widgets/price.html', minWidth: 200, minHeight: 100 }

  it('reads widgets back unchanged', () => {
    expect(read({ widgets: [widget, { id: 'plain', name: 'Plain', entry: 'plain.html' }] }).manifest.widgets).toEqual([widget, { id: 'plain', name: 'Plain', entry: 'plain.html' }])
  })

  it.each([
    ['not an array', 'w', 'widgets must be an array'],
    ['empty', [], 'widgets must not be empty'],
    ['an entry that is not an object', [3], 'widgets[0] must be an object'],
    ['no entry page', [{ id: 'w', name: 'W' }], 'widgets[0].entry is required'],
    ['an entry page that leaves the bundle', [{ ...widget, entry: '../w.html' }], 'widgets[0].entry'],
    ['an entry page that is a URL', [{ ...widget, entry: 'https://a.example/w.html' }], 'widgets[0].entry'],
    ['an id with a capital', [{ ...widget, id: 'Price' }], 'widgets[0].id must be lower-case'],
    ['a minimum of zero', [{ ...widget, minWidth: 0 }], 'widgets[0].minWidth must be an integer'],
    ['a minimum that is not a number', [{ ...widget, minHeight: '10' }], 'widgets[0].minHeight must be an integer'],
    ['a repeated id', [widget, widget], 'widgets[1].id repeats an earlier widget']
  ])('refuses %s', (_label, widgets, reason) => {
    expect(rejection({ widgets })).toContain(reason)
  })

  it('skips a widget with a field it does not have, and loads the rest', () => {
    const result = read({ widgets: [{ ...widget, color: 'red' }, { id: 'plain', name: 'Plain', entry: 'plain.html' }] })
    expect(result.manifest.widgets).toEqual([{ id: 'plain', name: 'Plain', entry: 'plain.html' }])
    expect(result.ignoredIntegrations[0]).toContain('widgets[0] has an unrecognised field: "color"')
  })

  it('skips a widget whose id is past its bound, and loads the rest', () => {
    const result = read({ widgets: [{ ...widget, id: 'a'.repeat(INTEGRATION_LIMITS.idLength + 1) }, widget] })
    expect(result.manifest.widgets).toEqual([widget])
    expect(result.ignoredIntegrations[0]).toContain('widgets[0]: id is 41 characters')
  })

  it('skips a widget whose name is past its bound, and loads the rest', () => {
    const result = read({ widgets: [{ ...widget, name: 'n'.repeat(INTEGRATION_LIMITS.nameLength + 1) }, widget] })
    expect(result.manifest.widgets).toEqual([widget])
    expect(result.ignoredIntegrations[0]).toContain('name is 61 characters')
  })

  it('accepts exactly the most widgets allowed', () => {
    const widgets = Array.from({ length: INTEGRATION_LIMITS.widgets }, (_, index) => ({ id: `w${String(index)}`, name: 'W', entry: 'w.html' }))
    expect(read({ widgets }).manifest.widgets).toHaveLength(INTEGRATION_LIMITS.widgets)
  })

  it('ignores the whole field past the most widgets allowed, and says so', () => {
    const widgets = Array.from({ length: INTEGRATION_LIMITS.widgets + 1 }, (_, index) => ({ id: `w${String(index)}`, name: 'W', entry: 'w.html' }))
    const result = read({ widgets })
    expect(result.manifest.widgets).toBeUndefined()
    expect(result.ignoredIntegrations).toEqual([expect.stringContaining('widgets has 9 entries')])
  })
})
