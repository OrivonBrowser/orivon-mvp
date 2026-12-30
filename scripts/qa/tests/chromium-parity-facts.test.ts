import { describe, expect, it } from 'vitest'
import { differencesOf, factsOf, problemsOf, referenceText } from '../../../test/support/chromium-parity/facts.mjs'

const headers = Object.fromEntries(['/', '/frame', '/collect.js', '/part', '/worker.js', '/from-worker'].map((path) => [path, { host: 'parity.example', 'user-agent': 'Chrome/152.0.7977.82' }]))

describe('factsOf', () => {
  it('drops what says nothing of the browser and keeps only the major of a build number', () => {
    const facts = factsOf({ groups: { userAgentData: { uaFullVersion: '"152.0.7977.82"' } }, headers })
    expect(facts['userAgentData']).toEqual({ uaFullVersion: '"152.x"' })
    expect(facts['request /']).toEqual({ 'user-agent': 'Chrome/152.x' })
  })

  it('fails on a page that failed, and on a request the server never had', () => {
    expect(() => factsOf({ failed: 'boom', headers })).toThrow('boom')
    expect(() => factsOf({ groups: {}, headers: {} })).toThrow('no request for /')
  })
})

describe('differencesOf', () => {
  it('names each differing member, and a group one side lacks as one', () => {
    const found = differencesOf({ window: { a: '1', b: '1' }, gone: { x: '1' } }, { window: { a: '1', b: '2', c: '1' } })
    expect([...found.keys()].sort()).toEqual(['gone/*', 'window/b', 'window/c'])
  })
})

describe('problemsOf', () => {
  const chromium = { window: { a: '1' }, chrome: { csi: 'f0' } }
  const orivon = { window: { a: '1', orivon: '=object' }, chrome: { csi: 'f0~' } }
  const written = [{ why: 'x', differs: { 'window/orivon': '=object', 'chrome/csi': 'f0~' } }]

  it('passes when every difference is written down with its value', () => {
    expect(problemsOf(chromium, orivon, written, 'linux')).toEqual([])
  })

  it('fails on a difference nobody wrote down, on a changed value and on an entry that no longer differs', () => {
    expect(problemsOf(chromium, orivon, [], 'linux')).toHaveLength(2)
    expect(problemsOf(chromium, { ...orivon, chrome: { csi: 'f0!' } }, written, 'linux')[0]).toContain('changed')
    expect(problemsOf(chromium, chromium, written, 'linux')).toEqual(['no longer differs "window/orivon"', 'no longer differs "chrome/csi"'])
  })

  it('compares off Linux only what Chromium keeps the same on every system', () => {
    expect(problemsOf(chromium, orivon, [], 'darwin')).toEqual([expect.stringContaining('"chrome/csi"') as unknown])
  })
})

describe('referenceText', () => {
  it('is JSON with one sorted line per group', () => {
    const text = referenceText('152.0.7977.82', { b: { z: '1', a: '2' }, a: { x: '1' } })
    expect(JSON.parse(text)).toEqual({ chromium: '152.0.7977.82', groups: { a: { x: '1' }, b: { a: '2', z: '1' } } })
    expect(text.split('\n')).toContain('  "b": {"a":"2","z":"1"}')
  })
})
