import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../../../../main/shell/question/question-spec.js'
import { NOT_NOW, noticeSheet, PUBLISH, swarmYesSheet, TITLE } from '../yes-sheet.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const BATCH = { batchId: 'ab'.repeat(32), bytes: 1_200_000, roomBytes: 40_000_000, secondsLeft: 41 * 86_400 }

describe('the sheet that asks for the person\'s yes to a Swarm upload', () => {
  const spec = swarmYesSheet({ cid: CID, origin: 'garden.example', files: 12, ...BATCH })

  it('names the site in the header and the folder only in its short form', () => {
    expect(spec.title).toBe(TITLE)
    expect(spec.origin).toBe('garden.example')
    expect(spec.facts).toContain(`Folder: ${CID.slice(0, 8)}...${CID.slice(-6)}, 12 files`)
    expect(JSON.stringify(spec)).not.toContain(CID)
    expect(JSON.stringify(spec)).not.toContain(BATCH.batchId)
  })

  it('says it goes to Swarm, under which batch, what it uses of it and how many days the batch has left', () => {
    const text = [spec.message, ...(spec.facts ?? [])].join('\n')
    expect(text).toContain('Swarm')
    expect(text).toContain('Upload: 1.2 MB to Swarm under batch abababab...abab, which has 40.0 MB of room and 41 days left')
  })

  it('says it stays fetchable at least until the batch expires and cannot be taken back', () => {
    const facts = (spec.facts ?? []).join('\n')
    expect(facts).toMatch(/at least until the batch expires/)
    expect(facts).toMatch(/cannot be taken back/)
  })

  it('offers Not now first and in focus, and Publish guarded, with Not now as the way out', () => {
    expect(spec.buttons).toEqual(['Not now', 'Publish'])
    expect(spec.focus).toBe(NOT_NOW)
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.guarded).toEqual([PUBLISH])
    expect(spec.warning).toBe(true)
    expect(spec.kind).toBe('consent')
  })

  it('carries the link that opens the preview of the folder', () => {
    expect(spec.link).toMatch(/preview/i)
  })

  it('fits what the question panel draws, with nothing cut', () => {
    const normal = normaliseSpec(spec)
    expect(normal.facts).toEqual(spec.facts)
    expect(normal.message).toBe(spec.message)
  })

  it('draws no header when the asker has no origin', () => {
    expect(swarmYesSheet({ cid: CID, origin: undefined, files: 1, ...BATCH })).not.toHaveProperty('origin')
  })

  it('says a single file in the singular', () => {
    expect(swarmYesSheet({ cid: CID, origin: undefined, files: 1, ...BATCH }).facts).toContain(`Folder: ${CID.slice(0, 8)}...${CID.slice(-6)}, 1 file`)
  })
})

describe('the sheet for an upload through a node of the person\'s own', () => {
  const spec = swarmYesSheet({ cid: CID, origin: 'garden.example', files: 12, ...BATCH, ownNode: 'http://192.168.1.20:1633' })

  it('names the node and its address in the sentence in the warning colour, and says whose storage pays', () => {
    expect(spec.message).toContain('through your own Swarm node at http://192.168.1.20:1633')
    expect(spec.message).toContain('storage on your node')
  })

  it('keeps every line the browser\'s own node\'s sheet has, among the four the panel draws, so that "cannot be taken back" is on screen', () => {
    const own = normaliseSpec(spec)
    const builtin = normaliseSpec(swarmYesSheet({ cid: CID, origin: 'garden.example', files: 12, ...BATCH }))
    expect(own.facts).toEqual(builtin.facts)
    expect((own.facts ?? []).some((fact) => /cannot be taken back/.test(fact))).toBe(true)
    expect(normaliseSpec(spec).message).toBe(spec.message)
  })
})

describe('the notice that says why nothing was uploaded', () => {
  it('shows the words it is given, in a notice with one way out', () => {
    const words = "This browser's Swarm node holds no storage to publish onto. Open the Swarm package in Integrations to choose a Swarm node of your own, then publish again."
    const notice = noticeSheet(words, 'garden.example')
    expect(notice.kind).toBe('notice')
    expect(notice.message).toBe(words)
    expect(notice.origin).toBe('garden.example')
    expect(notice.buttons).toHaveLength(1)
    expect(notice.cancelId).toBe(0)
    expect(normaliseSpec(notice).message).toBe(words)
  })
})
