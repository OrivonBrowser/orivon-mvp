import { describe, expect, it } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { bundleTreeFromLeaves } from '../../../broker/policy/bundle-hash.js'
import { DDOC_PATH } from '../../../loader/ddoc-declaration.js'
import { leafOf } from '../../../loader/leaf-hash.js'
import type { NameRecord } from '../../resolution/records.js'
import { createRecordSource } from '../record-source.js'
import type { RecordTransport } from '../record-source.js'
import type { WebFetch } from '../egress.js'

const ENCODER = new TextEncoder()

function server (answers: Record<string, () => Response>): WebFetch {
  return async (url) => {
    const answer = answers[url]
    return answer === undefined ? new Response('missing', { status: 404 }) : answer()
  }
}

const transport = (fetch: WebFetch): RecordTransport => ({
  fetch,
  directFetch: async () => { throw new Error('directFetch must not be called') },
  resolveHost: async (host) => host === 'site.example' ? ['93.184.216.34'] : [],
  direct: false
})

const urlRecord = (url: string): NameRecord => ({ type: 'https', pointer: { kind: 'url', scheme: 'https', url }, provenance: { via: 'fixture' } })

/** The lines a mount reports, and those the report handed to the read of one file gets (none, when `watched` is false). */
async function linesOf (url: string, read: string, answers: Record<string, () => Response>, anchored?: Record<string, string>, watched = true): Promise<{ mounted: string[], read: string[] }> {
  const mounted: string[] = []
  const lines: string[] = []
  const records = [urlRecord(url)]
  if (anchored !== undefined) {
    const all = { [MANIFEST_PATH]: '{}', ...anchored }
    const entries = await Promise.all(Object.entries(all).map(async ([path, text]) => ({ path, byteLength: ENCODER.encode(text).length, leaf: await leafOf(path, ENCODER.encode(text).length, [ENCODER.encode(text)]) })))
    const root = (await bundleTreeFromLeaves(entries)).root
    answers[`https://site.example${DDOC_PATH}`] = () => new Response(JSON.stringify({ bundleHash: root, leaves: Object.fromEntries(entries.map((entry) => [entry.path, entry.leaf])) }), { headers: { 'content-type': 'application/json' } })
    records.push({ type: 'ddoc', pointer: { kind: 'ddoc-root', bundleHash: root }, provenance: { via: 'fixture' } })
  }
  const source = createRecordSource({ row: 'https', transport: transport(server(answers)) })
  const site = await source.mount('site.eth', records, undefined, undefined, { report: (line) => { mounted.push(line) } })
  const file = await site.open(read, undefined, undefined, watched ? (line) => { lines.push(line) } : undefined)
  for await (const _ of file.body) { /* drained */ }
  return { mounted, read: lines }
}

describe('what a web server source reports of a load', () => {
  it('names the server it looks up and the bytes of the file it read, and nothing of the address', async () => {
    const { mounted, read } = await linesOf('https://user:pass@site.example/base/', '/app.js', { 'https://site.example/base/app.js': () => new Response('x'.repeat(2048)) })
    expect(mounted).toEqual(['Looking up site.example'])
    expect(read).toEqual(['site.example: 2 KB read'])
    expect([...mounted, ...read].join('\n')).not.toMatch(/pass|base|https:/)
  })

  it('says it reads the hash tree and how large it is when the name anchors one', async () => {
    const { mounted, read } = await linesOf('https://site.example', '/app.js', { 'https://site.example/app.js': () => new Response('run()') }, { '/app.js': 'run()' })
    expect(mounted[0]).toBe('Looking up site.example')
    expect(mounted[1]).toBe('Reading the hash tree from site.example')
    expect(mounted[2]).toMatch(/^Checking the .+ hash tree from site\.example$/)
    expect(mounted).toHaveLength(3)
    expect(read).toEqual(['site.example: 5 B read'])
  })

  it('says the bytes of the document it read on the report that read is handed, and not on the mount\'s', async () => {
    const mountLines: string[] = []
    const onPage: string[] = []
    const source = createRecordSource({ row: 'https', transport: transport(server({ 'https://site.example/app.js': () => new Response('x'.repeat(2048)) })) })
    const site = await source.mount('site.eth', [urlRecord('https://site.example')], undefined, undefined, { report: (line) => { mountLines.push(line) } })
    const file = await site.open('/app.js', undefined, undefined, (line) => { onPage.push(line) })
    for await (const _ of file.body) { /* drained */ }
    expect(onPage).toEqual(['site.example: 2 KB read'])
    expect(mountLines).toEqual(['Looking up site.example'])
  })

  it('says nothing of a read that is handed no report, once the mount is done', async () => {
    const plain = await linesOf('https://site.example', '/app.js', { 'https://site.example/app.js': () => new Response('x'.repeat(2048)) }, undefined, false)
    expect(plain.mounted).toEqual(['Looking up site.example'])
    expect(plain.read).toEqual([])
    const anchored = await linesOf('https://site.example', '/app.js', { 'https://site.example/app.js': () => new Response('run()') }, { '/app.js': 'run()' }, false)
    expect(anchored.mounted).toHaveLength(3)
  })

  it('reports nothing, and serves the same, when nobody watches the load', async () => {
    const source = createRecordSource({ row: 'https', transport: transport(server({ 'https://site.example/a': () => new Response('abc') })) })
    const site = await source.mount('site.eth', [urlRecord('https://site.example')])
    expect(site.ddoc()).toEqual({ status: 'unchecked', refusals: [] })
  })
})
