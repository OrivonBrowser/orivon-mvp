import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { HEARING_FAILED, SITE_DELETE_AREA, lendSiteDeleted, tellSiteDeleted } from '../site-deleted-hook.js'

// The door a package's main side hears a Delete through: it is told which principals the Delete ended, once, and nothing it does reaches the Delete.
const ENDED = ['https://site.example', 'integration:https://site.example#score']

const drops: Array<() => void> = []
const lend = (principal: string, hear: Parameters<typeof lendSiteDeleted>[1]): void => { drops.push(lendSiteDeleted(principal, hear)) }
let noted: NewProblem[] = []

beforeEach(() => {
  noted = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  for (const drop of drops.splice(0)) drop()
  setProblemNoter(() => undefined)
  vi.restoreAllMocks()
})

describe('the door a package hears a Delete through', () => {
  it('tells a package that lent a hearing the ended principals, once', () => {
    const heard = vi.fn()
    lend('integration:https://a.example#node', heard)
    tellSiteDeleted(ENDED)
    expect(heard).toHaveBeenCalledExactlyOnceWith(ENDED)
  })

  it('tells nothing to a package that lent none, and nothing at all when the Delete ended no principal', () => {
    const lent = vi.fn()
    const never = vi.fn()
    lend('integration:https://a.example#node', lent)
    tellSiteDeleted([])
    expect(lent).not.toHaveBeenCalled()
    tellSiteDeleted(ENDED)
    expect(lent).toHaveBeenCalledTimes(1)
    expect(never).not.toHaveBeenCalled()
  })

  it('hands each hearing a list of its own, so one cannot change what the next hears', () => {
    const second = vi.fn()
    lend('integration:https://a.example#node', (ended) => { (ended as string[]).length = 0 })
    lend('integration:https://b.example#node', second)
    tellSiteDeleted(ENDED)
    expect(second).toHaveBeenCalledExactlyOnceWith(ENDED)
  })

  it('keeps only the last hearing a package lent, and lets it be taken back', () => {
    const first = vi.fn()
    const second = vi.fn()
    const principal = 'integration:https://a.example#node'
    lend(principal, first)
    const takeBack = lendSiteDeleted(principal, second)
    tellSiteDeleted(ENDED)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
    takeBack()
    tellSiteDeleted(ENDED)
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('changes nothing of the Delete when a hearing throws: the others still hear, the call returns, and the note names no principal', () => {
    const later = vi.fn()
    lend('integration:https://a.example#node', () => { throw new Error(`failed for ${ENDED[0] ?? ''}`) })
    lend('integration:https://b.example#node', later)
    expect(() => { tellSiteDeleted(ENDED) }).not.toThrow()
    expect(later).toHaveBeenCalledExactlyOnceWith(ENDED)
    expect(noted).toHaveLength(1)
    expect(noted[0]?.area).toBe(SITE_DELETE_AREA)
    expect(noted[0]?.code).toBe(HEARING_FAILED)
    expect(JSON.stringify(noted)).not.toContain('site.example')
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain('site.example')
  })

  it('does not wait for a hearing: one that never answers delays nothing, and one that rejects is noted', async () => {
    const later = vi.fn()
    lend('integration:https://a.example#node', async () => await new Promise<void>(() => {}))
    lend('integration:https://b.example#node', async () => { throw new Error('later') })
    lend('integration:https://c.example#node', later)
    tellSiteDeleted(ENDED)
    expect(later).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => { expect(noted).toHaveLength(1) })
    expect(noted[0]?.code).toBe(HEARING_FAILED)
  })
})
