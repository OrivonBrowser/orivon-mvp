import { describe, expect, it } from 'vitest'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createProviderHandles, rowOfProvider } from '../provider-handles.js'
import { PROVIDER_HANDLE_PATTERN } from '../../../protocols/verifier-host/protocol.js'

const CODE = 'READ_0_1'

const provider = (id: string, name: string): CodeProvider => ({ id, name, where: 'this computer', codes: [CODE], call: async () => null })
const LONG_ID = `integration:https://${'a'.repeat(120)}.example#node`

function setup (initial: CodeProvider[], codes: readonly string[] = [CODE]) {
  let held: CodeProvider[] | undefined = initial
  const handles = createProviderHandles({ providers: () => held === undefined ? undefined : { providersFor: (code) => code === CODE ? held ?? [] : [] }, codes })
  return { handles, set: (next: CodeProvider[] | undefined) => { held = next } }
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
    set(undefined)
    expect(handles.rowOf(handles.handleOf('b'))).toBeUndefined()
  })

  it('is none for a handle no provider has', () => {
    const { handles } = setup([provider('a', 'A')])
    expect(handles.rowOf('nffffffffffff')).toBeUndefined()
  })

  it('is none for a handle two providers share, so neither can be credited with the other\'s answers', () => {
    const table = [provider('a', 'A'), provider('b', 'B'), provider('c', 'C')]
    const handles = createProviderHandles({ providers: () => ({ providersFor: () => table }), codes: [CODE], handle: (id) => id === 'c' ? 'nc' : 'nab' })
    expect(handles.rowOf('nab')).toBeUndefined()
    expect(handles.rowOf('nc')).toEqual({ row: 'c', name: 'C' })
  })

  it('reads a provider that answers more than one of the codes once', () => {
    const table = [provider('a', 'A')]
    const handles = createProviderHandles({ providers: () => ({ providersFor: () => table }), codes: [CODE, 'OTHER_0_1'] })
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

describe('whether a provider answers the codes', () => {
  it('is false until the standards exist and while no provider answers a code, and true while one does', () => {
    const { handles, set } = setup([], [CODE])
    expect(handles.serving()).toBe(false)
    set([provider('a', 'A')])
    expect(handles.serving()).toBe(true)
    set(undefined)
    expect(handles.serving()).toBe(false)
  })

  it('reads only the codes it was given', () => {
    const { handles } = setup([provider('a', 'A')], ['OTHER_0_1'])
    expect(handles.serving()).toBe(false)
  })
})
