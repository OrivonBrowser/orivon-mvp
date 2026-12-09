import { describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import type { PackageCandidate, PackageCard } from '../../integrations/types.js'
import { PackageGuiState, nameAt } from '../state.js'

const card: PackageCard = { name: 'com.example.app', title: 'App', builtIn: false, origin: 'https://app.example', site: 'app.example', verified: false, members: [], hasGui: true }
const candidate: PackageCandidate = { name: 'App', summary: 'An app', address: 'app.example', catalogue: 'Explore', installable: true }

type Handler = (topic: string, payload: unknown) => void

function stateWith (replies: Record<string, unknown>, pathname = '/GUI/com.example.app') {
  let listener: Handler = () => {}
  const request = vi.fn(async (domain: string, command: unknown) => {
    const type = (command as { type: string }).type
    const reply = replies[`${domain}.${type}`]
    return typeof reply === 'function' ? (reply as (command: unknown) => unknown)(command) : reply
  })
  const bridge: OrivonInternal = { page: 'package-gui', request, onEvent: (each) => { listener = each; return () => {} }, platform: 'linux' }
  const state = new PackageGuiState(bridge, pathname)
  return { state, request, emit: (topic: string, payload?: unknown) => { listener(topic, payload) } }
}

describe('the name the address carries', () => {
  it('is what follows /GUI/, decoded', () => {
    expect(nameAt('/GUI/com.example.app')).toBe('com.example.app')
    expect(nameAt('/gui/com.example.app/')).toBe('com.example.app')
    expect(nameAt('/GUI/com.example%2Eapp')).toBe('com.example.app')
    expect(nameAt('/GUI/%E0%A4%A')).toBe('%E0%A4%A')
  })

  it('is empty for an address with no name or more than one place', () => {
    for (const path of ['/', '/GUI', '/GUI/', '/GUI/a/b', '/other/a']) expect(nameAt(path), path).toBe('')
  })
})

describe('what the package page knows', () => {
  it('reads the package its address names, as main answers', async () => {
    const { state, request } = stateWith({ 'packageGui.find': { ok: true, state: 'installed', package: card } })
    await state.start()
    expect(request).toHaveBeenCalledWith('packageGui', { type: 'find', name: 'com.example.app' })
    expect(state.phase).toEqual({ kind: 'installed', card, icons: {} })
  })

  it('keeps the icons main sent with the package that are the shape the page draws, and drops the rest', async () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo='
    const icons = { 'https://app.example#feed': icon, 'https://app.example#bad': 'https://elsewhere.example/icon.png' }
    const { state } = stateWith({ 'packageGui.find': { ok: true, state: 'installed', package: card, icons } })
    await state.start()
    expect(state.phase).toEqual({ kind: 'installed', card, icons: { 'https://app.example#feed': icon } })
  })

  it('reads the catalogue\'s entries for a package nothing holds', async () => {
    const { state } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] } })
    await state.start()
    expect(state.phase).toEqual({ kind: 'missing', candidates: [candidate] })
  })

  it('is unavailable when main cannot say, or says nothing', async () => {
    const refused = stateWith({ 'packageGui.find': { ok: false, reason: 'unavailable' } })
    await refused.state.start()
    expect(refused.state.phase).toEqual({ kind: 'unavailable' })
    const silent = stateWith({})
    await silent.state.start()
    expect(silent.state.phase).toEqual({ kind: 'unavailable' })
  })

  it('reads again when the integrations change, and takes its page away when the package is gone', async () => {
    vi.useFakeTimers()
    try {
      let installed = true
      const { state, request, emit } = stateWith({
        'packageGui.find': () => installed ? { ok: true, state: 'installed', package: card } : { ok: true, state: 'missing', candidates: [] },
        'packageGui.hide': { ok: true }
      })
      await state.start()
      installed = false
      emit('integrations.changed')
      await vi.advanceTimersByTimeAsync(200)
      expect(state.phase).toEqual({ kind: 'missing', candidates: [] })
      expect(request).toHaveBeenCalledWith('packageGui', { type: 'hide' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('an install', () => {
  it('asks for the entry shown, then reads the package again', async () => {
    const { state, request } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] }, 'packageGui.install': { ok: true, installed: 'com.example.app' } })
    await state.start()
    await state.install(candidate)
    expect(request).toHaveBeenCalledWith('packageGui', { type: 'install', name: 'com.example.app', address: 'app.example' })
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'find')).toHaveLength(2)
    expect(state.note).toBeUndefined()
    expect(state.installing).toBeUndefined()
  })

  it('says in one line when the site named its package otherwise than the catalogue did', async () => {
    const { state } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] }, 'packageGui.install': { ok: true, installed: 'com.example.other' } })
    await state.start()
    await state.install(candidate)
    expect(state.note).toBe('app.example named its package com.example.other, not com.example.app: it is installed under that name.')
  })

  it('says nothing when the person declined the question', async () => {
    const { state } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] }, 'packageGui.install': { ok: true } })
    await state.start()
    await state.install(candidate)
    expect(state.note).toBeUndefined()
    expect(state.problem).toBeUndefined()
  })

  it('keeps the words of a refusal under the entry it was pressed on, and the press is open again', async () => {
    const { state } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] }, 'packageGui.install': { ok: false, reason: 'private-session', detail: 'Not in a private window.' } })
    await state.start()
    await state.install(candidate)
    expect(state.problem).toEqual({ address: 'app.example', words: 'Not in a private window.' })
    expect(state.installing).toBeUndefined()
  })

  it('holds a second press while the question is open', async () => {
    let release: (value: unknown) => void = () => {}
    const { state, request } = stateWith({ 'packageGui.find': { ok: true, state: 'missing', candidates: [candidate] }, 'packageGui.install': () => new Promise((resolve) => { release = resolve }) })
    await state.start()
    const first = state.install(candidate)
    await state.install(candidate)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'install')).toHaveLength(1)
    release({ ok: true })
    await first
  })
})

describe('where the package\'s own page is drawn', () => {
  const rect = { x: 0, y: 64, width: 800, height: 500 }

  it('tells main once for each place, and asks again after a refusal', async () => {
    const replies = [{ ok: false, reason: 'failed' }, { ok: true, view: 4 }]
    const { state, request } = stateWith({ 'packageGui.place': () => replies.shift() })
    await state.place(rect)
    expect(state.notDrawn).toBe('The page of this package did not open.')
    await state.place(rect)
    expect(state.notDrawn).toBeUndefined()
    await state.place(rect)
    expect(request.mock.calls.filter(([, command]) => (command as { type: string }).type === 'place')).toHaveLength(2)
  })

  it('names the declaration to turn on when the one that draws the page is off, and has words for a reply that names none', async () => {
    const replies = [{ ok: false, reason: 'off', detail: 'Seed node' }, { ok: false, reason: 'off' }]
    const { state } = stateWith({ 'packageGui.place': () => replies.shift() })
    await state.place(rect)
    expect(state.notDrawn).toBe('Turn on Seed node in Integrations to open this page.')
    await state.place({ ...rect, height: 400 })
    expect(state.notDrawn).toBe('Turn on the integration that draws this page in Integrations to open it.')
  })

  it('says its page stopped when main says so for this tab, and for no other', async () => {
    const { state, emit } = stateWith({ 'packageGui.place': { ok: true, view: 4 }, 'packageGui.find': { ok: true, state: 'installed', package: card } })
    await state.start()
    await state.place(rect)
    emit('packageGui.stopped', { view: 9 })
    expect(state.notDrawn).toBeUndefined()
    emit('packageGui.stopped', { view: 4 })
    expect(state.notDrawn).toBe('The page of this package stopped.')
  })
})
