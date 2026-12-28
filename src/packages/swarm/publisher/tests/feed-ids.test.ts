import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { callerHash } from '../feed-limits.js'
import { feedIdOf } from '../feed-keys.js'

/** The names a profile written by an earlier version holds, made by Node's hash: the page's hash must make the same ones, or a feed's key is not found. */
const nodeSha = (text: string): string => createHash('sha256').update(text).digest('hex')

describe('the ids the vault keeps secrets under', () => {
  it.each(['code:https://garden.example', 'code:https://bücher.example', '', 'a\nb'])('name the caller %j by the same hash as Node makes of it', (caller) => {
    expect(callerHash(caller)).toBe(nodeSha(`caller\n${caller}`).slice(0, 24))
  })

  it.each(['blog', 'ünï', '', 'x'.repeat(200)])('name the feed labelled %j by the same hash as Node makes of it', (label) => {
    expect(feedIdOf('code:https://garden.example', label)).toBe(`fk-${nodeSha('caller\ncode:https://garden.example').slice(0, 24)}-${nodeSha(`label\n${label}`).slice(0, 24)}`)
  })
})
