import { beforeEach, describe, expect, it } from 'vitest'
import { createContext, runInContext } from 'node:vm'
import { installChromeObject } from '../chrome-object.js'

// Runs as source text in a page's own realm (a vm context here), exactly as the preload and the browser process hand it
// over: a closure variable would be a ReferenceError.
let page: any
const read = (code: string): any => runInContext(code, page)
const install = (): void => { read(`(${installChromeObject.toString()})()`) }

const START = 1_700_000_000_000

function documentOf ({ type = 'navigate', protocol = 'h2', paint = 216.4 as number | null } = {}): void {
  page = createContext({
    setTimeout,
    performance: {
      timing: { navigationStart: START, responseStart: START + 90, domContentLoadedEventEnd: START + 250, loadEventEnd: START + 400 },
      now: () => 612.5,
      getEntriesByType: (kind: string) => kind === 'navigation' ? [{ type, nextHopProtocol: protocol }] : [],
      getEntriesByName: (name: string) => name === 'first-paint' && paint !== null ? [{ startTime: paint }] : []
    }
  })
  read('globalThis.window = globalThis')
}

beforeEach(() => { documentOf() })

describe('installChromeObject', () => {
  it('gives a page Chromium\'s three members, in Chromium\'s order, on the object that is there', () => {
    read('window.chrome = { runtime: 1 }; window.before = window.chrome')
    install()
    expect(read('Object.keys(chrome)')).toEqual(['runtime', 'loadTimes', 'csi', 'app'])
    expect(read('chrome === before')).toBe(true)
  })

  it('makes the object where a page has none, one the page can replace', () => {
    install()
    expect(read('Object.keys(chrome)')).toEqual(['loadTimes', 'csi', 'app'])
    expect(read('chrome = 5; chrome')).toBe(5)
  })

  it('leaves a member that is already there', () => {
    read('window.chrome = { app: "own" }')
    install()
    expect(read('chrome.app')).toBe('own')
    expect(read('typeof chrome.csi')).toBe('function')
  })

  it('answers loadTimes with the document\'s own times, in seconds', () => {
    install()
    expect(read('chrome.loadTimes()')).toEqual({
      requestTime: START / 1000,
      startLoadTime: START / 1000,
      commitLoadTime: (START + 90) / 1000,
      finishDocumentLoadTime: (START + 250) / 1000,
      finishLoadTime: (START + 400) / 1000,
      firstPaintTime: (START + 216) / 1000,
      firstPaintAfterLoadTime: 0,
      navigationType: 'Other',
      wasFetchedViaSpdy: true,
      wasNpnNegotiated: true,
      npnNegotiatedProtocol: 'h2',
      wasAlternateProtocolAvailable: false,
      connectionInfo: 'h2'
    })
  })

  it('answers csi with the document\'s own times, in milliseconds', () => {
    install()
    expect(read('chrome.csi()')).toEqual({ startE: START, onloadT: START + 250, pageT: 612.5, tran: 15 })
  })

  it.each([['navigate', 'Other', 15], ['reload', 'Reload', 16], ['back_forward', 'BackForward', 6]])('names a %s navigation %s and gives it transition %i', (type, name, tran) => {
    documentOf({ type })
    install()
    expect(read('chrome.loadTimes().navigationType')).toBe(name)
    expect(read('chrome.csi().tran')).toBe(tran)
  })

  it.each([['http/1.1', false, 'unknown', 'http/1.1'], ['h3', true, 'h3', 'h3'], ['', false, 'unknown', 'unknown']])('reports a document that came over "%s" as Chromium does', (protocol, multiplexed, negotiated, connection) => {
    documentOf({ protocol })
    install()
    expect(read('chrome.loadTimes()')).toMatchObject({ wasFetchedViaSpdy: multiplexed, wasNpnNegotiated: multiplexed, npnNegotiatedProtocol: negotiated, connectionInfo: connection })
  })

  it('says nothing was painted before the first paint', () => {
    documentOf({ paint: null })
    install()
    expect(read('chrome.loadTimes().firstPaintTime')).toBe(0)
  })

  it('gives functions that read as the browser\'s own: native source text, Chromium\'s names and lengths', () => {
    install()
    const shapes = read(`[chrome.loadTimes, chrome.csi, chrome.app.getDetails, chrome.app.installState].map((f) =>
      [f.name, f.length, Object.hasOwn(f, 'prototype'), /\\{\\s*\\[native code\\]\\s*\\}$/.test(Function.prototype.toString.call(f))])`)
    expect(shapes).toEqual([['', 0, true, true], ['', 0, true, true], ['getDetails', 0, false, true], ['installState', 0, false, true]])
  })

  it('says that no Chrome app is installed', async () => {
    install()
    expect(read('[chrome.app.isInstalled, chrome.app.getIsInstalled(), chrome.app.getDetails(), chrome.app.runningState()]')).toEqual([false, false, null, 'cannot_run'])
    expect(await read('new Promise((resolve) => { chrome.app.installState(resolve) })')).toBe('not_installed')
    expect(read('chrome.app.installState()')).toBeUndefined()
    expect(() => read('chrome.app.installState(3)')).toThrow('Error in invocation of app.installState(optional function callback)')
  })
})
