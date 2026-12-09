import { describe, expect, it } from 'vitest'
import { fail } from '../../../../broker/errors.js'
import { MAX_FILE_BYTES } from '../../../publish-scan/limits.js'
import { scanContent } from '../../../publish-scan/walk.js'
import { FAKE_SECRETS } from '../../../publish-scan/tests/fixtures.test-helpers.js'
import { scanSourceOf, type AskScanFunction } from '../scan-source.js'

const SOURCE = { by: 'upload-1', group: 'scan', list: 'stagedList', read: 'stagedRead' }
const signal = new AbortController().signal
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

/** A provider holding `files`, answering `stagedList` and `stagedRead` as the standard says. */
function holding (files: Record<string, string>): AskScanFunction & { readonly asked: Array<readonly unknown[]> } {
  const asked: Array<readonly unknown[]> = []
  const ask: AskScanFunction = async (fn, args) => {
    asked.push([fn, ...args])
    const path = String(args[1])
    if (fn === 'stagedRead') {
      if (files[path] === undefined) throw fail('unavailable', 'no such file')
      return text(files[path])
    }
    const prefix = path === '' ? '' : `${path}/`
    const names = new Map<string, { name: string, kind: 'file' | 'folder', size: number }>()
    for (const [name, content] of Object.entries(files)) {
      if (!name.startsWith(prefix)) continue
      const rest = name.slice(prefix.length)
      const child = rest.split('/')[0] as string
      names.set(child, { name: child, kind: rest.includes('/') ? 'folder' : 'file', size: rest.includes('/') ? 0 : content.length })
    }
    return { kind: 'folder', entries: [...names.values()], more: false }
  }
  return Object.assign(ask, { asked })
}

describe('the scan reads a source through the provider that answers the call', () => {
  it('asks the list and read functions of the source for what its `by` names, by path, and nothing else', async () => {
    const provider = holding({ 'index.html': 'hi', 'css/a.css': 'a {}' })
    const report = await scanContent(scanSourceOf(SOURCE, provider))
    expect(report).toMatchObject({ files: 2, folders: 2, findings: [] })
    expect(provider.asked).toContainEqual(['stagedList', 'upload-1', ''])
    expect(provider.asked).toContainEqual(['stagedRead', 'upload-1', 'css/a.css'])
    expect(provider.asked.every(([fn, by]) => (fn === 'stagedList' || fn === 'stagedRead') && by === 'upload-1')).toBe(true)
  })

  it('finds what is in the files it reads, as it does for any other source', async () => {
    const report = await scanContent(scanSourceOf(SOURCE, holding({ 'config.js': `const key = "${FAKE_SECRETS['github'] ?? ''}"` })))
    expect(report.findings.map((finding) => `${finding.kind} ${finding.path}`)).toEqual(['secret config.js'])
  })
})

describe('what could not be read is a finding of its own, never a pass', () => {
  const failing = (error: unknown): AskScanFunction => async () => { throw error }

  it('says a provider that cannot be asked, one that refuses and one that holds a bound each in their own words', async () => {
    for (const [error, failure] of [[fail('unavailable', 'x'), 'unavailable'], [fail('timeout', 'x'), 'unavailable'], [fail('limit', 'x'), 'limit'], [fail('denied', 'x'), 'refused'], [fail('invalid', 'x'), 'refused'], [new Error('boom'), 'unavailable']] as const) {
      const source = scanSourceOf(SOURCE, failing(error))
      expect(await source.folder('', signal), String(failure)).toEqual({ ok: false, failure })
      expect(await source.file('a.txt', signal), String(failure)).toEqual({ ok: false, failure })
    }
  })

  it('says a read the scan stopped was stopped, whatever the provider answered', async () => {
    const stopped = new AbortController()
    stopped.abort()
    const source = scanSourceOf(SOURCE, failing(fail('unavailable', 'x')))
    expect(await source.folder('', stopped.signal)).toEqual({ ok: false, failure: 'cancelled' })
    expect(await source.file('a.txt', stopped.signal)).toEqual({ ok: false, failure: 'cancelled' })
  })

  it('says an answer that is not a list, or not bytes, is a read that could not be made', async () => {
    for (const answer of [null, 'text', [], { kind: 'folder' }, { kind: 'folder', entries: 'x', more: false }, { kind: 'dir', entries: [], more: false }, { kind: 'folder', entries: [], more: 'no' }, { kind: 'folder', entries: [{ name: 'a', kind: 'file', size: -1 }], more: false }, { kind: 'folder', entries: [{ name: 'a', kind: 'link', size: 1 }], more: false }, { kind: 'folder', entries: [{ name: 5, kind: 'file', size: 1 }], more: false }]) {
      expect(await scanSourceOf(SOURCE, async () => answer).folder('', signal), JSON.stringify(answer)).toEqual({ ok: false, failure: 'unavailable' })
    }
    for (const answer of [null, 'text', [1, 2], { length: 1 }]) {
      expect(await scanSourceOf(SOURCE, async () => answer).file('a.txt', signal), JSON.stringify(answer)).toEqual({ ok: false, failure: 'unavailable' })
    }
  })

  it('says a file larger than a read returns is past the bound, and gives a list with every entry the provider named', async () => {
    expect(await scanSourceOf(SOURCE, async () => new Uint8Array(MAX_FILE_BYTES + 1)).file('big.bin', signal)).toEqual({ ok: false, failure: 'limit' })
    const listed = await scanSourceOf(SOURCE, async () => ({ kind: 'folder', entries: [{ name: 'a', kind: 'file', size: 1 }, { name: 'b', kind: 'other', size: 0 }], more: true })).folder('', signal)
    expect(listed).toEqual({ ok: true, kind: 'folder', entries: [{ name: 'a', kind: 'file', size: 1 }, { name: 'b', kind: 'other', size: 0 }], more: true })
  })
})
