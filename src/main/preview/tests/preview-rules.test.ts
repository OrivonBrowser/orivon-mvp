import { describe, expect, it } from 'vitest'
import type { InspectWatcher } from '../preview-inspect-rules.js'
import {
  MAX_INSPECTIONS, MAX_INSPECTIONS_PER_CALLER, MAX_PREVIEWS, MAX_PREVIEWS_PER_CALLER, PreviewBook, navigationStaysInside, previewHost, previewOrigin, previewPartition, previewTitle, requestStaysInside, shortCid, slotOfPartition,
  type PreviewOwner
} from '../preview-rules.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

function ownerOf (caller: string, cid = CID): PreviewOwner {
  return { caller, cid, origin: caller, sender: 7 }
}

function bookOf (): { book: PreviewBook, lines: string[], at: { now: number } } {
  const lines: string[] = []
  const at = { now: 1_000 }
  return { book: new PreviewBook({ log: (line) => { lines.push(line) }, now: () => at.now }), lines, at }
}

describe('the names a preview has', () => {
  it('runs in a session in memory of its own: no persist prefix, one name per slot', () => {
    expect(previewPartition(0)).toBe('orivon-preview-0')
    expect(previewPartition(3)).toBe('orivon-preview-3')
    expect(previewPartition(1).startsWith('persist:')).toBe(false)
    expect(new Set(Array.from({ length: MAX_PREVIEWS }, (_, slot) => previewPartition(slot))).size).toBe(MAX_PREVIEWS)
  })

  it('reads the slot back from a name and from no other', () => {
    expect(slotOfPartition('orivon-preview-2')).toBe(2)
    for (const name of ['orivon-preview-4', 'orivon-preview-', 'orivon-preview-01', 'orivon-preview--1', 'orivon-preview-1x', 'persist:orivon-preview-1', 'orivon-preview-1.5', 'web-context-1', '']) {
      expect(slotOfPartition(name)).toBeUndefined()
    }
  })

  it('serves a preview from the host the folder has once published, and names it by the first and last of its content id', () => {
    expect(previewHost(CID)).toBe(`${CID}.ipfs.orivon`)
    expect(previewOrigin(CID)).toBe(`https://${CID}.ipfs.orivon`)
    expect(shortCid(CID)).toBe('bafybeig...5fbzdi')
    expect(previewTitle(CID)).toBe('Preview bafybeig...5fbzdi')
    expect(previewTitle(CID)).not.toContain(CID)
  })
})

describe('which requests stay inside a preview', () => {
  it('lets through its own files and the addresses the page makes for itself', () => {
    expect(requestStaysInside(`https://${CID}.ipfs.orivon/`, CID)).toBe(true)
    expect(requestStaysInside(`https://${CID}.ipfs.orivon/img/a.png?x=1#y`, CID)).toBe(true)
    expect(requestStaysInside('data:image/png;base64,AAAA', CID)).toBe(true)
    expect(requestStaysInside(`blob:https://${CID}.ipfs.orivon/0b1c`, CID)).toBe(true)
  })

  it('turns away every other scheme, host and credential, whatever the kind of request', () => {
    const outside = [
      'http://127.0.0.1:8080/hit', 'https://example.com/', `http://${CID}.ipfs.orivon/`, `https://${OTHER}.ipfs.orivon/`, `https://${CID}.ipfs.orivon.evil.example/`,
      `https://user:pw@${CID}.ipfs.orivon/`, `https://${CID}.ipfs.orivon:8443/`, 'ws://127.0.0.1:9000/', 'wss://example.com/', 'ftp://example.com/', 'file:///etc/passwd',
      'blob:https://example.com/0b1c', 'blob:null/0b1c', 'orivon://settings', 'view-source:https://example.com/', 'about:blank', 'javascript:alert(1)', 'not a url', ''
    ]
    for (const url of outside) expect(requestStaysInside(url, CID), url).toBe(false)
  })

  it('keeps a navigation on its own files, and lets a frame hold an empty or inline document but never the main frame', () => {
    expect(navigationStaysInside(`https://${CID}.ipfs.orivon/page.html`, CID, true)).toBe(true)
    expect(navigationStaysInside('about:blank', CID, false)).toBe(true)
    expect(navigationStaysInside('about:srcdoc', CID, false)).toBe(true)
    expect(navigationStaysInside('about:blank', CID, true)).toBe(false)
    expect(navigationStaysInside('data:text/html,<p>x</p>', CID, true)).toBe(false)
    expect(navigationStaysInside('data:text/html,<p>x</p>', CID, false)).toBe(false)
    expect(navigationStaysInside('https://example.com/', CID, true)).toBe(false)
    expect(navigationStaysInside('https://example.com/', CID, false)).toBe(false)
  })
})

describe('the book of previews', () => {
  it('hands out the lowest free slot and says how many are open, with no content id in what it logs', () => {
    const { book, lines } = bookOf()
    const first = book.open(ownerOf('site:a'))
    const second = book.open(ownerOf('site:b'))
    expect(first.ok && first.preview.slot).toBe(0)
    expect(second.ok && second.preview.slot).toBe(1)
    expect(lines).toEqual(['[ipfs-preview] opened: 1 open of 4', '[ipfs-preview] opened: 2 open of 4'])
    expect(lines.join('\n')).not.toContain(CID)
    expect(book.counts).toEqual({ opened: 2, closed: 0, refused: 0, open: 2 })
  })

  it('stops a site at its own share of the previews, and the computer at all of them', () => {
    const { book, lines } = bookOf()
    for (let n = 0; n < MAX_PREVIEWS_PER_CALLER; n++) expect(book.open(ownerOf('site:a', `${CID}${String(n)}`)).ok).toBe(true)
    expect(book.open(ownerOf('site:a', OTHER))).toEqual({ ok: false, limit: 'caller' })
    for (const name of ['site:b', 'site:c']) expect(book.open(ownerOf(name)).ok).toBe(true)
    expect(MAX_PREVIEWS).toBe(4)
    expect(book.open(ownerOf('site:d'))).toEqual({ ok: false, limit: 'all' })
    expect(lines.filter((line) => line.startsWith('[ipfs-preview] refused: '))).toEqual([
      '[ipfs-preview] refused: a site holds at most 2 previews open',
      '[ipfs-preview] refused: every preview this computer allows is open'
    ])
    expect(book.counts.refused).toBe(2)
  })

  it('finds the preview a site already has open, for that site and that folder only', () => {
    const { book } = bookOf()
    book.open(ownerOf('site:a'))
    expect(book.existing('site:a', CID)?.slot).toBe(0)
    expect(book.existing('site:b', CID)).toBeUndefined()
    expect(book.existing('site:a', OTHER)).toBeUndefined()
  })

  it('counts the files it served and the requests it turned away, and reports both as sizes at close', () => {
    const { book, lines, at } = bookOf()
    book.open(ownerOf('site:a'))
    book.noteServed(0)
    book.noteServed(0)
    book.noteBlocked(0)
    book.noteServed(3)
    at.now += 12_400
    book.release(0, true)
    expect(lines.at(-1)).toBe('[ipfs-preview] closed: after 12 s, 2 files served, 1 requests refused')
    expect(book.counts).toEqual({ opened: 1, closed: 1, refused: 0, open: 0 })
    expect(book.occupant(0)).toBeUndefined()
  })

  it('gives a slot back once its session was emptied', () => {
    const { book } = bookOf()
    book.open(ownerOf('site:a'))
    book.release(0, true)
    const again = book.open(ownerOf('site:b'))
    expect(again.ok && again.preview.slot).toBe(0)
  })

  it('never uses again a slot whose session could not be emptied, and says so in the report', () => {
    const { book, lines } = bookOf()
    book.open(ownerOf('site:a'))
    book.release(0, false)
    expect(lines.at(-1)).toBe('[ipfs-preview] closed: after 0 s, 0 files served, 0 requests refused, its session could not be emptied and is not used again')
    for (const name of ['site:b', 'site:c', 'site:d']) book.open(ownerOf(name))
    expect(book.counts.open).toBe(3)
    expect(book.open(ownerOf('site:e'))).toEqual({ ok: false, limit: 'all' })
  })

  it('takes back an opening that showed nothing without counting it as opened or closed', () => {
    const { book } = bookOf()
    book.open(ownerOf('site:a'))
    book.withdraw(0)
    expect(book.counts).toEqual({ opened: 0, closed: 0, refused: 0, open: 0 })
    book.withdraw(0)
    expect(book.counts.opened).toBe(0)
    const again = book.open(ownerOf('site:b'))
    expect(again.ok && again.preview.slot).toBe(0)
  })

  it('ignores a release or a count for a slot nobody holds', () => {
    const { book, lines } = bookOf()
    book.release(2, true)
    book.noteBlocked(2)
    expect(lines).toEqual([])
    expect(book.counts.closed).toBe(0)
  })
})

describe('the book of inspections', () => {
  const watcher: InspectWatcher = { blockedRequest: () => {}, answered: () => {}, console: () => {}, loadFailed: () => {}, documentStatus: () => {}, crashed: () => {} }

  it('runs in sessions of its own after the previews\', never in a tab\'s slot, and in a name no preview has', () => {
    expect(previewPartition(MAX_PREVIEWS)).toBe('orivon-inspect-0')
    expect(previewPartition(MAX_PREVIEWS + 1)).toBe('orivon-inspect-1')
    expect(previewPartition(MAX_PREVIEWS).startsWith('persist:')).toBe(false)
    expect(slotOfPartition('orivon-inspect-1')).toBe(MAX_PREVIEWS + 1)
    for (const name of ['orivon-inspect-2', 'orivon-inspect--1', 'orivon-inspect-01', 'orivon-inspect-', 'persist:orivon-inspect-0']) expect(slotOfPartition(name), name).toBeUndefined()
    const { book } = bookOf()
    for (const name of ['site:a', 'site:b', 'site:c', 'site:d']) expect(book.open(ownerOf(name)).ok).toBe(true)
    const inspection = book.inspect(ownerOf('site:a'), watcher)
    expect(inspection.ok && inspection.preview.slot).toBe(MAX_PREVIEWS)
  })

  it('stops a site at its own share of the inspections, and the computer at all of them, in the report\'s words', () => {
    const { book, lines } = bookOf()
    expect(MAX_INSPECTIONS).toBe(2)
    expect(MAX_INSPECTIONS_PER_CALLER).toBe(1)
    expect(book.inspect(ownerOf('site:a'), watcher).ok).toBe(true)
    expect(book.inspect(ownerOf('site:a', OTHER), watcher)).toEqual({ ok: false, limit: 'caller' })
    expect(book.inspect(ownerOf('site:b'), watcher).ok).toBe(true)
    expect(book.inspect(ownerOf('site:c'), watcher)).toEqual({ ok: false, limit: 'all' })
    expect(lines).toEqual(['[ipfs-preview] refused: a site runs at most 1 inspection at a time', '[ipfs-preview] refused: every inspection this computer allows is running'])
  })

  it('is not a tab: it is not brought forward by a preview of the same folder, takes no preview\'s place and is not counted among them', () => {
    const { book } = bookOf()
    book.inspect(ownerOf('site:a'), watcher)
    expect(book.existing('site:a', CID)).toBeUndefined()
    expect(book.counts).toEqual({ opened: 0, closed: 0, refused: 0, open: 0 })
    for (let n = 0; n < MAX_PREVIEWS_PER_CALLER; n++) expect(book.open(ownerOf('site:a', `${CID}${String(n)}`)).ok).toBe(true)
  })

  it('hands the session\'s answers to the watcher of whoever holds the slot', () => {
    const { book } = bookOf()
    const opening = book.inspect(ownerOf('site:a'), watcher)
    expect(opening.ok && book.occupant(opening.preview.slot)?.watcher).toBe(watcher)
    const tab = book.open(ownerOf('site:b'))
    expect(tab.ok && tab.preview.watcher).toBeUndefined()
  })

  it('frees the slot once the session was emptied and reports how it went with sizes and a word, never a content id', () => {
    const { book, lines, at } = bookOf()
    const opening = book.inspect(ownerOf('site:a'), watcher)
    const slot = opening.ok ? opening.preview.slot : -1
    book.noteServed(slot)
    book.noteServed(slot)
    book.noteBlocked(slot)
    at.now += 1_234
    book.finish(slot, true, 'loaded, 900 bytes of picture')
    expect(lines.at(-1)).toBe('[ipfs-preview] inspected: loaded, 900 bytes of picture after 1234 ms, 2 files served, 1 requests refused')
    expect(lines.join('\n')).not.toContain(CID)
    expect(book.occupant(slot)).toBeUndefined()
    const again = book.inspect(ownerOf('site:b'), watcher)
    expect(again.ok && again.preview.slot).toBe(slot)
  })

  it('never uses again a slot whose session could not be emptied', () => {
    const { book, lines } = bookOf()
    const first = book.inspect(ownerOf('site:a'), watcher)
    book.finish(first.ok ? first.preview.slot : -1, false, 'timeout, 0 bytes of picture')
    expect(lines.at(-1)).toBe('[ipfs-preview] inspected: timeout, 0 bytes of picture after 0 ms, 0 files served, 0 requests refused, its session could not be emptied and is not used again')
    expect(book.inspect(ownerOf('site:b'), watcher).ok).toBe(true)
    expect(book.inspect(ownerOf('site:c'), watcher)).toEqual({ ok: false, limit: 'all' })
  })

  it('ignores the end of an inspection nobody runs', () => {
    const { book, lines } = bookOf()
    book.finish(MAX_PREVIEWS, true, 'loaded')
    expect(lines).toEqual([])
  })
})
