import { describe, expect, it } from 'vitest'
import { OFFER_DONE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import { carryChoices } from '../carry.js'
import { createSettings } from '../settings.js'

const memory = (): Parameters<typeof createSettings>[0] => {
  const held = new Map<string, string>()
  return { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => { held.set(key, value) }, removeItem: (key) => { held.delete(key) } }
}

function door (file: unknown, offered = true) {
  const said: unknown[] = []
  const fetch = async (input: string, init?: { body?: string }): Promise<{ ok: boolean, status: number, json: () => Promise<unknown> }> => {
    const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body })
    if (input === OFFER_DONE) { said.push(JSON.parse(init?.body ?? '')); return answer({}, 204) }
    if (input === OFFER_INDEX) return offered ? answer({ files: [{ path: 'claude-code-connection.json', size: 9 }], values: {} }) : answer({}, 404)
    return answer(file)
  }
  return { fetch, said }
}

const sleep = async (): Promise<void> => {}

describe('the choices an earlier version kept for the connection', () => {
  it('are taken into the page, and the browser is told the page holds the file', async () => {
    const settings = createSettings(memory())
    const { fetch, said } = door({ version: 1, connectedAt: 5, model: 'opus', effort: 'high' })
    expect(await carryChoices({ fetch, settings, sleep })).toBe('imported')
    expect([settings.model(), settings.effort(), settings.paid()]).toEqual(['opus', 'high', false])
    expect(said).toEqual([{ ok: true, files: [{ path: 'claude-code-connection.json', size: 9 }] }])
  })

  it('never replace a choice the page holds, and take none from a file that is not the record', async () => {
    const settings = createSettings(memory())
    settings.setModel('haiku')
    await carryChoices({ fetch: door({ model: 'opus', effort: 'enormous' }).fetch, settings, sleep })
    expect([settings.model(), settings.effort()]).toEqual(['haiku', undefined])
    const empty = createSettings(memory())
    await carryChoices({ fetch: door('not a record').fetch, settings: empty, sleep })
    expect([empty.model(), empty.effort()]).toEqual([undefined, undefined])
  })

  it('are nothing when the browser offers nothing', async () => {
    const { fetch, said } = door({}, false)
    expect(await carryChoices({ fetch, settings: createSettings(memory()), sleep })).toBe('none')
    expect(said).toEqual([])
  })
})
