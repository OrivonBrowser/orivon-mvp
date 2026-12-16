import { describe, expect, it } from 'vitest'
import { add } from '../registry-edit.js'
import type { NewInstalled } from '../registry-edit.js'
import { builtIn, cryptoDeclaration, installed } from './fixtures.js'

describe('the provider a built-in row names', () => {
  it('is carried to the row, which names it for the registry, the detail page and the name router', () => {
    const edit = add([], builtIn('vault', 'crypto', 'PASSWORD_0_1', { provider: 'builtin-vault' }))
    expect(edit.ok && edit.entries[0]?.provider).toBe('builtin-vault')
  })

  it('is absent from a row that names none', () => {
    const edit = add([], builtIn('vault', 'crypto', 'PASSWORD_0_1'))
    expect(edit.ok && 'provider' in (edit.entries[0] ?? {})).toBe(false)
  })

  it('is no part of an installed row: a site cannot name the provider its row is answered by', () => {
    const smuggled = { ...installed(cryptoDeclaration('wallet', ['XMR_0_1']), 'XMR_0_1'), provider: 'builtin-vault' } as NewInstalled
    const edit = add([], smuggled)
    expect(edit.ok && 'provider' in (edit.entries[0] ?? {})).toBe(false)
  })
})
