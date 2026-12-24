import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { AppRequestWatcher } from '../../../loader/electron/app-request-watch.js'
import { PageActivities } from '../page-activity.js'
import type { AppServing } from '../page-activity.js'
import { watchPage } from '../page-watch.js'
import type { PageWatchDeps } from '../page-watch.js'

const ORIGIN = 'https://bafy.ipfs.orivon'
const TAB = 42

/** A tab whose session's three observers and app handler the test speaks for. */
function rig (app?: AppServing) {
  const activities = new PageActivities(() => 1_000)
  const observers: Record<string, ((details: unknown) => void) | undefined> = {}
  const register = (event: string) => (_filter: unknown, _matches: unknown, run: (details: never) => void) => {
    observers[event] = run as (details: unknown) => void
    return { remove: () => { observers[event] = undefined } }
  }
  let watcher: AppRequestWatcher | undefined
  let asking: string | undefined
  let changed: (() => void) | undefined
  const servingOf = vi.fn(() => app)
  const contents = { id: TAB, isDestroyed: () => false } as unknown as WebContents
  const page = watchPage(contents, {
    activities,
    requestsOf: () => ({ onSendHeaders: register('sent'), onCompleted: register('completed'), onErrorOccurred: register('failed') }) as unknown as ReturnType<PageWatchDeps['requestsOf']>,
    servingOf,
    watchApp: (_origin, heard) => { watcher = heard; return () => { watcher = undefined } },
    askingOf: () => asking,
    onAskingChange: (listener) => { changed = listener; return () => { changed = undefined } }
  })
  const event = (name: string, details: Record<string, unknown>): void => { observers[name]?.({ webContentsId: TAB, resourceType: 'script', ...details }) }
  return { activities, page, event, servingOf, app: () => watcher, listening: () => [...Object.values(observers), watcher, changed].filter((one) => one !== undefined).length, ask: (words: string | undefined) => { asking = words; changed?.() } }
}

describe('following a tab\'s page while it loads', () => {
  it('hears the requests of its own tab alone, from the document to the last file, with the length an answer says', () => {
    const { activities, page, event } = rig()
    page.begin(`${ORIGIN}/`)
    event('sent', { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
    page.arrived()
    event('sent', { id: 2, url: `${ORIGIN}/a.js` })
    event('sent', { id: 3, url: `${ORIGIN}/b.js`, webContentsId: 7 })
    event('sent', { id: 4, url: `${ORIGIN}/c.js` })
    event('completed', { id: 2, url: `${ORIGIN}/a.js`, statusCode: 200, responseHeaders: { 'Content-Length': ['120'] } })
    event('completed', { id: 3, url: `${ORIGIN}/b.js`, statusCode: 200, webContentsId: 7 })
    event('failed', { id: 4, url: `${ORIGIN}/c.js`, error: 'net::ERR_TIMED_OUT' })
    expect(activities.now(TAB)?.files).toEqual({ asked: 2, in: 1, failed: 1, bytes: 120, lastFailed: { file: '/c.js', why: 'no answer in time' }, lastEndedAt: 1_000 })
  })

  it('listens to nothing before a navigation, to one set of listeners however many there are, and to nothing once stopped', () => {
    const { activities, page, listening } = rig('checked')
    expect(listening()).toBe(0)
    page.begin(`${ORIGIN}/`)
    page.begin(`${ORIGIN}/again`)
    expect(listening()).toBe(5)
    page.stop()
    expect(listening()).toBe(0)
    expect(activities.now(TAB)).toBeUndefined()
  })

  it('hears an app\'s files from the handler that answers them, which no network event tells of', () => {
    const { activities, page, app, servingOf } = rig('saved')
    page.begin(`${ORIGIN}/#/`)
    expect(servingOf).toHaveBeenCalledWith(ORIGIN)
    app()?.asked('app-1', new Request(`${ORIGIN}/`, { headers: { 'upgrade-insecure-requests': '1', accept: 'text/html,*/*' } }))
    expect(activities.now(TAB)?.document).toBe('asked')
    page.arrived()
    app()?.asked('app-2', new Request(`${ORIGIN}/a.js`))
    app()?.received('app-2', 700)
    app()?.asked('app-3', new Request(`${ORIGIN}/b.js`))
    expect(activities.now(TAB)).toMatchObject({ app: 'saved', document: 'in', files: { asked: 2, in: 0, bytes: 700, waitingFor: '/a.js' } })
    app()?.ended('app-2', { status: 200 })
    app()?.ended('app-3', 'failed')
    expect(activities.now(TAB)?.files).toMatchObject({ in: 1, failed: 1, bytes: 700 })
  })

  it('listens to no app handler for a page that is no app', () => {
    const { page, app } = rig()
    page.begin(`${ORIGIN}/`)
    expect(app()).toBeUndefined()
  })

  it('keeps what a call of the page waits on', () => {
    const { activities, page, ask } = rig()
    page.begin(`${ORIGIN}/`)
    ask('the wallet')
    expect(activities.now(TAB)?.asking).toBe('the wallet')
    ask(undefined)
    expect(activities.now(TAB)).not.toHaveProperty('asking')
  })
})
