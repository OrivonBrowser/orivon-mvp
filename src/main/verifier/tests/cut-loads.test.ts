import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it } from 'vitest'
import { CutLoads, MAX_RELOADS, watchCutLoads } from '../cut-loads.js'

const URL = 'https://vitalik.eth/'
const REFUSED = -102

let lost = 0
let coming = false
let due: Array<() => void> = []
let reloads = 0
let at = URL
let busy = false

const contents = { id: 7, isDestroyed: () => false, getURL: () => at, isLoading: () => busy, reload: () => { reloads++ } }
const loads = (): CutLoads => new CutLoads({ hostsLost: () => lost, hostComing: () => coming, later: (run) => { due.push(run) } })
const ask = (cut: CutLoads, method = 'GET', url = URL): void => { cut.requested({ url, method, webContentsId: 7 }) }
const fail = (cut: CutLoads, code = REFUSED): void => {
  cut.failed(contents, code, URL)
  for (const run of due.splice(0)) run()
}

beforeEach(() => { lost = 0; coming = false; due = []; reloads = 0; at = URL; busy = false })

describe('CutLoads', () => {
  it('reloads a load the host going away cut', () => {
    const cut = loads()
    ask(cut)
    lost++
    fail(cut)
    expect(reloads).toBe(1)
  })

  it('reloads a load refused while a host is still coming up', () => {
    const cut = loads()
    coming = true
    ask(cut)
    fail(cut)
    expect(reloads).toBe(1)
  })

  it('leaves a failure the host had no part in', () => {
    const cut = loads()
    ask(cut)
    fail(cut)
    expect(reloads).toBe(0)
  })

  it('reloads an address that carries a fragment, which the request for the page never does', () => {
    const cut = loads()
    ask(cut)
    lost++
    at = `${URL}#/inbox`
    cut.failed(contents, REFUSED, at)
    for (const run of due.splice(0)) run()
    expect(reloads).toBe(1)
  })

  it('never sends anything but a GET again', () => {
    const cut = loads()
    ask(cut, 'POST')
    lost++
    fail(cut)
    expect(reloads).toBe(0)
  })

  it('leaves a failure that is not a refused or cut connection, and a tab that has moved on', () => {
    const cut = loads()
    ask(cut)
    lost++
    fail(cut, -105)
    at = 'https://other.eth/'
    fail(cut)
    at = URL
    busy = true
    fail(cut)
    expect(reloads).toBe(0)
  })

  it('drops a failure judged after another load was asked for', () => {
    const cut = loads()
    ask(cut)
    lost++
    cut.failed(contents, REFUSED, URL)
    ask(cut, 'GET', 'https://other.eth/')
    for (const run of due.splice(0)) run()
    expect(reloads).toBe(0)
  })

  it('reloads once for each time the host goes away', () => {
    const cut = loads()
    ask(cut)
    coming = true
    lost++
    fail(cut)
    ask(cut)
    fail(cut)
    expect(reloads).toBe(1)
  })

  it('stops after a few reloads in a row, and starts again once a page commits', () => {
    const cut = loads()
    for (let i = 0; i < MAX_RELOADS + 2; i++) {
      ask(cut)
      lost++
      fail(cut)
    }
    expect(reloads).toBe(MAX_RELOADS)
    cut.committed(7)
    ask(cut)
    lost++
    fail(cut)
    expect(reloads).toBe(MAX_RELOADS + 1)
  })
})

describe('watchCutLoads', () => {
  /** A tab's web contents, watched; `emit` plays Electron's events on it. */
  function watched (cut: CutLoads): EventEmitter {
    const app = new EventEmitter()
    const tab = Object.assign(new EventEmitter(), contents)
    watchCutLoads(app as never, cut)
    app.emit('web-contents-created', {}, tab)
    return tab
  }

  /** One of Orivon's own error pages commits after each reload, then the host is lost under the page's own refresh. */
  function cycles (status: number): void {
    const cut = loads()
    const tab = watched(cut)
    for (let i = 0; i < MAX_RELOADS + 2; i++) {
      ask(cut)
      tab.emit('did-navigate', {}, URL, status)
      ask(cut)
      lost++
      tab.emit('did-fail-load', {}, REFUSED, '', URL, true)
      for (const run of due.splice(0)) run()
    }
  }

  it('keeps the bound across Orivon\'s own error pages, which reload by themselves', () => {
    cycles(502)
    expect(reloads).toBe(MAX_RELOADS)
  })

  it('starts the count again at a page that loaded', () => {
    cycles(200)
    expect(reloads).toBe(MAX_RELOADS + 2)
  })
})
