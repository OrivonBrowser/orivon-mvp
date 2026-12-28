import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { bindIntegrationCamera } from '../../sessions/integration-camera.js'
import { servePanel } from '../hid-panel-route.js'
import { cameraCheckAllowed, cameraRequestAllowed } from '../panel-camera.js'

vi.mock('electron', () => ({ webContents: { fromFrame: () => undefined } }))

const ORIGIN = 'https://offer.example'
const PRINCIPAL = 'integration:https://offer.example#key'

const panelContents = (): WebContents => ({ isDestroyed: () => false }) as unknown as WebContents

interface Served { readonly contents: WebContents, readonly turnedOn: () => number, setPlaced: (placed: boolean) => void }

/** A panel the sheet serves, which counts how often it was told the camera is on. */
function serve (options: { readonly camera?: boolean } = {}): Served {
  const contents = panelContents()
  let placed = true
  let on = 0
  servePanel(contents, { placed: () => placed, ...(options.camera === false ? {} : { cameraOn: () => { on += 1 } }) })
  return { contents, turnedOn: () => on, setPlaced: (next) => { placed = next } }
}

const request = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ isMainFrame: true, requestingUrl: `${ORIGIN}/panel.html`, mediaTypes: ['video'], ...overrides })
const check = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({ isMainFrame: true, mediaType: 'video', securityOrigin: ORIGIN, requestingUrl: `${ORIGIN}/panel.html`, ...overrides })

let may = true
const asked: string[] = []
beforeEach(() => {
  may = true
  asked.length = 0
  bindIntegrationCamera({ mayUse: (principal) => { asked.push(principal); return may } })
})
afterEach(() => { bindIntegrationCamera(undefined) })

describe('a camera request from an Account\'s panel', () => {
  it('is answered yes, and the sheet is told, for the top frame of a placed panel that asks for video alone', () => {
    const panel = serve()
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(true)
    expect(panel.turnedOn()).toBe(1)
    expect(asked).toEqual([PRINCIPAL])
  })

  it('refuses the whole request when it asks for audio too, for anything but video, or for nothing', () => {
    const panel = serve()
    for (const mediaTypes of [['audio'], ['video', 'audio'], ['audio', 'video'], ['video', 'screen'], ['screen'], [], 'video', undefined, null]) {
      expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ mediaTypes })), JSON.stringify(mediaTypes)).toBe(false)
    }
    expect(panel.turnedOn()).toBe(0)
  })

  it('refuses a frame inside the panel, and a request that does not say it is the main frame', () => {
    const panel = serve()
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ isMainFrame: false }))).toBe(false)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ isMainFrame: undefined }))).toBe(false)
    expect(panel.turnedOn()).toBe(0)
  })

  it('refuses a request that does not come from the Account\'s own origin', () => {
    const panel = serve()
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ requestingUrl: 'https://other.example/panel.html' }))).toBe(false)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ securityOrigin: 'https://other.example' }))).toBe(false)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request({ requestingUrl: undefined }))).toBe(false)
    expect(panel.turnedOn()).toBe(0)
  })

  it('refuses the hidden host, a panel the sheet has hidden, and one that was never served', () => {
    const panel = serve()
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panelContents(), request())).toBe(false)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, undefined, request())).toBe(false)
    panel.setPlaced(false)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(false)
    expect(panel.turnedOn()).toBe(0)
  })

  it('refuses a panel whose sheet does not take the camera', () => {
    const panel = serve({ camera: false })
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(false)
  })

  it('refuses while the record does not hold the grant, and reads it at each request', () => {
    const panel = serve()
    may = false
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(false)
    expect(panel.turnedOn()).toBe(0)
    may = true
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(true)
    may = false
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(false)
  })

  it('refuses while nothing is bound to read the record', () => {
    const panel = serve()
    bindIntegrationCamera(undefined)
    expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, request())).toBe(false)
  })

  it('refuses details that are not an object', () => {
    const panel = serve()
    for (const details of [undefined, null, 'video', 3]) expect(cameraRequestAllowed(PRINCIPAL, ORIGIN, panel.contents, details)).toBe(false)
  })
})

describe('a camera check from an Account\'s panel', () => {
  it('is answered yes for the top frame of a placed panel, asking about video', () => {
    const panel = serve()
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check())).toBe(true)
    expect(panel.turnedOn(), 'a check changes nothing the sheet shows').toBe(0)
  })

  it('refuses audio, an unknown type and no type', () => {
    const panel = serve()
    for (const mediaType of ['audio', 'unknown', undefined, 'video,audio']) expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check({ mediaType })), String(mediaType)).toBe(false)
  })

  it('refuses another origin, a frame embedded in another origin, a frame inside the panel and a missing panel', () => {
    const panel = serve()
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, 'https://other.example', check())).toBe(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check({ securityOrigin: 'https://other.example' }))).toBe(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check({ embeddingOrigin: 'https://other.example' }))).toBe(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check({ isMainFrame: false }))).toBe(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, null, ORIGIN, check())).toBe(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panelContents(), ORIGIN, check())).toBe(false)
    panel.setPlaced(false)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check())).toBe(false)
  })

  it('refuses without the grant, and without anything bound', () => {
    const panel = serve()
    may = false
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check())).toBe(false)
    bindIntegrationCamera(undefined)
    expect(cameraCheckAllowed(PRINCIPAL, ORIGIN, panel.contents, ORIGIN, check())).toBe(false)
  })
})
