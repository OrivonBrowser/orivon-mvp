// The ChatGPT plan's route: what the runner sends it is what the rewrite it was given returns, and no other kind of connection is rewritten.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startModelServer } from '../../../../../test/integrations/model-server.ts'
import type { ModelServer } from '../../../../../test/integrations/model-server.ts'
import type { EngineConnection } from '../connection-kinds.js'
import { createPiRunner } from '../pi-bridge.js'
import { engineCall, read } from './engine-support.js'

let server: ModelServer
beforeAll(async () => { server = await startModelServer({ flavor: 'openai', key: 'sk-plan' }) })
afterAll(async () => { await server.close() })
beforeEach(() => { server.requests.length = 0 })

const connection = (kind: EngineConnection['kind']): EngineConnection => ({ id: 'model-0123456789ab', kind, name: 'Fixture', baseUrl: server.baseUrl, models: [{ id: 'gpt-5.4', name: 'GPT-5.4', contextTokens: 200000, outputTokens: 8192, tools: true, images: true }] })
const marking = (): ReturnType<typeof createPiRunner> => createPiRunner({ planRequest: (body) => ({ ...(body as Record<string, unknown>), marked: true }) })
const ask = { input: [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'x' }] }] }

describe('the request of a plan connection', () => {
  it('is the one the given rewrite returns', async () => {
    await read(engineCall(connection('chatgpt-plan'), 'sk-plan', { runner: marking() })(ask))
    expect(server.requests).toHaveLength(1)
    expect(JSON.parse(server.requests[0]?.body ?? '{}')).toMatchObject({ marked: true })
  })

  it('is not rewritten for a connection of another kind', async () => {
    await read(engineCall(connection('openai'), 'sk-plan', { runner: marking() })(ask))
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0]?.body).not.toContain('marked')
  })
})
