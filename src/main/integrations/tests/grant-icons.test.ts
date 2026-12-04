import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../../contracts/index.js'
import { BACKGROUND_GRANT_ID, BROWSER_CALLS_GRANT_ID, SHARE_GRANT_ID } from '../../../standards/risk-table.js'
import { capabilityGrantId } from '../capability-grant-id.js'
import { isGrantIconKind } from '../../../renderer/pages/shared/grant-icons.js'
import { grantIconOf } from '../grant-icons.js'
import { NAME_CALLS_GRANT_ID } from '../name-call-words.js'

describe('the icon of a grant on an integration\'s page', () => {
  it('is one the page can draw, for the grant of every type of integration', () => {
    for (const type of INTEGRATION_TYPES) expect(isGrantIconKind(grantIconOf(type, type)), type).toBe(true)
  })

  it('is the type\'s own for a grant that carries the type\'s name, so two types do not all look alike', () => {
    const icons = new Set(INTEGRATION_TYPES.map((type) => grantIconOf(type, type)))
    expect(icons.size).toBeGreaterThan(6)
    expect(grantIconOf('account', 'account')).toBe('secrets')
    expect(grantIconOf('tunnel', 'tunnel')).toBe('tcp.listen.network')
  })

  it('is the same whatever type holds the grant, for the grants any type may hold', () => {
    for (const type of ['network-node', 'account', 'protocol'] as const) {
      expect(grantIconOf(capabilityGrantId('devices.hid'), type)).toBe('devices.hid')
      expect(grantIconOf(capabilityGrantId('media.camera'), type)).toBe('media.camera')
      expect(isGrantIconKind(grantIconOf(capabilityGrantId('media.camera'), type))).toBe(true)
      expect(grantIconOf(BACKGROUND_GRANT_ID, type)).toBe('grant-background')
      expect(grantIconOf(SHARE_GRANT_ID, type)).toBe('code-network')
      expect(grantIconOf(BROWSER_CALLS_GRANT_ID, type)).toBe('code-network')
      expect(grantIconOf(NAME_CALLS_GRANT_ID, type)).toBe('grant-names')
      expect(grantIconOf('net:rpc.example:443', type)).toBe('https.connect')
    }
  })

  it('falls back to the type\'s icon for a grant it does not know, so a row always has one', () => {
    expect(grantIconOf('something-new', 'dashboard')).toBe(grantIconOf('dashboard', 'dashboard'))
  })
})
