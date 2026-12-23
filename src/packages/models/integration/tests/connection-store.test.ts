import { describe, expect, it } from 'vitest'
import { KINDS } from '../../engine/connection-kinds.js'
import { MAX_CONNECTIONS, addressFor, checkBaseUrl, connectionOf } from '../connection.js'
import type { NewConnection } from '../connection.js'
import { createConnectionStore } from '../connection-store.js'
import { NOW, memoryText, model } from './support.js'

const draft = (over: Partial<NewConnection> = {}): NewConnection => ({ kind: 'openai-compatible', name: 'My server', baseUrl: 'https://api.example.test/v1', billing: 'per-request', models: [model('gpt-x')], ...over })
const made = (kept = memoryText(), now: () => number = () => NOW) => createConnectionStore({ kinds: KINDS, kept, now })
const idOf = (result: ReturnType<ReturnType<typeof made>['add']>): string => { if (!result.ok) throw new Error('refused'); return result.connection.id }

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

  it('keeps a hosted service at its own address and gives Ollama its path', () => {
    expect(addressFor(KINDS, 'openai', undefined)).toMatchObject({ ok: true, url: 'https://api.openai.com/v1' })
    expect(addressFor(KINDS, 'openai', 'https://api.example.test/v1').ok).toBe(false)
    expect(addressFor(KINDS, 'ollama', undefined)).toMatchObject({ url: 'http://127.0.0.1:11434/v1', local: true })
    expect(addressFor(KINDS, 'ollama', 'https://ollama.example.test').ok).toBe(false)
    expect(addressFor(KINDS, 'openai-compatible', '  ').ok).toBe(false)
  })
})

describe('the connections kept', () => {
  it('keeps a description that holds no secret and reads it back', () => {
    const kept = memoryText()
    idOf(made(kept).add(draft()))
    expect([...kept.held.values()].join()).not.toMatch(/apiKey|secret|sk-/)
    expect(made(kept).list()).toEqual([expect.objectContaining({ name: 'My server', billing: 'per-request', on: true })])
  })

  it('refuses a wrong description and more than it keeps', () => {
    const connections = made()
    expect(connections.add(draft({ baseUrl: 'http://api.example.test' }))).toEqual({ ok: false, reason: 'invalid' })
    expect(connections.add(draft({ models: [model('a'), model('a')] }))).toEqual({ ok: false, reason: 'invalid' })
    expect(connections.add(draft({ name: '' }))).toEqual({ ok: false, reason: 'invalid' })
    for (let index = 0; index < MAX_CONNECTIONS; index++) expect(connections.add(draft()).ok).toBe(true)
    expect(connections.add(draft())).toEqual({ ok: false, reason: 'too-many' })
  })

  it('keeps the order the person gives, and a connection that is off stays in it', () => {
    const kept = memoryText()
    const connections = made(kept)
    const [a, b, c] = ['a', 'b', 'c'].map((name) => idOf(connections.add(draft({ name }))))
    expect(connections.move(c as string, 'up')).toBe(true)
    expect(connections.move(a as string, 'up')).toBe(true)
    expect(made(kept).list().map((each) => each.id)).toEqual([a, c, b])
    expect(connections.change(c as string, { on: false })).toMatchObject({ on: false, name: 'c' })
    expect(made(kept).get(c as string)).toMatchObject({ on: false })
    expect(connections.change(c as string, { name: '' })).toBeUndefined()
    expect(connections.move('model-ffffffffffff', 'down')).toBe(false)
  })

  it('forgets a connection and tells a listener of each change', () => {
    const connections = made()
    let heard = 0
    connections.onChange(() => { heard += 1 })
    const id = idOf(connections.add(draft()))
    expect(connections.remove(id)).toBe(true)
    expect(connections.remove(id)).toBe(false)
    expect(heard).toBe(2)
  })

  it('keeps the models the service listed again, and when, and refuses a list that is not one', () => {
    let clock = NOW
    const kept = memoryText()
    const connections = made(kept, () => clock)
    const id = idOf(connections.add(draft()))
    clock += 60_000
    const list = [model('gpt-x'), model('gpt-y')]
    expect(connections.setModels(id, list)).toMatchObject({ refreshedAt: clock })
    expect(made(kept).get(id)).toMatchObject({ refreshedAt: clock, addedAt: NOW, models: list })
    expect(connections.setModels(id, [model('a'), model('a')])).toBeUndefined()
    expect(connections.setModels('model-ffffffffffff', list)).toBeUndefined()
  })

  it('keeps what the person chose, replaces it whole, and keeps it when the models are listed again', () => {
    const connections = made()
    const id = idOf(connections.add(draft()))
    expect(connections.setChoice(id, { model: 'gpt-x', effort: 'high' })).toMatchObject({ model: 'gpt-x', effort: 'high' })
    connections.setModels(id, [model('gpt-x'), model('gpt-y')])
    expect(connections.get(id)).toMatchObject({ model: 'gpt-x', effort: 'high' })
    expect(connections.setChoice(id, { model: 'gpt-y' })).not.toHaveProperty('effort')
    expect(connections.setChoice('model-ffffffffffff', {})).toBeUndefined()
  })

  it('reads a damaged file as no connections, drops a wrong description, and reads only the known fields', () => {
    for (const held of ['garbage', JSON.stringify({ version: 1, connections: [{ id: '../x', kind: 'openai-compatible' }, 7] })]) {
      expect(made(memoryText(new Map([['connections', held]]))).list()).toEqual([])
    }
    const read = connectionOf(KINDS, { ...draft(), id: 'model-0123456789ab', addedAt: 1, apiKey: 'sk-leak', model: 'm'.repeat(200), effort: 'turbo' })
    expect(JSON.stringify(read)).not.toContain('sk-leak')
    expect(read).not.toHaveProperty('model')
    expect(read).not.toHaveProperty('effort')
  })

  it('drops a description that says a hosted service is elsewhere, or that it is paid another way than it is, so no edit of the file sends a key away or passes the paid switch', () => {
    const stored = (kind: string, baseUrl: string, billing: string): unknown => ({ ...draft(), kind, baseUrl, billing, id: 'model-0123456789ab', addedAt: 1 })
    expect(connectionOf(KINDS, stored('openai', 'https://api.openai.com/v1', 'per-request'))).toBeDefined()
    expect(connectionOf(KINDS, stored('openai', 'https://api.example.test/v1', 'per-request'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('chatgpt-plan', 'https://api.example.test/v1', 'subscription'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('openai', 'https://api.openai.com/v1', 'none'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('openai', 'https://api.openai.com/v1', 'subscription'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('chatgpt-plan', 'https://api.openai.com/v1', 'per-request'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('openai-compatible', 'http://127.0.0.1:1234/v1', 'per-request'))).toBeUndefined()
    expect(connectionOf(KINDS, stored('openai-compatible', 'https://api.example.test/v1', 'none'))).toBeUndefined()
  })

  it('keeps the paid switch off until the person turns it on', () => {
    const kept = memoryText()
    expect(made(kept).paid()).toBe(false)
    made(kept).setPaid(true)
    expect(made(kept).paid()).toBe(true)
    made(kept).setPaid(false)
    expect(made(kept).paid()).toBe(false)
  })
})
