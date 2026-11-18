import { describe, expect, it } from 'vitest'
import type { ModelRowView } from '../../../../main/standards/models-view.js'
import { diffRows, rowModel, rowModels } from '../models-model.js'
import { INDEX, PAGE_VIEWS } from '../registry.js'
import { pathFor, placeFor } from '../router.js'

const NOW = new Date(2026, 10, 6, 15, 30).getTime()

const row = (id: string, over: Partial<ModelRowView> = {}): ModelRowView => ({
  id, kind: 'anthropic', kindLabel: 'Anthropic', name: `Name ${id}`, billing: 'per-request', local: false, on: true, position: 1, models: [{ id: 'm', name: 'Model', description: '', effortLevels: [] }], choice: { model: null, effort: null, modelListed: true, effortListed: true, defaultModel: '' }, state: 'connected', reason: '', words: '',
  calls: 0, inputTokens: 0, outputTokens: 0, ...over
})

const labels = (model: ReturnType<typeof rowModel>): string[] => model.actions.map((each) => each.label)

describe('the buttons of a row', () => {
  it('offers only Remove to a connection that works', () => {
    expect(labels(rowModel(row('a'), 0, 1, NOW))).toEqual(['Remove'])
  })

  it('offers Try again now to a plan at its usage limit, then Remove', () => {
    const model = rowModel(row('p', { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: NOW + 600_000 }), 0, 1, NOW)
    expect(model.actions).toEqual([{ action: 'resume', label: 'Try again now' }, { action: 'remove', label: 'Remove' }])
  })

  it('offers only Remove to a plan whose time to be asked again has come: the next call asks it', () => {
    expect(labels(rowModel(row('p', { kind: 'chatgpt-plan', billing: 'subscription', state: 'usage-limit', reason: 'usage-limit', retryAt: NOW - 1 }), 0, 1, NOW))).toEqual(['Remove'])
  })

  it('offers only Remove to a connection paid per request at its limit: it is asked on every call, so nothing waits', () => {
    expect(labels(rowModel(row('k', { state: 'usage-limit', reason: 'usage-limit' }), 0, 1, NOW))).toEqual(['Remove'])
  })

  it('offers Sign in again to a plan that is signed out', () => {
    expect(rowModel(row('p', { kind: 'chatgpt-plan', state: 'needs-sign-in', reason: 'auth' }), 0, 1, NOW).actions[0]).toEqual({ action: 'signIn', label: 'Sign in again' })
  })

  it('offers Check again to a key that failed, and Disconnect (not Remove) to the person\'s Claude Code', () => {
    expect(labels(rowModel(row('k', { state: 'failing', reason: 'connection' }), 0, 1, NOW))).toEqual(['Check again', 'Remove'])
    expect(labels(rowModel(row('k', { state: 'needs-sign-in', reason: 'auth' }), 0, 1, NOW))).toEqual(['Check again', 'Remove'])
    const claude = rowModel(row('claude-code', { kind: 'claude-code', state: 'needs-sign-in', reason: 'auth' }), 0, 1, NOW)
    expect(labels(claude)).toEqual(['Check again', 'Disconnect'])
    expect(claude.removeLabel).toBe('Disconnect')
    expect(labels(rowModel(row('claude-code', { kind: 'claude-code' }), 0, 1, NOW))).toEqual(['Disconnect'])
  })
})

describe('the order', () => {
  it('numbers the rows from 1 and lets the first only go down and the last only go up', () => {
    const models = rowModels({ rows: [row('a'), row('b'), row('c')] }, NOW)
    expect(models.map((model) => [model.position, model.canUp, model.canDown])).toEqual([[1, false, true], [2, true, true], [3, true, false]])
  })

  it('lets a single connection go nowhere', () => {
    const [only] = rowModels({ rows: [row('a')] }, NOW)
    expect([only?.canUp, only?.canDown]).toEqual([false, false])
  })

  it('draws a row again when it moved, because its position and its buttons are part of it', () => {
    const before = rowModels({ rows: [row('a'), row('b')] }, NOW)
    const after = rowModels({ rows: [row('b'), row('a')] }, NOW)
    const drawn = new Map(before.map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, after)).toEqual({ make: ['b', 'a'], keep: [], gone: [] })
  })
})

describe('what a new list changes', () => {
  it('draws again only the row whose health changed', () => {
    const before = rowModels({ rows: [row('a'), row('b'), row('c')] }, NOW)
    const after = rowModels({ rows: [row('a'), row('b', { state: 'failing', reason: 'connection', words: 'The service could not be reached.', since: NOW }), row('c')] }, NOW)
    const drawn = new Map(before.map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, after)).toEqual({ make: ['b'], keep: ['a', 'c'], gone: [] })
  })

  it('draws again the row whose calls today changed, and none when nothing changed', () => {
    const before = rowModels({ rows: [row('a'), row('b')] }, NOW)
    const drawn = new Map(before.map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, rowModels({ rows: [row('a'), row('b')] }, NOW)).make).toEqual([])
    expect(diffRows(drawn, rowModels({ rows: [row('a', { calls: 3, inputTokens: 40, outputTokens: 9 }), row('b')] }, NOW)).make).toEqual(['a'])
  })

  it('makes a new row, and names a row that is gone', () => {
    const drawn = new Map(rowModels({ rows: [row('a'), row('b')] }, NOW).map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, rowModels({ rows: [row('a'), row('c')] }, NOW))).toEqual({ make: ['c'], keep: ['a'], gone: ['b'] })
  })
})

describe('what a row model holds', () => {
  it('holds words and numbers only, and nothing a reply carried beyond the known fields', () => {
    const wide = { ...row('a'), key: 'sk-secret-0123456789', token: 'tok-secret', prompt: 'my private prompt', answer: 'my private answer', baseUrl: 'http://192.168.1.20:11434' } as unknown as ModelRowView
    const model = rowModel(wide, 0, 1, NOW)
    const text = JSON.stringify(model)
    for (const secret of ['sk-secret', 'tok-secret', 'private prompt', 'private answer', '192.168']) expect(text).not.toContain(secret)
    expect(Object.keys(model).sort()).toEqual(['actions', 'billing', 'billingDetail', 'canDown', 'canUp', 'choice', 'health', 'icon', 'id', 'kindLine', 'models', 'position', 'removeLabel', 'removeWords', 'signature', 'title', 'usage'])
  })

  it('says the billing in words', () => {
    expect(rowModel(row('a'), 0, 1, NOW).billing).toBe('Per request')
    expect(rowModel(row('b', { billing: 'none' }), 0, 1, NOW).billing).toBe('No charge')
    expect(rowModel(row('c', { billing: 'subscription' }), 0, 1, NOW).billing).toBe('Subscription')
  })
})

describe('the Models row of the index', () => {
  it('opens the Models page at its own address, after the AI agent', () => {
    const lines = INDEX.filter((item) => item !== 'separator').map((item) => (item as { id: string }).id)
    expect(lines.indexOf('models')).toBe(lines.indexOf('ai-agent') + 1)
    const line = INDEX.find((item) => item !== 'separator' && item.id === 'models')
    expect(line).toMatchObject({ label: 'Models', place: { view: 'models' } })
    expect(PAGE_VIEWS['models']).toBeDefined()
    expect(pathFor({ view: 'models' })).toBe('/integrations/models')
    expect(placeFor('/integrations/models').place).toEqual({ view: 'models' })
  })
})

describe('the choice of a model and an effort on a row', () => {
  const listed = [{ id: 'a', name: 'Model A', description: '', effortLevels: ['low', 'high'] as const }, { id: 'b', name: 'Model B', description: '', effortLevels: [] }]
  const withModels = (over: Partial<ModelRowView['choice']> = {}, row2: Partial<ModelRowView> = {}): ModelRowView =>
    row('a', { models: listed.map((each) => ({ ...each, effortLevels: [...each.effortLevels] })), choice: { model: null, effort: null, modelListed: true, effortListed: true, defaultModel: 'a', ...over }, ...row2 })

  it('is offered to a connected row that lists models, and to none that is failing', () => {
    expect(rowModel(withModels(), 0, 1, NOW).choice).not.toBeNull()
    expect(rowModel(withModels({}, { state: 'failing', reason: 'connection' }), 0, 1, NOW).choice).toBeNull()
  })

  it('draws the row again when the choice changed, and not when nothing did', () => {
    const before = rowModels({ rows: [withModels()] }, NOW)
    const drawn = new Map(before.map((model) => [model.id, model.signature]))
    expect(diffRows(drawn, rowModels({ rows: [withModels()] }, NOW)).make).toEqual([])
    expect(diffRows(drawn, rowModels({ rows: [withModels({ model: 'b' })] }, NOW)).make).toEqual(['a'])
    expect(diffRows(drawn, rowModels({ rows: [withModels({ effort: 'high' })] }, NOW)).make).toEqual(['a'])
  })

  it('draws the row again when the models it lists changed', () => {
    const drawn = new Map(rowModels({ rows: [withModels()] }, NOW).map((model) => [model.id, model.signature]))
    const fewer = withModels({}, { models: [{ id: 'a', name: 'Model A', description: '', effortLevels: [] }] })
    expect(diffRows(drawn, rowModels({ rows: [fewer] }, NOW)).make).toEqual(['a'])
  })
})
