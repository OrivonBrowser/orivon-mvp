import { describe, expect, it } from 'vitest'
import { normaliseSpec } from '../../../../../main/shell/question/question-spec.js'
import { noticeSheet } from '../yes-sheet.js'

describe('the notice that says why a feed could not be written', () => {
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
