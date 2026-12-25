import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, MAX_FINDINGS, MAX_SCAN_DEPTH, MAX_SCAN_FILES, MAX_SCAN_FOLDERS, MAX_SCAN_MS } from '../limits.js'
import { scanContent } from '../walk.js'
import { FAKE_SECRETS, XMP_PACKET, jpegOf, memorySource, pngOf, tiffOf } from './fixtures.test-helpers.js'

const kinds = async (files: Parameters<typeof memorySource>[0], options?: Parameters<typeof memorySource>[1]) => {
  const report = await scanContent(memorySource(files, options))
  return report.findings.map((finding) => `${finding.kind}:${finding.path}`)
}

describe('the walk of a site', () => {
  it('reaches every file below every folder and reports what each rule found, in an order that does not depend on the reads', async () => {
    const files = {
      'index.html': '<script src="https://cdn.example.org/x.js"></script>',
      'src/config.js': `export const key = "${FAKE_SECRETS['github'] ?? ''}"\n//# sourceMappingURL=config.js.map`,
      'src/config.js.map': '{"version":3}',
      'img/team.jpg': jpegOf({ exif: tiffOf({ ifd0: [0x010f], gps: [2, 4] }) }),
      'img/logo.png': pngOf({ xmp: XMP_PACKET }),
      'deep/a/b/c/d.txt': 'plain'
    }
    const source = memorySource(files)
    const report = await scanContent(source)
    expect(report.findings.map((finding) => `${finding.kind}:${finding.path}${finding.line === undefined ? '' : `:${String(finding.line)}`}`)).toEqual([
      'secret:src/config.js:1',
      'location:img/team.jpg',
      'image-metadata:img/logo.png',
      'image-metadata:img/team.jpg',
      'source-map:src/config.js:2',
      'source-map:src/config.js.map',
      'other-server:index.html:1'
    ])
    expect(report.files).toBe(6)
    expect(report.folders).toBe(7)
    expect(source.reads.sort()).toEqual(Object.keys(files).sort())
    const again = await scanContent(memorySource(files, { delay: async (path) => { await new Promise((resolve) => setTimeout(resolve, path.length % 3)) } }))
    expect(again.findings).toEqual(report.findings)
  })

  it('opens neither a font nor a video, and counts them', async () => {
    const source = memorySource({ 'a.woff2': 'xx', 'b.mp4': 'xx', 'c.txt': 'plain' })
    const report = await scanContent(source)
    expect(source.reads).toEqual(['c.txt'])
    expect(report.files).toBe(3)
    expect(report.findings).toEqual([])
  })

  it('scans a CID that is one file, from its root', async () => {
    const report = await scanContent(memorySource({ '': `token ${FAKE_SECRETS['npm'] ?? ''}` }))
    expect(report.findings.map((finding) => finding.kind)).toEqual(['secret'])
    expect(report.files).toBe(1)
  })

  it('reads binary files it does not understand without a finding', async () => {
    expect(await kinds({ 'data.xyz': Uint8Array.of(1, 0, 2, 0, 3) })).toEqual([])
  })
})

describe('what the scan could not read is a finding', () => {
  it('names a file that could not be read, with the reason, and carries on with the rest', async () => {
    const files = { 'a.txt': 'x', 'b.txt': `${FAKE_SECRETS['npm'] ?? ''}` }
    expect(await kinds(files, { failing: { 'a.txt': 'unavailable' } })).toEqual(['secret:b.txt', 'unreadable:a.txt'])
    const report = await scanContent(memorySource(files, { failing: { 'a.txt': 'unverifiable' } }))
    expect(report.findings.find((finding) => finding.kind === 'unreadable')?.reason).toBe('this file could not be checked: what was read did not match its content address')
  })

  it('names a folder that could not be listed', async () => {
    expect(await kinds({ 'sub/a.txt': 'x' }, { failing: { 'sub/': 'unavailable' } })).toEqual(['unreadable:sub'])
  })

  it('names entries that are neither file nor folder, and names no host can be asked for', async () => {
    const found = await kinds({ 'odd/x': 'x', 'back\\slash.txt': 'x', 'q?.txt': 'x', 'fine.txt': 'x' }, { kinds: { 'odd/x': 'other' } })
    expect(found.sort()).toEqual(['unreadable:back\\slash.txt', 'unreadable:odd/x', 'unreadable:q?.txt'].sort())
  })

  it('reports a file over the size the scan reads as a limit, and does not ask for it', async () => {
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    const source = memorySource({ 'big.js': big })
    const report = await scanContent(source)
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'limit', path: 'big.js', severity: 'block' })])
    expect(source.reads).toEqual([])
  })

  it('treats a file the host says is over the limit the same way', async () => {
    expect(await kinds({ 'x.js': 'x' }, { failing: { 'x.js': 'limit' } })).toEqual(['limit:x.js'])
  })
})

/** A source whose folders list the entries named in `twice` two (or `times`) times, as a directory built by hand with several links of one name does. */
function listingTwice (files: Parameters<typeof memorySource>[0], twice: readonly string[], times = 2, kindOfLater?: 'file' | 'folder'): ReturnType<typeof memorySource> {
  const inner = memorySource(files)
  return {
    ...inner,
    folder: async (path, signal) => {
      const answer = await inner.folder(path, signal)
      if (!answer.ok || answer.kind !== 'folder') return answer
      const repeated = answer.entries.filter((entry) => twice.includes(`${path === '' ? '' : `${path}/`}${entry.name}`)).flatMap((entry) => Array.from({ length: times - 1 }, () => ({ ...entry, kind: kindOfLater ?? entry.kind })))
      return { ...answer, entries: [...answer.entries, ...repeated] }
    }
  }
}

describe('a folder that names two entries alike', () => {
  const blocks = (report: Awaited<ReturnType<typeof scanContent>>): string[] => report.findings.filter((finding) => finding.severity === 'block').map((finding) => `${finding.kind}:${finding.path}`)

  it('blocks the check with a finding at the shared name, reads neither entry, and still reads the rest of the folder', async () => {
    const source = listingTwice({ 'index.html': 'plain', 'config.js': `export const token = "${FAKE_SECRETS['github'] ?? ''}"` }, ['config.js'])
    const report = await scanContent(source)
    expect(blocks(report)).toEqual(['unreadable:config.js'])
    expect(report.findings.find((finding) => finding.kind === 'unreadable')?.reason).toBe('this folder names two entries alike, so only one of them can be checked')
    expect(source.reads).toEqual(['index.html'])
  })

  it('blocks it for a name repeated more than twice with one finding, and for a file that shares its name with a folder', async () => {
    expect(blocks(await scanContent(listingTwice({ 'a.txt': 'x', 'b.txt': 'y' }, ['a.txt'], 3)))).toEqual(['unreadable:a.txt'])
    expect(blocks(await scanContent(listingTwice({ 'app/main.js': 'x', 'ok.txt': 'y' }, ['app'], 2, 'file')))).toEqual(['unreadable:app'])
  })

  it('blocks it in a folder below the root, naming the path, and still walks the other folders', async () => {
    const source = listingTwice({ 'site/a/key.txt': 'x', 'site/a/ok.txt': 'y', 'site/b/fine.txt': 'z' }, ['site/a/key.txt'])
    const report = await scanContent(source)
    expect(blocks(report)).toEqual(['unreadable:site/a/key.txt'])
    expect(source.reads.sort()).toEqual(['site/a/ok.txt', 'site/b/fine.txt'])
  })

  it('does not take names that differ in case or in a character as the same name, and finds nothing in a folder whose names are all different', async () => {
    const source = memorySource({ 'Config.js': 'a', 'config.js': 'b', 'config.js.txt': 'c' })
    expect(blocks(await scanContent(source))).toEqual([])
    expect(source.reads.sort()).toEqual(['Config.js', 'config.js', 'config.js.txt'])
  })
})

describe('the bounds', () => {
  it('stops at the file bound with a finding for it, never a pass', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_SCAN_FILES + 20; i += 1) files[`f/${String(i).padStart(5, '0')}.txt`] = 'a'
    const report = await scanContent(memorySource(files))
    expect(report.files).toBe(MAX_SCAN_FILES)
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'limit', severity: 'block', path: '' })])
    expect(report.findings[0]?.reason).toContain(`more than ${String(MAX_SCAN_FILES)} files`)
  })

  it('stops at the folder bound', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_SCAN_FOLDERS + 5; i += 1) files[`d${String(i).padStart(4, '0')}/a.txt`] = 'a'
    const report = await scanContent(memorySource(files))
    expect(report.findings.map((finding) => finding.kind)).toEqual(['limit'])
    expect(report.folders).toBe(MAX_SCAN_FOLDERS)
  })

  it('does not go deeper than the depth bound, and says where', async () => {
    const path = `${Array.from({ length: MAX_SCAN_DEPTH + 2 }, (_, i) => `l${String(i)}`).join('/')}/leaf.txt`
    const report = await scanContent(memorySource({ [path]: 'x' }))
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'limit', severity: 'block' })])
    expect(report.findings[0]?.path.split('/')).toHaveLength(MAX_SCAN_DEPTH + 1)
  })

  it('says a folder listing was cut off', async () => {
    const report = await scanContent(memorySource({ 'a/1.txt': 'x', 'a/2.txt': 'x' }, { more: new Set(['a']) }))
    expect(report.findings).toEqual([expect.objectContaining({ kind: 'limit', path: 'a' })])
  })

  it('stops at the byte bound when the files together hold more than the scan reads', async () => {
    const files: Record<string, Uint8Array> = {}
    for (let i = 0; i < 20; i += 1) files[`b${String(i).padStart(2, '0')}.txt`] = new Uint8Array(MAX_FILE_BYTES - 1).fill(97)
    const report = await scanContent(memorySource(files))
    expect(report.findings.map((finding) => finding.kind)).toEqual(['limit'])
    expect(report.findings[0]?.reason).toContain('bytes')
    expect(report.files).toBeLessThan(20)
  })

  it('stops at the time bound and says so', async () => {
    let clock = 0
    const source = memorySource({ 'a.txt': 'x', 'b.txt': 'x' })
    const report = await scanContent(source, { now: () => { clock += MAX_SCAN_MS; return clock } })
    expect(report.findings.map((finding) => finding.kind)).toEqual(['limit'])
    expect(report.findings[0]?.reason).toContain('seconds and stopped')
  })

  it('keeps the first findings and counts the ones it drops', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_FINDINGS + 30; i += 1) files[`m${String(i).padStart(3, '0')}.js.map`] = '{}'
    const report = await scanContent(memorySource(files))
    expect(report.findings).toHaveLength(MAX_FINDINGS)
    expect(report.omitted).toBe(30)
  })

  it('keeps a finding that blocks when warnings already fill the report', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < MAX_FINDINGS; i += 1) files[`p${String(i).padStart(3, '0')}.html`] = '<script src="https://cdn.example.org/x.js"></script>'
    files['z-notes.txt'] = `token ${FAKE_SECRETS['npm'] ?? ''}`
    const report = await scanContent(memorySource(files))
    expect(report.findings.filter((finding) => finding.severity === 'block').map((finding) => finding.path)).toEqual(['z-notes.txt'])
    expect(report.findings).toHaveLength(MAX_FINDINGS)
    expect(report.omitted).toBe(1)
  })

  it('throws when the caller leaves, since a scan nobody waits for has no report', async () => {
    const controller = new AbortController()
    const source = memorySource({ 'a.txt': 'x' }, { delay: async () => { controller.abort() } })
    await expect(scanContent(source, { signal: controller.signal })).rejects.toBeDefined()
  })
})
