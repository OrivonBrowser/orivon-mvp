import { describe, expect, it } from 'vitest'
import { add } from '../registry-edit.js'
import type { NewInstalled, RegistryEdit } from '../registry-edit.js'
import { builtIn, cryptoDeclaration, installed } from './fixtures.js'

const refusal = (edit: RegistryEdit): string => edit.ok ? 'added' : edit.reason

describe('the mark a built-in row names', () => {
  it('is carried to the row beside its name', () => {
    const edit = add([], builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { icon: 'helios' }))
    expect(edit.ok && edit.entries[0]?.icon).toBe('helios')
  })

  it('is absent from a row that names none', () => {
    const edit = add([], builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY'))
    expect(edit.ok && 'icon' in (edit.entries[0] ?? {})).toBe(false)
  })

  it('is the id of a bundled file and never a path or an address', () => {
    for (const icon of ['../logo', 'https://site.example/mark.png', 'data:image/png;base64,AAAA', 'a/b', 'Helios', '', '-helios', 'x'.repeat(33)]) {
      expect(refusal(add([], builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { icon })))).toBe('invalid-entry')
    }
    expect(refusal(add([], builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { icon: 'lightning-2' })))).toBe('added')
  })
})

describe('an installed row', () => {
  it('has no mark, so a site cannot show the mark of a built-in beside its own name', () => {
    const smuggled = { ...installed(cryptoDeclaration('wallet', ['XMR_0_1']), 'XMR_0_1'), icon: 'helios' } as NewInstalled
    const edit = add([], smuggled)
    expect(edit.ok && 'icon' in (edit.entries[0] ?? {})).toBe(false)
  })
})
