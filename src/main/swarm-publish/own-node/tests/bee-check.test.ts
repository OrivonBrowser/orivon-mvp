import { describe, expect, it } from 'vitest'
import { checkBeeNode } from '../bee-check.js'
import { NodeRefused } from '../node-fetch.js'
import type { NodeFetch } from '../node-fetch.js'

const ENDPOINT = 'http://127.0.0.1:1633'
const HEALTH = { status: 'ok', version: '2.5.0-5ffd6e3d', apiVersion: '7.2.0' }
const STAMPS = { stamps: [] }

type Answer = Response | Error
const json = (value: unknown, status = 200): Response => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })

function node (answers: Record<string, Answer>): { fetch: NodeFetch, asked: string[] } {
  const asked: string[] = []
  const fetch: NodeFetch = async (url) => {
    const path = url.slice(ENDPOINT.length)
    asked.push(path)
    const answer = answers[path] ?? new Response('not found', { status: 404 })
    if (answer instanceof Error) throw answer
    return answer
  }
  return { fetch, asked }
}

describe('whether an address answers as a Swarm node', () => {
  it('is yes for a node whose health and list of batches are what a Bee node answers, and gives its API version', async () => {
    const fake = node({ '/health': json(HEALTH), '/stamps': json(STAMPS) })
    expect(await checkBeeNode(fake.fetch, ENDPOINT)).toEqual({ ok: true, apiVersion: '7.2.0' })
    expect(fake.asked).toEqual(['/health', '/stamps'])
  })

  it('is yes for a node with batches', async () => {
    const fake = node({ '/health': json(HEALTH), '/stamps': json({ stamps: [{ batchID: 'ab'.repeat(32) }] }) })
    expect((await checkBeeNode(fake.fetch, ENDPOINT)).ok).toBe(true)
  })

  it.each([
    ['a page of html', new Response('<html><body>hello</body></html>', { status: 200 })],
    ['an answer that is not an object', json(['ok'])],
    ['an object with no status', json({ version: '2.5.0', apiVersion: '7.2.0' })],
    ['a status that is not ok', json({ ...HEALTH, status: 'nok' })],
    ['no version', json({ status: 'ok', apiVersion: '7.2.0' })],
    ['no API version', json({ status: 'ok', version: '2.5.0' })],
    ['an API version that is not three numbers', json({ ...HEALTH, apiVersion: '7.2' })],
    ['an API version with markup in it', json({ ...HEALTH, apiVersion: '7.2.0<script>' })],
    ['a version with markup in it', json({ ...HEALTH, version: '<img src=x onerror=alert(1)>' })],
    ['a version that is far too long', json({ ...HEALTH, version: 'a'.repeat(200) })],
    ['a version that is a number', json({ ...HEALTH, version: 2 })],
    ['not found', new Response('nothing here', { status: 404 })],
    ['a server error', new Response('boom', { status: 500 })],
    ['a redirect', new Response(null, { status: 302, headers: { location: 'http://elsewhere.example/health' } })]
  ])('is no for %s at /health', async (_name, health) => {
    const fake = node({ '/health': health, '/stamps': json(STAMPS) })
    expect(await checkBeeNode(fake.fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'not-a-node' })
    expect(fake.asked).toEqual(['/health'])
  })

  it.each([
    ['an answer that is not an object', json('hello')],
    ['an object with no list', json({ message: 'ok' })],
    ['a list that is not one', json({ stamps: 'none' })],
    ['not found', new Response('', { status: 404 })]
  ])('is no for %s at /stamps', async (_name, stamps) => {
    expect(await checkBeeNode(node({ '/health': json(HEALTH), '/stamps': stamps }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'not-a-node' })
  })

  it.each([401, 403])('says a token is wanted when %i comes from /stamps', async (status) => {
    expect(await checkBeeNode(node({ '/health': json(HEALTH), '/stamps': json({ message: 'unauthorized' }, status) }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'token' })
  })

  it.each([401, 403])('says a token is wanted when %i comes from /health', async (status) => {
    expect(await checkBeeNode(node({ '/health': json({ message: 'unauthorized' }, status) }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'token' })
  })

  it('says nothing answered when the node cannot be reached', async () => {
    expect(await checkBeeNode(node({ '/health': new Error('connection refused') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'unreachable' })
  })

  it('says nothing answered when an answer is larger than a node may send', async () => {
    const huge = new Error('the node\'s answer is larger than it may be')
    expect(await checkBeeNode(node({ '/health': huge }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'unreachable' })
  })

  it('says a name leads inside when the fetch refuses it', async () => {
    expect(await checkBeeNode(node({ '/health': new NodeRefused('inside') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'inside' })
  })

  it('says a name connected inside when the answer came from there, or went by a proxy there, and that where it connected could not be told apart', async () => {
    expect(await checkBeeNode(node({ '/health': new NodeRefused('connected-inside') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'inside' })
    expect(await checkBeeNode(node({ '/health': new NodeRefused('proxy') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'inside' })
    expect(await checkBeeNode(node({ '/health': new NodeRefused('unobserved') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'unjudged' })
    expect(await checkBeeNode(node({ '/health': new NodeRefused('elsewhere') }).fetch, ENDPOINT)).toEqual({ ok: false, outcome: 'unreachable' })
  })

  it('gives up when the signal ends', async () => {
    const controller = new AbortController()
    const waiting: NodeFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const pending = checkBeeNode(waiting, ENDPOINT, controller.signal)
    controller.abort()
    expect(await pending).toEqual({ ok: false, outcome: 'unreachable' })
  })
})
