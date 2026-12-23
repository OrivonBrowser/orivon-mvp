import { describe, expect, it } from 'vitest'
import { installHostApi } from '../integration-host-world.js'
import type { HostBridge, HostDispatch } from '../integration-host-surface.js'

const CODE = 'PROTOCOL_0_1'

/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostApi.toString()})`)() as typeof installHostApi

/** A document that provides `canonical` and reports the context it is handed, and the dispatcher the bridge was handed. */
function standing (): { dispatch: HostDispatch, contexts: Array<Record<string, unknown>> } {
  const contexts: Array<Record<string, unknown>> = []
  let dispatch: HostDispatch | undefined
  const bridge: HostBridge = {
    onForget: () => {},
    provide: (_code, _names, handed) => { dispatch = handed },
    use: async () => await Promise.resolve([]),
    callCode: async () => await Promise.resolve(null),
    callStream: () => ({ next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} }),
    progress: () => {},
    condition: () => {},
    report: () => {}
  }
  const target: { orivonIntegration?: unknown } = {}
  serialised(bridge, target)
  ;(target.orivonIntegration as { provide: (code: unknown, implementation: unknown) => void }).provide(CODE, { canonical: (context: Record<string, unknown>) => { contexts.push(context); return { name: 'x', refusal: null } } })
  return { dispatch: dispatch as HostDispatch, contexts }
}

describe('the row a call serves, in the main world', () => {
  it('is on the context of a call that carries one, as the id and the name its declaration gave it, and cannot be changed by the function', async () => {
    const { dispatch, contexts } = standing()
    await dispatch(1, 'canonical', 1, Date.now() + 60_000, ['fixproto', 'x'], undefined, { id: 'https://reader.example#reader@web3', own: 'web3' })
    expect(contexts[0]?.['row']).toEqual({ id: 'https://reader.example#reader@web3', own: 'web3' })
    expect(Object.isFrozen(contexts[0]?.['row'])).toBe(true)
  })

  it('is left off the context of a call that carries none, which a scheme\'s own claim and every other call is', async () => {
    const { dispatch, contexts } = standing()
    await dispatch(1, 'canonical', 1, Date.now() + 60_000, ['fixproto', 'x'])
    expect('row' in (contexts[0] ?? {})).toBe(false)
  })
})
