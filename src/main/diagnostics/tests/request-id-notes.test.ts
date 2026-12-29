import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../problem-hook.js'
import { noteReusedRequestId } from '../request-id-notes.js'
import type { NewProblem } from '../problem-notes.js'

// A page that sends a request under an id it still has open is refused, and the refusal is counted for the report by the method it used. The count never holds the id,
// the page or the code asked for.
let noted: NewProblem[]
beforeEach(() => {
  noted = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
})
afterEach(() => { setProblemNoter(() => undefined) })

describe('a request id reused while it was open', () => {
  it('is noted once for each refusal, in words of its own for each method', () => {
    noteReusedRequestId('use.stream')
    noteReusedRequestId('use.call')
    noteReusedRequestId('use.stream')

    expect(noted).toHaveLength(3)
    expect(noted[0]).toEqual({ area: 'broker', summary: 'A page sent use.stream under a request id it still had open; the request was refused.', code: 'request-id-reused' })
    expect(noted[1]?.summary).toBe('A page sent use.call under a request id it still had open; the request was refused.')
    expect(noted[2]).toEqual(noted[0])
  })

  it('holds nothing but fixed words: no id, no site, no code of a standard', () => {
    noteReusedRequestId('use.call')
    expect(Object.keys(noted[0] ?? {}).sort()).toEqual(['area', 'code', 'summary'])
  })
})
