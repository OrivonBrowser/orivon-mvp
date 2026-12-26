import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { integrationActionsOf } from '../integration-actions.js'

const asked = vi.hoisted(() => [] as Array<{ message: string }>)
vi.mock('../../consent/ask-caller.js', () => ({
  askCaller: async (_parent: unknown, spec: { message: string }) => { asked.push(spec); return { clicked: true, response: 0 } }
}))

beforeEach(() => { asked.length = 0 })

async function removeAsked (declaration: unknown): Promise<string> {
  const entries = () => [{ id: 'https://account.example#account', name: 'Some Account', builtIn: false, declaration }]
  integrationActionsOf({ integrations: { entries }, integrationInstall: { remove: async () => ({ ok: true }) } } as unknown as SubsystemContext)('https://account.example#account', 'remove')
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  return asked[0]!.message
}

describe('the question before the popup removes an integration', () => {
  it('says that an Account\'s recovery phrases are deleted with it, when it keeps keys on this computer', async () => {
    const message = await removeAsked({ type: 'account', descriptors: [{ key: { held: 'here' } }] })
    expect(message).toContain('recovery phrases are deleted with it')
    expect(message).toContain('Back them up first')
  })

  it('says nothing of recovery phrases for any other integration', async () => {
    expect(await removeAsked({ type: 'account', descriptors: [{ key: { held: 'elsewhere' } }] })).not.toContain('recovery')
    expect(await removeAsked({ type: 'search' })).not.toContain('recovery')
  })
})
