import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { holdPanelOpen, panelOpen } from '../panel-open.js'

const a = 'integration:https://a.example#node' as Principal
const b = 'integration:https://b.example#node' as Principal

describe('which integrations have a panel open', () => {
  it('holds a host open from the first hold to the last release, and only that one', () => {
    expect(panelOpen(a)).toBe(false)
    const first = holdPanelOpen(a)
    const second = holdPanelOpen(a)
    expect(panelOpen(a)).toBe(true)
    expect(panelOpen(b)).toBe(false)
    first()
    expect(panelOpen(a)).toBe(true)
    second()
    expect(panelOpen(a)).toBe(false)
  })

  it('counts a release once, however many times it is called', () => {
    const first = holdPanelOpen(a)
    const second = holdPanelOpen(a)
    first()
    first()
    expect(panelOpen(a)).toBe(true)
    second()
    expect(panelOpen(a)).toBe(false)
  })
})
