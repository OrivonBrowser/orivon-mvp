import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { downloadPackage, shortOfSpace, spaceFor, WRONG_DOWNLOAD } from '../package-download.js'
import type { PackageDownload, PackageFetch } from '../package-download.js'
import { packageOf } from './signed-list.test-helpers.js'

const NAME = 'orivon_1.2.0_amd64.deb'
const BODY = Buffer.from('0123456789abcdefghij')
const file = packageOf(NAME, BODY)

let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-download-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const part = (): string => join(dir, `${NAME}.part`)

/** A body of `pieces`; with `breaks`, the stream fails after them instead of ending. */
function stream (pieces: Buffer[], breaks = false): ReadableStream<Uint8Array> {
  let at = 0
  return new ReadableStream<Uint8Array>({
    pull (controller) {
      const piece = pieces[at++]
      if (piece !== undefined) controller.enqueue(piece)
      else if (breaks) controller.error(new Error('connection reset'))
      else controller.close()
    }
  })
}

interface Server { readonly fetch: PackageFetch, readonly ranges: Array<string | undefined> }

function server (answer: (range: number) => Response): Server {
  const ranges: Array<string | undefined> = []
  return {
    ranges,
    fetch: async (_url, init) => {
      ranges.push(init.headers['range'])
      const found = /^bytes=(\d+)-$/.exec(init.headers['range'] ?? '')
      return answer(found === null ? 0 : Number(found[1]))
    }
  }
}

/** A server that honours Range. */
const ranging = (body = BODY): Server => server((from) => from === 0
  ? new Response(stream([body]), { status: 200 })
  : new Response(stream([body.subarray(from)]), { status: 206, headers: { 'content-range': `bytes ${String(from)}-${String(body.length - 1)}/${String(body.length)}` } }))

const request = (fetch: PackageFetch, over: Partial<PackageDownload> = {}): PackageDownload => ({
  fetch, url: 'https://example.invalid/pkg', dir, version: '1.2.0', file, idleMs: 2000, progress: () => {}, signal: new AbortController().signal, ...over
})

describe('downloadPackage', () => {
  it('writes the signed file and reports progress to its size', async () => {
    const seen: number[] = []
    const path = await downloadPackage(request(ranging().fetch, { progress: (at) => { seen.push(at.received) } }))
    expect(path).toBe(join(dir, NAME))
    expect(readFileSync(path)).toEqual(BODY)
    expect(seen.at(-1)).toBe(BODY.length)
    expect(existsSync(part())).toBe(false)
  })

  it('keeps what an interrupted transfer left, and goes on from it', async () => {
    const broken = server(() => new Response(stream([BODY.subarray(0, 7)], true), { status: 200 }))
    await expect(downloadPackage(request(broken.fetch))).rejects.toThrow()
    expect(readFileSync(part())).toEqual(BODY.subarray(0, 7))
    const good = ranging()
    expect(readFileSync(await downloadPackage(request(good.fetch)))).toEqual(BODY)
    expect(good.ranges).toEqual(['bytes=7-'])
  })

  it('keeps the part of a body that ended early', async () => {
    const short = server(() => new Response(stream([BODY.subarray(0, 5)]), { status: 200 }))
    await expect(downloadPackage(request(short.fetch))).rejects.toThrow(/ended before/)
    expect(readFileSync(part())).toEqual(BODY.subarray(0, 5))
  })

  it('starts again on a 200 to a range request', async () => {
    writeFileSync(part(), 'garbage')
    const whole = server(() => new Response(stream([BODY]), { status: 200 }))
    expect(readFileSync(await downloadPackage(request(whole.fetch)))).toEqual(BODY)
  })

  it.each([
    ['starts elsewhere', 'bytes 3-19/20'],
    ['is of another size', 'bytes 7-20/21'],
    ['says nothing', '']
  ])('does not go on from a 206 whose range %s', async (_what, range) => {
    writeFileSync(part(), BODY.subarray(0, 7))
    const answers = server((from) => from === 0
      ? new Response(stream([BODY]), { status: 200 })
      : new Response(stream([BODY.subarray(7)]), { status: 206, headers: range === '' ? {} : { 'content-range': range } }))
    expect(readFileSync(await downloadPackage(request(answers.fetch)))).toEqual(BODY)
    expect(answers.ranges).toEqual(['bytes=7-', undefined])
  })

  it('asks again from the start on a 416', async () => {
    writeFileSync(part(), BODY.subarray(0, 7))
    const answers = server((from) => from === 0 ? new Response(stream([BODY]), { status: 200 }) : new Response(null, { status: 416 }))
    expect(readFileSync(await downloadPackage(request(answers.fetch)))).toEqual(BODY)
  })

  it('removes a file whose hash is wrong, also after a resume', async () => {
    writeFileSync(part(), 'XXXXXXX')
    await expect(downloadPackage(request(ranging().fetch))).rejects.toThrow(WRONG_DOWNLOAD)
    expect(readdirSync(dir)).toEqual([])
  })

  it('stops past the signed size and removes what arrived', async () => {
    const long = server(() => new Response(stream([BODY, Buffer.from('more')]), { status: 200 }))
    await expect(downloadPackage(request(long.fetch))).rejects.toThrow(WRONG_DOWNLOAD)
    expect(readdirSync(dir)).toEqual([])
  })

  it('takes nothing from an answer that is not the file', async () => {
    const missing = server(() => new Response('no', { status: 404 }))
    await expect(downloadPackage(request(missing.fetch))).rejects.toThrow(/404/)
    expect(readdirSync(dir)).toEqual([])
  })

  it('gives up when the server never answers, and when the body stalls', async () => {
    const silent: PackageFetch = async () => await new Promise<Response>(() => {})
    await expect(downloadPackage(request(silent, { idleMs: 30 }))).rejects.toThrow(/stalled/)
    const stalls: PackageFetch = async () => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(BODY.subarray(0, 4)) } }), { status: 200 })
    await expect(downloadPackage(request(stalls, { idleMs: 30 }))).rejects.toThrow(/stalled/)
    expect(readFileSync(part())).toEqual(BODY.subarray(0, 4))
  })

  it('keeps the part when stopped', async () => {
    const stop = new AbortController()
    const hangs: PackageFetch = async () => new Response(new ReadableStream<Uint8Array>({ start (controller) { controller.enqueue(BODY.subarray(0, 4)) } }), { status: 200 })
    const running = downloadPackage(request(hangs, { signal: stop.signal, progress: () => { stop.abort(new Error('closing')) } }))
    await expect(running).rejects.toThrow('closing')
    expect(readFileSync(part())).toEqual(BODY.subarray(0, 4))
  })

  it('answers a file already there and complete without a request, and replaces a wrong one', async () => {
    writeFileSync(join(dir, NAME), BODY)
    const none = ranging()
    await downloadPackage(request(none.fetch))
    expect(none.ranges).toEqual([])
    writeFileSync(join(dir, NAME), 'wrong')
    expect(readFileSync(await downloadPackage(request(ranging().fetch)))).toEqual(BODY)
  })

  it('removes packages of other versions and nothing else', async () => {
    for (const name of ['orivon_1.1.0_amd64.deb', 'Orivon-Setup-1.1.0-x64.exe.part', 'Orivon-1.1.0-x86_64.AppImage', 'ready.json', 'claim']) writeFileSync(join(dir, name), 'x')
    await downloadPackage(request(ranging().fetch))
    expect(readdirSync(dir).sort()).toEqual(['claim', NAME, 'ready.json'])
  })

  it('does not write through a link left as the part', async () => {
    const outside = join(mkdtempSync(join(tmpdir(), 'orivon-outside-')), 'target')
    writeFileSync(outside, 'keep')
    symlinkSync(outside, part())
    await downloadPackage(request(ranging().fetch))
    expect(readFileSync(outside, 'utf8')).toBe('keep')
    rmSync(join(outside, '..'), { recursive: true, force: true })
  })
})

describe('the space a download needs', () => {
  it('is the rest of the package, three times it and a margin', async () => {
    const margin = 500 * 1024 * 1024
    expect(spaceFor(file)).toBe(4 * BODY.length + margin)
    writeFileSync(part(), BODY.subarray(0, 7))
    const needed = 4 * BODY.length - 7 + margin
    expect(await shortOfSpace(dir, file, async () => needed)).toBeUndefined()
    expect(await shortOfSpace(dir, file, async () => needed - 1)).toBe(needed)
    expect(await shortOfSpace(dir, file, async () => undefined)).toBeUndefined()
  })

  it('asks the real disk, through a folder that is not there yet', async () => {
    expect(await shortOfSpace(join(dir, 'a', 'b'), { ...file, size: 10 ** 15 })).toBeGreaterThan(10 ** 15)
  })

  it('removes what arrived when the disk is full', async () => {
    const full = server(() => new Response(new ReadableStream<Uint8Array>({
      start (controller) { controller.enqueue(BODY.subarray(0, 7)) },
      pull (controller) { controller.error(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })) }
    }), { status: 200 }))
    await expect(downloadPackage(request(full.fetch))).rejects.toThrow('no space left')
    expect(existsSync(part())).toBe(false)
  })
})
