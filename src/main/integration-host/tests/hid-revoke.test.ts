import { describe, expect, it, vi } from 'vitest'
import { createHidRevocation } from '../hid-revoke.js'

const LEDGER = 'integration:https://ledger.example#ledger'
const OTHER = 'integration:https://ledger.example#other'

describe('ending what a device grant opened', () => {
  it('ends an integration that held the grant and holds it no longer, once', () => {
    let holding: string[] = [LEDGER, OTHER]
    const end = vi.fn()
    const revocation = createHidRevocation({ holding: () => holding, end })
    revocation.settle()
    expect(end).not.toHaveBeenCalled()
    holding = [OTHER]
    revocation.settle()
    revocation.settle()
    expect(end).toHaveBeenCalledTimes(1)
    expect(end).toHaveBeenCalledWith(LEDGER)
  })

  it('ends an integration that is gone altogether, and not one that only gains the grant', () => {
    let holding: string[] = [LEDGER]
    const end = vi.fn()
    const revocation = createHidRevocation({ holding: () => holding, end })
    holding = []
    revocation.settle()
    expect(end).toHaveBeenCalledWith(LEDGER)
    end.mockClear()
    holding = [OTHER]
    revocation.settle()
    expect(end).not.toHaveBeenCalled()
  })

  it('ends it again when it held the grant a second time and lost it', () => {
    let holding: string[] = [LEDGER]
    const end = vi.fn()
    const revocation = createHidRevocation({ holding: () => holding, end })
    holding = []
    revocation.settle()
    holding = [LEDGER]
    revocation.settle()
    holding = []
    revocation.settle()
    expect(end).toHaveBeenCalledTimes(2)
  })

  it('serves each grant on its own: an Account that loses its camera and keeps its devices is ended once, by the camera\'s revocation alone', () => {
    let usb: string[] = [LEDGER]
    let camera: string[] = [LEDGER]
    const endUsb = vi.fn()
    const endCamera = vi.fn()
    const usbRevocation = createHidRevocation({ holding: () => usb, end: endUsb })
    const cameraRevocation = createHidRevocation({ holding: () => camera, end: endCamera })
    camera = []
    for (const revocation of [usbRevocation, cameraRevocation]) revocation.settle()
    expect(endUsb).not.toHaveBeenCalled()
    expect(endCamera).toHaveBeenCalledExactlyOnceWith(LEDGER)
    usb = []
    for (const revocation of [usbRevocation, cameraRevocation]) revocation.settle()
    expect(endUsb).toHaveBeenCalledExactlyOnceWith(LEDGER)
    expect(endCamera).toHaveBeenCalledTimes(1)
  })
})
