import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

interface Details { readonly id: number, readonly url: string }
type Observer = { matches: (url: string) => boolean, run: (details: Details) => void }
const heard = vi.hoisted(() => ({} as Record<string, Observer>))
vi.mock('electron', () => ({ webContents: { fromId: () => undefined } }))
vi.mock('../../sessions/web-request-owner.js', () => {
  const observe = (event: string) => (_filter: unknown, matches: Observer['matches'], run: Observer['run']) => { heard[event] = { matches, run } }
  return { RUN_LAST: 0, webRequestOwnerFor: () => ({ onResponseStarted: observe('started'), onCompleted: observe('completed'), onErrorOccurred: observe('failed') }) }
})

const { answeringRequests, watchOpenRequests } = await import('../open-requests-sessions.js')

const tell = (event: 'started' | 'completed' | 'failed', details: Details): void => { if (heard[event]?.matches(details.url) === true) heard[event].run(details) }
const FILE = 'https://films.eth/film.mp4'

describe('the requests of a session that hold the verifier host', () => {
  beforeEach(() => { routeDomains('eth'); watchOpenRequests({} as Session, () => ({ route: undefined })) })
  afterEach(() => { routeNothing() })

  it.each(['completed', 'failed'] as const)('holds it from the first bytes of an answer until the request %s', (end) => {
    NAME_ROUTER.record('films.eth', 'content', undefined)
    tell('started', { id: 1, url: FILE })
    expect(answeringRequests()).toBe(true)
    tell(end, { id: 1, url: FILE })
    expect(answeringRequests()).toBe(false)
  })

  it('stops holding it when the request ends after its name left the integration path', () => {
    NAME_ROUTER.record('films.eth', 'content', undefined)
    tell('started', { id: 2, url: FILE })
    routeNothing()
    tell('completed', { id: 2, url: FILE })
    expect(answeringRequests()).toBe(false)
  })

  it('never holds it for a site the verifier does not answer', () => {
    tell('started', { id: 3, url: 'https://example.com/film.mp4' })
    NAME_ROUTER.record('films.eth', 'address', undefined)
    tell('started', { id: 4, url: FILE })
    expect(answeringRequests()).toBe(false)
  })
})
