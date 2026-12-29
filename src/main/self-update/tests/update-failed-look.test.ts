import { describe, expect, it, vi } from 'vitest'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { failureCode } from '../update-check.js'
import type { FetchLatestRelease, ReleaseInfo } from '../update-check.js'
import { createUpdateNotice } from '../update-notice.js'

const NOW = Date.parse('2026-10-28T12:00:00.000Z')
const RELEASE: ReleaseInfo = { version: 'v0.0.12', url: '' }
const NOTE = '0123456789abcdef'

function setup (fetchLatest: FetchLatestRelease) {
  const noted: NewProblem[] = []
  const notice = createUpdateNotice<string>({
    currentVersion: '0.0.11',
    now: () => NOW,
    read: async () => ({}),
    write: async () => {},
    fetchLatest,
    place: () => ({ waiting: 'no window' }),
    ask: async () => ({ seen: true }),
    log: () => {},
    noteProblem: (problem) => { noted.push(problem); return NOTE }
  })
  return { notice, noted }
}

describe('a "Check now" that does not reach the release list', () => {
  it('is noted as an update problem with a short code, and the reason only as detail', async () => {
    const { notice, noted } = setup(async () => { throw new Error('net::ERR_NAME_NOT_RESOLVED') })
    const answer = await notice.checkNow()
    expect(answer).toMatchObject({ reached: false, failed: true })
    expect(noted).toEqual([{ area: 'update', summary: 'Could not reach the release list', code: 'ERR_NAME_NOT_RESOLVED', detail: 'net::ERR_NAME_NOT_RESOLVED' }])
    expect(notice.failedLook()).toBe(NOTE)
  })

  it('is forgotten once a later look reaches the list', async () => {
    let fail = true
    const { notice } = setup(async () => { if (fail) throw new Error('offline'); return RELEASE })
    await notice.checkNow()
    expect(notice.failedLook()).toBe(NOTE)
    fail = false
    const answer = await notice.checkNow()
    expect(answer).not.toHaveProperty('failed')
    expect(notice.failedLook()).toBeUndefined()
  })

  it('is not a failure when the list was reached and has nothing on it', async () => {
    const { notice, noted } = setup(async () => null)
    const answer = await notice.checkNow()
    expect(answer).toMatchObject({ reached: false })
    expect(answer).not.toHaveProperty('failed')
    expect(noted).toEqual([])
    expect(notice.failedLook()).toBeUndefined()
  })

  it('is not noted when the scheduled look is the one that fails, since the person was shown nothing', async () => {
    const { notice, noted } = setup(async () => { throw new Error('offline') })
    await notice.runScheduled()
    expect(noted).toEqual([])
    expect(notice.failedLook()).toBeUndefined()
  })

  it('still answers when diagnostics is not there to note it', async () => {
    const notice = createUpdateNotice<string>({
      currentVersion: '0.0.11', now: () => NOW, read: async () => ({}), write: async () => {}, fetchLatest: vi.fn(async () => { throw new Error('offline') }),
      place: () => ({ waiting: 'no window' }), ask: async () => ({ seen: true }), log: () => {}
    })
    expect(await notice.checkNow()).toMatchObject({ failed: true })
    expect(notice.failedLook()).toBeUndefined()
  })
})

describe('failureCode', () => {
  it('names the network\'s error, the status of an answer, a timeout, and else only that it failed', () => {
    expect(failureCode('net::ERR_INTERNET_DISCONNECTED')).toBe('ERR_INTERNET_DISCONNECTED')
    expect(failureCode('Error: net::ERR_NAME_NOT_RESOLVED')).toBe('ERR_NAME_NOT_RESOLVED')
    expect(failureCode('the release source answered 403')).toBe('http-403')
    expect(failureCode('The operation was aborted due to timeout')).toBe('timeout')
    expect(failureCode('something else entirely, at /home/me/file')).toBe('failed')
    expect(failureCode(undefined)).toBe('failed')
  })
})
