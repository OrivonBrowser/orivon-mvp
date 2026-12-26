import { describe, expect, it } from 'vitest'
import { MAX_RESOLVED_MENTIONS, ReadOrder } from '../read-order.js'
import { utf8 } from '../../tests/test-helpers.js'

// The tokens of a page are resolved on the main process, so how many are resolved for one bundle has a ceiling.

function order (): ReadOrder {
  const made = new ReadOrder('https://app.example.com', ['index.html', 'first.js', 'late.js'])
  made.take()
  return made
}

const mentions = (count: number): string => Array.from({ length: count }, (_, index) => `d${String(index)}/late.js`).join(' ')

describe('ReadOrder mentions', () => {
  it('moves a file named among them forward', () => {
    const made = order()
    made.noteMentions(0, utf8(`${mentions(10)} late.js`))
    expect(made.take()).toBe(2)
  })

  it('stops resolving after the ceiling, over every file of the bundle', () => {
    const made = order()
    made.noteMentions(0, utf8(mentions(MAX_RESOLVED_MENTIONS)))
    made.noteMentions(0, utf8('late.js'))
    expect(made.take()).toBe(1)
  })
})
