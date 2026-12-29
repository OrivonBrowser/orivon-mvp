import { describe, expect, it } from 'vitest'
import type { ConnectionRow } from '../../gui-wire.js'
import { diffRows, rowModel, rowModels } from '../row-model.js'
import { NOW, offer, row } from './support.js'

const labels = (model: ReturnType<typeof rowModel>): string[] => model.actions.map((each) => each.label)

describe('the buttons of a row', () => {
  it('offers Turn off and Remove to a connection that works, and Turn on and Remove to one that is off', () => {
    expect(labels(rowModel(row('a'), 0, 1, NOW))).toEqual(['Turn off', 'Remove'])
    expect(rowModel(row('a', { on: false, state: 'failing', reason: 'connection' }), 0, 1, NOW).actions).toEqual([{ action: 'turnOn', label: 'Turn on' }, { action: 'remove', label: 'Remove' }])
  })

  it('offers Try again now to a plan at its usage limit', () => {
    const model = rowModel(row('p', { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: NOW + 600_000 }), 0, 1, NOW)
    expect(model.actions).toEqual([{ action: 'resume', label: 'Try again now' }, { action: 'turnOff', label: 'Turn off' }, { action: 'remove', label: 'Remove' }])
  })

  it('offers no way to hurry a plan whose time has come, nor a connection paid per request at its limit: the next call asks it', () => {
    expect(labels(rowModel(row('p', { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: NOW - 1 }), 0, 1, NOW))).toEqual(['Turn off', 'Remove'])
    expect(labels(rowModel(row('k', { state: 'usage-limit', reason: 'usage-limit' }), 0, 1, NOW))).toEqual(['Turn off', 'Remove'])
  })

  it('offers Sign in again to a plan that is signed out, and Check again to a key that failed', () => {
    expect(rowModel(row('p', { kind: 'chatgpt-plan', state: 'needs-sign-in', reason: 'auth' }), 0, 1, NOW).actions[0]).toEqual({ action: 'signIn', label: 'Sign in again' })
    expect(labels(rowModel(row('k', { state: 'failing', reason: 'connection' }), 0, 1, NOW))).toEqual(['Check again', 'Turn off', 'Remove'])
    expect(labels(rowModel(row('k', { state: 'needs-sign-in', reason: 'auth' }), 0, 1, NOW))).toEqual(['Check again', 'Turn off', 'Remove'])
  })
})

describe('the order', () => {
  it('numbers the rows from 1 and lets the first only go down and the last only go up', () => {
    const models = rowModels([row('a'), row('b'), row('c')], NOW)
    expect(models.map((model) => [model.position, model.canUp, model.canDown])).toEqual([[1, false, true], [2, true, true], [3, true, false]])
  })

  it('lets a single connection go nowhere', () => {
    const [only] = rowModels([row('a')], NOW)
    expect([only?.canUp, only?.canDown]).toEqual([false, false])
  })

  it('draws a row again when it moved, because its position and its buttons are part of it', () => {
    const drawn = new Map(rowModels([row('a'), row('b')], NOW).map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, rowModels([row('b'), row('a')], NOW))).toEqual({ make: ['b', 'a'], gone: [] })
  })
})

describe('what a new state changes', () => {
  const signatures = (rows: ConnectionRow[]): Map<string, string> => new Map(rowModels(rows, NOW).map((model) => [model.id, model.signature]))

  it('draws again only the row whose health or calls changed, and none when nothing changed', () => {
    const drawn = signatures([row('a'), row('b'), row('c')])
    expect(diffRows(drawn, rowModels([row('a'), row('b'), row('c')], NOW)).make).toEqual([])
    expect(diffRows(drawn, rowModels([row('a'), row('b', { state: 'failing', reason: 'connection', words: 'The service could not be reached.', since: NOW }), row('c')], NOW)).make).toEqual(['b'])
    expect(diffRows(drawn, rowModels([row('a', { calls: 3, inputTokens: 40, outputTokens: 9 }), row('b'), row('c')], NOW)).make).toEqual(['a'])
  })

  it('makes a new row, and names a row that is gone', () => {
    expect(diffRows(signatures([row('a'), row('b')]), rowModels([row('a'), row('c')], NOW))).toEqual({ make: ['c'], gone: ['b'] })
  })

  it('draws the row again when the choice or the models it lists changed', () => {
    const listed = [offer('a', 'Model A', ['low', 'high']), offer('b', 'Model B')]
    const chosen = (over: Partial<ConnectionRow['choice']> = {}): ConnectionRow => row('a', { choice: { models: listed, defaultModel: 'a', model: null, effort: null, modelListed: true, effortListed: true, ...over } })
    const drawn = signatures([chosen()])
    for (const each of [chosen({ model: 'b' }), chosen({ effort: 'high' }), chosen({ models: [offer('a', 'Model A')] })]) expect(diffRows(drawn, rowModels([each], NOW)).make).toEqual(['a'])
  })
})

describe('what a row model holds', () => {
  it('holds words and numbers only, and nothing a message carried beyond the known fields', () => {
    const wide = { ...row('a'), key: 'sk-secret-0123456789', token: 'tok-secret', prompt: 'my private prompt', answer: 'my private answer', baseUrl: 'http://192.168.1.20:11434' } as unknown as ConnectionRow
    const model = rowModel(wide, 0, 1, NOW)
    const text = JSON.stringify(model)
    for (const secret of ['sk-secret', 'tok-secret', 'private prompt', 'private answer', '192.168']) expect(text).not.toContain(secret)
    expect(Object.keys(model).sort()).toEqual(['actions', 'billingDetail', 'canDown', 'canUp', 'choice', 'health', 'id', 'kindLine', 'mark', 'models', 'position', 'removeWords', 'signature', 'title', 'usage'])
  })

  it('shows the packet\'s own mark of a known service and none for a server of no known one', () => {
    expect(rowModel(row('a'), 0, 1, NOW).mark).toBe('/marks/anthropic.png')
    expect(rowModel(row('p', { kind: 'chatgpt-plan' }), 0, 1, NOW).mark).toBe('/marks/openai.png')
    expect(rowModel(row('s', { kind: 'openai-compatible' }), 0, 1, NOW).mark).toBeUndefined()
  })
})
