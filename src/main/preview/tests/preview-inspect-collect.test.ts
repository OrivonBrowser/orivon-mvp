import { describe, expect, it } from 'vitest'
import { InspectionCollector, NO_NETWORK, shapeInspection, shownAddress, statusOf } from '../preview-inspect-collect.js'
import { INSPECT_LIMITS } from '../preview-inspect-rules.js'
import type { InspectedPicture } from '../preview-inspect-rules.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HOST = `${CID}.ipfs.orivon`
const OWN = `https://${HOST}`
const PICTURE: InspectedPicture = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png', width: 10, height: 6, cut: false }

describe('the address a line names', () => {
  it('is a file of the folder by its path, and anything else by its host and path, with no scheme, query, credential or inline data', () => {
    expect(shownAddress(`${OWN}/img/a.png?token=1#x`, HOST)).toBe('/img/a.png')
    expect(shownAddress('http://user:pw@127.0.0.1:8080/data?x=1', HOST)).toBe('127.0.0.1:8080/data')
    expect(shownAddress('data:text/plain;base64,AAAAAAAA', HOST)).toBe('data: address')
    expect(shownAddress(`blob:${OWN}/0b1c`, HOST)).toBe('blob: address')
    expect(shownAddress('not an address', HOST)).toBe('not an address')
    expect(shownAddress('', HOST)).toBe('')
    expect(shownAddress(`${OWN}/${'a'.repeat(400)}`, HOST)).toHaveLength(INSPECT_LIMITS.loadPathChars)
  })
})

describe('the lines a page writes to its console', () => {
  it('keeps warnings and errors, and nothing the page only says', () => {
    const heard = new InspectionCollector(CID)
    heard.console('info', 'a log line', `${OWN}/app.js`, 3)
    heard.console('debug', 'a debug line', `${OWN}/app.js`, 4)
    heard.console('warning', 'watering is late', `${OWN}/app.js`, 5)
    heard.console('error', 'soil sensor offline', `${OWN}/app.js`, 6)
    expect(heard.collected().console).toEqual([
      { level: 'warning', message: 'watering is late', source: '/app.js', line: 5 },
      { level: 'error', message: 'soil sensor offline', source: '/app.js', line: 6 }
    ])
    expect(heard.collected().errors).toEqual([])
  })

  it('tells an uncaught error apart from a line the page wrote, whatever the page calls it', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'Uncaught Error: boom', `${OWN}/app.js`, 9)
    heard.console('error', 'Uncaught (in promise) TypeError: x is undefined', `${OWN}/app.js`, 12)
    heard.console('error', 'The page said: Uncaught nothing', `${OWN}/app.js`, 13)
    expect(heard.collected().errors).toEqual([
      { message: 'Uncaught Error: boom', source: '/app.js', line: 9 },
      { message: 'Uncaught (in promise) TypeError: x is undefined', source: '/app.js', line: 12 }
    ])
    expect(heard.collected().console).toHaveLength(1)
  })

  it('reads a request the page\'s policy refused as a load that has no network, and one inside the folder as the preview\'s policy', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'Refused to connect to \'http://127.0.0.1:8080/data?k=1\' because it violates the following Content Security Policy directive: "connect-src \'none\'".', `${OWN}/`, 1)
    heard.console('error', 'Refused to load the image \'https://cdn.example/logo.png\' because it violates the following Content Security Policy directive: "img-src \'self\'".', `${OWN}/`, 2)
    heard.console('error', `Refused to frame '${OWN}/x.html' because it violates the following Content Security Policy directive: "frame-ancestors 'none'".`, `${OWN}/`, 3)
    expect(heard.collected().loads).toEqual([
      { path: '127.0.0.1:8080/data', reason: NO_NETWORK },
      { path: 'cdn.example/logo.png', reason: NO_NETWORK },
      { path: '/x.html', reason: 'the preview\'s policy turned it away' }
    ])
    expect(heard.collected().console).toEqual([])
  })

  it('reads the newer wording of a refusal the same way, and tells the fetch that was refused once', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'Connecting to \'http://127.0.0.1:36843/data\' violates the following Content Security Policy directive: "connect-src \'none\'". The action has been blocked.', `${OWN}/app.js`, 8)
    heard.console('error', 'Fetch API cannot load http://127.0.0.1:36843/data. Refused to connect because it violates the document\'s Content Security Policy.', `${OWN}/app.js`, 8)
    heard.console('error', 'Loading the image \'https://cdn.example/logo.png\' violates the following Content Security Policy directive: "img-src \'self\'". The action has been blocked.', `${OWN}/app.js`, 9)
    expect(heard.collected().loads).toEqual([
      { path: '127.0.0.1:36843/data', reason: NO_NETWORK },
      { path: 'cdn.example/logo.png', reason: NO_NETWORK }
    ])
    expect(heard.collected().console).toEqual([])
  })

  it('keeps a refusal that names no address as a line of the console, and leaves out what the browser\'s own scripts wrote and its warning about the sandbox it gives the page', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'Refused to execute inline script because it violates the following Content Security Policy directive: "script-src \'self\'".', `${OWN}/`, 4)
    heard.console('warning', '%cElectron Security Warning (Insecure Content-Security-Policy) font-weight: bold; This renderer process has either no Content Security Policy set', 'node:electron/js2c/sandbox_bundle', 2)
    expect(heard.collected().loads).toEqual([])
    expect(heard.collected().console).toHaveLength(1)
    expect(heard.collected().console[0]?.message).toContain('inline script')
    heard.console('warning', 'An iframe which has both allow-scripts and allow-same-origin for its sandbox attribute can escape its sandboxing.', `${OWN}/about.html`, 0)
    expect(heard.collected().console).toHaveLength(1)
  })

  it('leaves out the browser\'s own line for a failed load, which is told where it was answered', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'Failed to load resource: the server responded with a status of 404 ()', `${OWN}/missing.png`, 0)
    expect(heard.collected()).toMatchObject({ console: [], errors: [], loads: [] })
  })

  it('keeps a line a page repeats once, and the first of each bound\'s worth, and counts what the bounds left out', () => {
    const heard = new InspectionCollector(CID)
    for (let n = 0; n < 5; n++) heard.console('error', 'same line', `${OWN}/a.js`, 1)
    expect(heard.collected().console).toHaveLength(1)
    expect(heard.collected().omitted).toBe(0)
    for (let n = 0; n < INSPECT_LIMITS.consoleLines + 4; n++) heard.console('warning', `line ${String(n)}`, `${OWN}/a.js`, n)
    for (let n = 0; n < INSPECT_LIMITS.errors + 2; n++) heard.console('error', `Uncaught Error: ${String(n)}`, `${OWN}/a.js`, n)
    for (let n = 0; n < INSPECT_LIMITS.loads + 1; n++) heard.answered(`${OWN}/f${String(n)}.png`, 404)
    const kept = heard.collected()
    expect([kept.console.length, kept.errors.length, kept.loads.length]).toEqual([INSPECT_LIMITS.consoleLines, INSPECT_LIMITS.errors, INSPECT_LIMITS.loads])
    // The repeats took one place of the console's thirty; of the 34 lines after them 29 fit and 5 did not, and 2 errors and 1 load did not either.
    expect(kept.omitted).toBe(5 + 2 + 1)
  })

  it('cuts a long message and a line number nobody could have, and keeps the line as zero when the page gave none', () => {
    const heard = new InspectionCollector(CID)
    heard.console('error', 'x'.repeat(900), `${OWN}/a.js`, -4)
    heard.console('warning', 'y', '', Number.NaN)
    expect(heard.collected().console[0]).toMatchObject({ message: 'x'.repeat(INSPECT_LIMITS.messageChars), line: 0 })
    expect(heard.collected().console[1]).toEqual({ level: 'warning', message: 'y', source: '', line: 0 })
  })
})

describe('the files a page asked for that were not served', () => {
  it('names each with the reason the preview gave, and leaves a served file alone', () => {
    const heard = new InspectionCollector(CID)
    heard.answered(`${OWN}/ok.js`, 200)
    heard.answered(`${OWN}/missing.png`, 404)
    heard.answered(`${OWN}/big.bin`, 413)
    heard.answered(`${OWN}/bad.js`, 502)
    heard.answered(`${OWN}/gone.js`, 410)
    heard.answered(`${OWN}/post`, 405)
    heard.answered(`${OWN}/odd`, 418)
    expect(heard.collected().loads).toEqual([
      { path: '/missing.png', reason: 'no such file in this folder' },
      { path: '/big.bin', reason: 'too large to show in a preview' },
      { path: '/bad.js', reason: 'does not match its content id' },
      { path: '/gone.js', reason: 'the files are no longer kept on this computer' },
      { path: '/post', reason: 'a preview answers GET and HEAD only' },
      { path: '/odd', reason: 'answered 418' }
    ])
  })

  it('names a request the session turned away as one with no network, and a load that failed with the browser\'s words', () => {
    const heard = new InspectionCollector(CID)
    heard.blockedRequest('wss://relay.example/socket?token=1')
    heard.loadFailed(`${OWN}/slow.js`, 'ERR_TIMED_OUT', false)
    expect(heard.collected().loads).toEqual([{ path: 'relay.example/socket', reason: NO_NETWORK }, { path: '/slow.js', reason: 'ERR_TIMED_OUT' }])
    expect(heard.collected().documentFailed).toBe(false)
    heard.loadFailed(`${OWN}/`, 'ERR_FAILED', true)
    expect(heard.collected().documentFailed).toBe(true)
  })
})

describe('how the page\'s load ended', () => {
  const heard = (act: (collector: InspectionCollector) => void): ReturnType<InspectionCollector['collected']> => {
    const collector = new InspectionCollector(CID)
    act(collector)
    return collector.collected()
  }

  it('is loaded for a document that was served and finished', () => {
    expect(statusOf(heard((c) => { c.documentStatus(200) }), false)).toBe('loaded')
    expect(statusOf(heard(() => {}), false)).toBe('loaded')
  })

  it('is failed for a document that was not served, or that did not load', () => {
    expect(statusOf(heard((c) => { c.documentStatus(404) }), false)).toBe('failed')
    expect(statusOf(heard((c) => { c.loadFailed(`${OWN}/`, 'ERR_FAILED', true) }), false)).toBe('failed')
    expect(statusOf(heard((c) => { c.loadFailed(`${OWN}/img.png`, 'ERR_FAILED', false) }), false)).toBe('loaded')
  })

  it('is timeout when the clock ran out, and crashed when the renderer ended, which wins over the clock and over a failure', () => {
    expect(statusOf(heard((c) => { c.documentStatus(404) }), true)).toBe('timeout')
    expect(statusOf(heard((c) => { c.crashed() }), true)).toBe('crashed')
    expect(statusOf(heard((c) => { c.crashed(); c.documentStatus(404) }), false)).toBe('crashed')
  })
})

describe('the answer', () => {
  it('holds what was heard and read, the picture with its size and whether it was cut, and the text tidied and bounded', () => {
    const collector = new InspectionCollector(CID)
    collector.documentStatus(200)
    collector.console('error', 'Uncaught Error: boom', `${OWN}/app.js`, 2)
    const answer = shapeInspection(collector.collected(), { title: '  The   greenhouse \n', text: 'Heading  \n\n\n\nBody\n', timedOut: false }, { ...PICTURE, cut: true })
    expect(answer).toEqual({
      status: 'loaded', title: 'The greenhouse', text: 'Heading\n\nBody', textCut: false, omitted: 0,
      errors: [{ message: 'Uncaught Error: boom', source: '/app.js', line: 2 }], console: [], loads: [],
      screenshot: PICTURE.bytes, mediaType: 'image/png', width: 10, height: 6, cut: true
    })
  })

  it('has no picture fields when none could be made, and says the text was cut past its bound', () => {
    const collector = new InspectionCollector(CID)
    const answer = shapeInspection(collector.collected(), { title: '', text: 'x'.repeat(INSPECT_LIMITS.textChars + 1), timedOut: true }, undefined)
    expect(answer.status).toBe('timeout')
    expect(answer.text).toHaveLength(INSPECT_LIMITS.textChars)
    expect(answer.textCut).toBe(true)
    for (const name of ['screenshot', 'mediaType', 'width', 'height', 'cut']) expect(Object.hasOwn(answer, name), name).toBe(false)
  })

  it('says the text was cut when the view read only the start of a page with more, whatever is left of it after tidying', () => {
    const collector = new InspectionCollector(CID)
    expect(shapeInspection(collector.collected(), { title: '', text: 'Heading', more: true, timedOut: false }, undefined)).toMatchObject({ text: 'Heading', textCut: true })
    expect(shapeInspection(collector.collected(), { title: '', text: 'Heading', more: false, timedOut: false }, undefined)).toMatchObject({ textCut: false })
  })

  it('is a timeout, with nothing read, for a page that was never read, and a crash when its renderer ended', () => {
    const collector = new InspectionCollector(CID)
    expect(shapeInspection(collector.collected(), undefined, undefined)).toMatchObject({ status: 'timeout', title: '', text: '', textCut: false })
    collector.crashed()
    expect(shapeInspection(collector.collected(), undefined, undefined).status).toBe('crashed')
  })
})
