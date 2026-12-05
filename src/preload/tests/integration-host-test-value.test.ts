import { afterEach, describe, expect, it, vi } from 'vitest'

const VALUES = JSON.stringify({ 'orivon.fixture': 'a phrase', 'orivon.other': 3, nested: { no: true } })

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

async function seam (enabled: boolean) {
  vi.resetModules()
  if (enabled) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
  return await import('../integration-host-test-value.js')
}

describe('the test values of an integration host', () => {
  it('are read from the variable in a build with the developer grant: the text a host\'s own package was given, and no other entry', async () => {
    const { testValuesOf } = await seam(true)
    expect(testValuesOf({ ORIVON_TEST_INTEGRATION_VALUES: VALUES }, 'orivon.fixture')).toEqual({ 'orivon.fixture': 'a phrase' })
  })

  it('never hand a host the value of another package, a name it inherits, a value that is not text, or any when it names no package', async () => {
    const { testValuesOf } = await seam(true)
    const env = { ORIVON_TEST_INTEGRATION_VALUES: VALUES }
    for (const own of ['orivon.other', 'nested', 'toString', '__proto__', 'orivon.absent', '']) expect(testValuesOf(env, own), own).toBeUndefined()
    expect(testValuesOf(env, undefined)).toBeUndefined()
  })

  it('are none for a variable that is unset, empty, not JSON or not an object', async () => {
    const { testValuesOf } = await seam(true)
    for (const value of [undefined, '', '  ', '{', '[]', '"text"', 'null']) expect(testValuesOf({ ORIVON_TEST_INTEGRATION_VALUES: value }, 'orivon.fixture'), String(value)).toBeUndefined()
  })

  it('are none in a build without the developer grant, whatever the variable holds', async () => {
    const { testValuesOf } = await seam(false)
    expect(testValuesOf({ ORIVON_TEST_INTEGRATION_VALUES: VALUES }, 'orivon.fixture')).toBeUndefined()
  })

  it('stand one function that answers a name it holds and nothing else, never one an object inherits', async () => {
    const { installHostTestValue } = await seam(true)
    const target: Record<symbol, unknown> = {}
    installHostTestValue({ 'orivon.fixture': 'a phrase' }, target)
    const read = target[Symbol.for('orivon.integration-test-value')] as (name?: unknown) => string | undefined
    expect(read('orivon.fixture')).toBe('a phrase')
    for (const name of ['orivon.other', 'toString', '__proto__', 3, undefined]) expect(read(name), String(name)).toBeUndefined()
    expect(Object.getOwnPropertyDescriptor(target, Symbol.for('orivon.integration-test-value'))).toMatchObject({ writable: false, enumerable: false })
  })
})
