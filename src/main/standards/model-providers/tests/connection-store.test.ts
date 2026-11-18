import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_CONNECTIONS, checkBaseUrl, connectionOf, rowIdOf } from '../connection.js'
import type { NewConnection } from '../connection.js'
import { createConnectionStore } from '../connection-store.js'

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-model-connections-'))
  path = join(dir, 'model-connections.json')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const model = { id: 'gpt-x', name: 'GPT X', contextTokens: 128000, outputTokens: 4096, tools: true, images: false }
const draft = (over: Partial<NewConnection> = {}): NewConnection => ({ kind: 'openai-compatible', name: 'My server', baseUrl: 'https://api.example.test/v1', billing: 'per-request', models: [model], ...over })
const store = (over: { privateSession?: boolean } = {}) => createConnectionStore({ path, now: () => 1_800_000_000_000, ...over })

describe('the address of a connection', () => {
  it.each([
    ['https://api.example.test/v1', 'https://api.example.test/v1', false],
    ['https://api.example.test/v1/', 'https://api.example.test/v1', false],
    ['http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/v1', true],
    ['http://localhost:1234', 'http://localhost:1234', true],
    ['http://192.168.1.20:8080/v1', 'http://192.168.1.20:8080/v1', true],
    ['https://192.168.1.20/v1', 'https://192.168.1.20/v1', true]
  ])('accepts %s', (given, kept, local) => {
    expect(checkBaseUrl(given)).toEqual({ ok: true, url: kept, local })
  })

  it.each([
    'not an address', 'ftp://api.example.test', 'http://api.example.test/v1', 'http://8.8.8.8/v1',
    'https://user:pass@api.example.test/v1', 'https://api.example.test/v1?key=abc', 'https://api.example.test/v1#x'
  ])('refuses %s', (given) => {
    expect(checkBaseUrl(given).ok).toBe(false)
  })
})

describe('the connections kept', () => {
  it('keeps a description in a file that holds no secret and reads it back', () => {
    const made = store().add(draft())
    expect(made.ok).toBe(true)
    const file = readFileSync(path, 'utf8')
    expect(file).toContain('"model-')
    expect(file).not.toMatch(/apiKey|secret|sk-/)
    const next = store()
    expect(next.list()).toHaveLength(1)
    expect(next.list()[0]).toMatchObject({ name: 'My server', baseUrl: 'https://api.example.test/v1', billing: 'per-request' })
  })

  it('names each connection by an id its row and its provider share', () => {
    const made = store().add(draft())
    if (!made.ok) throw new Error('refused')
    expect(made.connection.id).toMatch(/^model-[a-f0-9]{12}$/)
    expect(rowIdOf(made.connection.id)).toBe(`builtin:${made.connection.id}`)
  })

  it('refuses a wrong description and more than it keeps', () => {
    const connections = store()
    expect(connections.add(draft({ baseUrl: 'http://api.example.test' }))).toEqual({ ok: false, reason: 'invalid' })
    expect(connections.add(draft({ models: [model, model] }))).toEqual({ ok: false, reason: 'invalid' })
    expect(connections.add(draft({ name: '' }))).toEqual({ ok: false, reason: 'invalid' })
    for (let index = 0; index < MAX_CONNECTIONS; index++) expect(connections.add(draft()).ok).toBe(true)
    expect(connections.add(draft())).toEqual({ ok: false, reason: 'too-many' })
  })

  it('forgets a connection and tells a listener of each change', () => {
    const connections = store()
    let heard = 0
    connections.onChange(() => { heard += 1 })
    const made = connections.add(draft())
    if (!made.ok) throw new Error('refused')
    expect(connections.remove(made.connection.id)).toBe(true)
    expect(connections.remove(made.connection.id)).toBe(false)
    expect(heard).toBe(2)
    expect(store().list()).toEqual([])
  })

  it('keeps the models the service listed again, and when, and refuses a list that is not one', () => {
    let clock = 1_800_000_000_000
    const connections = createConnectionStore({ path, now: () => clock })
    const made = connections.add(draft())
    if (!made.ok) throw new Error('refused')
    clock += 60_000
    const next = { ...model, id: 'gpt-y' }
    expect(connections.setModels(made.connection.id, [model, next])).toMatchObject({ refreshedAt: clock, models: [model, next] })
    expect(createConnectionStore({ path, now: () => clock }).list()[0]).toMatchObject({ refreshedAt: clock, addedAt: 1_800_000_000_000, models: [model, next] })
    expect(connections.setModels(made.connection.id, [model, model])).toBeUndefined()
    expect(connections.setModels('model-ffffffffffff', [model])).toBeUndefined()
    expect(connections.get(made.connection.id)?.models).toHaveLength(2)
  })

  it('keeps what the person chose for a connection, replaces it whole, and keeps it when the models are listed again', () => {
    const connections = store()
    const made = connections.add(draft())
    if (!made.ok) throw new Error('refused')
    let heard = 0
    connections.onChange(() => { heard += 1 })
    expect(connections.setChoice(made.connection.id, { model: 'gpt-x', effort: 'high' })).toMatchObject({ model: 'gpt-x', effort: 'high' })
    expect(store().list()[0]).toMatchObject({ model: 'gpt-x', effort: 'high' })
    expect(heard, 'listeners are told').toBe(1)
    connections.setModels(made.connection.id, [model, { ...model, id: 'gpt-y' }])
    expect(connections.get(made.connection.id)).toMatchObject({ model: 'gpt-x', effort: 'high' })
    const cleared = connections.setChoice(made.connection.id, { model: 'gpt-y' })
    expect(cleared).toMatchObject({ model: 'gpt-y' })
    expect(cleared).not.toHaveProperty('effort')
    expect(store().list()[0]).not.toHaveProperty('effort')
    expect(connections.setChoice('model-ffffffffffff', { model: 'gpt-x' })).toBeUndefined()
    expect(JSON.parse(readFileSync(path, 'utf8')).connections[0]).toMatchObject({ model: 'gpt-y' })
  })

  it('reads a choice from a file only when it is a short model and a known level, and a connection kept before choices existed as one with none', () => {
    const made = store().add(draft())
    if (!made.ok) throw new Error('refused')
    expect(store().list()[0]).not.toHaveProperty('model')
    const file = JSON.parse(readFileSync(path, 'utf8')) as { connections: Array<Record<string, unknown>> }
    writeFileSync(path, JSON.stringify({ version: 1, connections: [{ ...file.connections[0], model: 'm'.repeat(200), effort: 'turbo' }] }))
    expect(store().list()).toHaveLength(1)
    expect(store().list()[0]).not.toHaveProperty('model')
    expect(store().list()[0]).not.toHaveProperty('effort')
  })

  it('keeps a private session in memory and writes no file', () => {
    const connections = store({ privateSession: true })
    expect(connections.add(draft()).ok).toBe(true)
    expect(connections.list()).toHaveLength(1)
    expect(existsSync(path)).toBe(false)
  })

  it('reads a damaged file as no connections, and drops a description that is wrong', () => {
    writeFileSync(path, 'garbage')
    expect(store().list()).toEqual([])
    writeFileSync(path, JSON.stringify({ version: 1, connections: [{ id: '../x', kind: 'openai-compatible' }, 7] }))
    expect(store().list()).toEqual([])
  })

  it('reads only the known fields of a description', () => {
    const made = connectionOf({ ...draft(), id: 'model-0123456789ab', addedAt: 1, apiKey: 'sk-leak' })
    expect(made).toBeDefined()
    expect(JSON.stringify(made)).not.toContain('sk-leak')
  })
})
