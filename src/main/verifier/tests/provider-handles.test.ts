import { describe, expect, it } from 'vitest'
import { createProviderHandles, rowOfProvider } from '../provider-handles.js'
import { PROVIDER_HANDLE_PATTERN } from '../../../protocols/verifier-host/protocol.js'

const provider = (id: string, name: string): { readonly id: string, readonly name: string } => ({ id, name })
const LONG_ID = `integration:https://${'a'.repeat(120)}.example#node`

function setup (initial: Array<{ readonly id: string, readonly name: string }>) {
  let held = initial
  const handles = createProviderHandles({ held: () => held })
  return { handles, set: (next: Array<{ readonly id: string, readonly name: string }>) => { held = next } }
}

describe('the handle of a provider', () => {
  it('is short and made of lower case letters and digits, however long the provider id is, and is the same whenever it is made', () => {
    const { handles, set } = setup([provider(LONG_ID, 'dRPC')])
    const handle = handles.handleOf(LONG_ID)
    expect(handle).toMatch(PROVIDER_HANDLE_PATTERN)
    set([provider('other', 'Other'), provider(LONG_ID, 'dRPC')])
    expect(handles.handleOf(LONG_ID)).toBe(handle)
    expect(handles.handleOf('other')).not.toBe(handle)
  })

  it('is one for a provider the table does not hold, which names no row', () => {
    const { handles } = setup([provider('a', 'A')])
    const gone = handles.handleOf('integration:https://gone.example#node')
    expect(gone).toMatch(PROVIDER_HANDLE_PATTERN)
    expect(handles.rowOf(gone)).toBeUndefined()
  })
})

describe('the registry row behind a handle', () => {
  it('is an installed provider\'s origin and declaration, the row its rating is filed under, with the name the person reads it by', () => {
    const { handles } = setup([provider('integration:https://node.example#node', 'Added node')])
    const handle = handles.handleOf('integration:https://node.example#node')
    expect(handles.rowOf(handle)).toEqual({ row: 'https://node.example#node', name: 'Added node' })
  })

  it('is the id itself for a row Orivon ships', () => {
    expect(rowOfProvider('builtin:reads')).toBe('builtin:reads')
    const { handles } = setup([provider('builtin:reads', 'Reads')])
    expect(handles.rowOf(handles.handleOf('builtin:reads'))).toEqual({ row: 'builtin:reads', name: 'Reads' })
  })

  it('reads a handle of a provider the table holds now, and none for one that has gone since the handle was given', () => {
    const { handles, set } = setup([provider('a', 'A'), provider('b', 'B')])
    const handle = handles.handleOf('a')
    expect(handles.rowOf(handle)).toEqual({ row: 'a', name: 'A' })
    set([provider('b', 'B')])
    expect(handles.rowOf(handle)).toBeUndefined()
    set([])
    expect(handles.rowOf(handles.handleOf('b'))).toBeUndefined()
  })

  it('is the same in a later run, so a handle a pin kept names the provider again', () => {
    const first = createProviderHandles({ held: () => [provider('a', 'A')] })
    const kept = first.handleOf('a')
    const later = createProviderHandles({ held: () => [provider('b', 'B'), provider('a', 'A')] })
    expect(later.rowOf(kept)).toEqual({ row: 'a', name: 'A' })
  })

  it('is none for a handle no provider has', () => {
    const { handles } = setup([provider('a', 'A')])
    expect(handles.rowOf('nffffffffffff')).toBeUndefined()
  })

  it('is none for a handle two providers share, so neither can be credited with the other\'s answers', () => {
    const table = [provider('a', 'A'), provider('b', 'B'), provider('c', 'C')]
    const handles = createProviderHandles({ held: () => table, handle: (id) => id === 'c' ? 'nc' : 'nab' })
    expect(handles.rowOf('nab')).toBeUndefined()
    expect(handles.rowOf('nc')).toEqual({ row: 'c', name: 'C' })
  })

  it('reads a provider the table lists more than once, as it does when the provider answers several codes, as one', () => {
    const handles = createProviderHandles({ held: () => [provider('a', 'A'), provider('a', 'A')] })
    expect(handles.rowOf(handles.handleOf('a'))).toEqual({ row: 'a', name: 'A' })
  })

  it('names a provider as the person can be shown it: no control characters, at most 64 long, something when it has no name, and qualified when it would read as one of Orivon\'s own sources', () => {
    const { handles } = setup([provider('a', 'd‮RPC'), provider('b', 'n'.repeat(100)), provider('c', '​'), provider('d', 'Helios')])
    const named = (id: string): string | undefined => handles.rowOf(handles.handleOf(id))?.name
    expect(named('a')).toBe('dRPC')
    expect(named('b')).toBe('n'.repeat(64))
    expect(named('c')).toBe('Ethereum node')
    expect(named('d')).toBe('Helios (installed node)')
  })
})
