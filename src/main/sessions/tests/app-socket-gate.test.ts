// The session's own refusal of a WebSocket outside an app's grant, judged by the page that asked.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import type { Broker } from '../../../broker/broker-contracts.js'

vi.mock('electron', () => ({ webContents: { fromId: () => undefined } }))
vi.mock('../../../loader/electron/serve.js', () => ({ forEachAppSession: (install: (target: Session) => void) => { install(app) }, holdsListenGrant: async () => false, isOriginServedFromCacheSync: (origin: string) => origin === 'https://app.example.com' }))

type Run = (details: { url: string, frame: { url: string, parent: null } | null }, current: object) => Promise<{ cancel?: boolean }>
let run: Run
let matches: (url: string) => boolean
const covered = new Set<Session>()
vi.mock('../web-request-owner.js', () => ({
  webRequestOwnerFor: (target: Session) => ({ onBeforeRequest: (_order: number, _filter: object, accepts: (url: string) => boolean, handler: Run) => { covered.add(target); matches = accepts; run = handler } })
}))

const app = {} as Session
const website = {} as Session
vi.mock('../website-sessions.js', () => ({ forEachWebsiteSession: (install: (target: Session) => void) => { install(website) } }))

const { appSocketGateSubsystem, installAppSocketGate } = await import('../app-socket-gate.js')

const broker = { app: { grants: async () => [{ capability: 'tcp.connect', patterns: ['chat.example.com:443'] }] } } as unknown as Broker
const ask = async (url: string, page: string | null): Promise<boolean> => (await run({ url, frame: page === null ? null : { url: page, parent: null } }, {})).cancel !== true

beforeEach(() => { installAppSocketGate({} as Session, () => broker) })

describe('installAppSocketGate', () => {
  it('covers the sessions apps have of their own and the ones they share with websites', async () => {
    covered.clear()
    await appSocketGateSubsystem.afterReady?.({ broker } as never)
    expect([...covered]).toEqual([website, app])
  })

  it('judges WebSockets and nothing else', () => {
    expect(matches('wss://a.example/')).toBe(true)
    expect(matches('https://a.example/')).toBe(false)
  })

  it('lets an app page reach what it was granted and its own host, and cancels the rest', async () => {
    const page = 'https://app.example.com/index.html'
    expect(await ask('wss://chat.example.com/', page)).toBe(true)
    expect(await ask('wss://app.example.com/', page)).toBe(true)
    expect(await ask('wss://elsewhere.example.com/', page)).toBe(false)
  })

  it('leaves a third party\'s page, an extension\'s and a request with no frame alone', async () => {
    expect(await ask('wss://elsewhere.example.com/', 'https://website.example/')).toBe(true)
    expect(await ask('wss://elsewhere.example.com/', 'chrome-extension://abc/popup.html')).toBe(true)
    expect(await ask('wss://elsewhere.example.com/', null)).toBe(true)
  })
})
