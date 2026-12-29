import { describe, expect, it } from 'vitest'
import { apps } from '../settings/sections/apps.js'
import { searchRows } from '../settings/search.js'
import { SETTINGS_PARTS } from '../settings/settings-parts.js'
import type { SettingsState } from '../settings/state.js'
import type { Web3sitesPart } from '../settings/web3sites/web3sites-part.js'

describe('the Web3sites section', () => {
  it('keeps the id the address and the sidebar use, and is titled for what it lists', () => {
    expect(apps).toMatchObject({ id: 'apps', title: 'Web3sites' })
  })

  it('has the two lists in their groups, the identity key with the second, and the extensions last', () => {
    expect(apps.rows.map((row) => [row.id, row.group])).toEqual([
      ['web3sites-kept', 'Kept offline'],
      ['web3sites-permissions', 'Using permissions'],
      ['apps-identity', 'Using permissions'],
      ['apps-extensions', 'Extensions'],
      ['apps-extensions-pin-new', 'Extensions']
    ])
    expect(apps.rows.filter((row) => row.control.type === 'web3sites').map((row) => row.control)).toEqual([{ type: 'web3sites', list: 'kept' }, { type: 'web3sites', list: 'permissions' }])
  })

  it('is found by what a person would type for a site kept offline', () => {
    const found = (query: string): string[] => searchRows([apps], query, () => true).map((hit) => hit.row.id)
    for (const word of ['offline', 'backup', 'export', 'import', 'delete', 'folder', 'web3site']) expect(found(word)).toContain('web3sites-kept')
    expect(found('revoke')).toContain('web3sites-permissions')
    for (const word of ['app', 'apps']) expect(found(word)).toContain('web3sites-permissions')
  })

  it('reads the identity key from the part', () => {
    const identity = apps.rows.find((row) => row.id === 'apps-identity')
    const stateWith = (value: string): SettingsState => ({ part: () => ({ identity: value }) as unknown as Web3sitesPart }) as unknown as SettingsState
    if (identity?.control.type !== 'info') throw new Error('the identity key is an info row')
    expect(identity.control.text(stateWith('keychain'))).toContain('keyring')
    expect(identity.control.text(stateWith('not-started'))).toBe('Not started yet')
  })

  it('has a part registered for the lists', () => {
    expect(SETTINGS_PARTS.map((part) => part.name)).toContain('web3sites')
  })
})
