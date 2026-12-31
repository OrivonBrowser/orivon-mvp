import { describe, expect, it, vi } from 'vitest'
import { createAutoUpdate, GIVE_UP_AFTER, NAME_EVERY_MS, NAME_RETRY_MS } from '../auto-update.js'
import type { AutoUpdateDeps, GithubAnswer } from '../auto-update.js'
import { parseAutoSaved } from '../auto-update-state.js'
import type { AutoSaved } from '../auto-update-state.js'
import type { Ability, ReadyUpdate, ReleaseReader, SignedRelease, SourceAnswer, UpdateSource } from '../auto-update-types.js'
import type { PlaceResult } from '../update-notice.js'

const NOW = Date.parse('2026-10-28T12:00:00.000Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR

const releaseOf = (version: string, source: UpdateSource): SignedRelease => ({
  version, source, list: new Uint8Array([1]), signature: 'c2ln', files: [{ name: `orivon-${version}.AppImage`, size: 10, sha256: 'a'.repeat(64) }]
})
const rel = (version: string, source: UpdateSource = 'name', publishedAt?: number): SourceAnswer =>
  ({ kind: 'release', release: releaseOf(version, source), ...(publishedAt === undefined ? {} : { publishedAt }) })
const NONE: SourceAnswer = { kind: 'none' }
const DOWN: SourceAnswer = { kind: 'failed', why: 'net::ERR_NAME_NOT_RESOLVED' }

const settled = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await new Promise<void>((resolve) => { setImmediate(resolve) }) }

interface Over {
  name?: () => SourceAnswer
  github?: () => SourceAnswer
  ability?: Ability
  enabled?: boolean
  githubAllowed?: boolean
  saved?: AutoSaved
  place?: () => PlaceResult<string>
  answer?: GithubAnswer
  download?: (release: SignedRelease) => Promise<string>
  prepare?: () => Promise<void>
  claim?: () => (() => void) | null
  ready?: ReadyUpdate
  othersOpen?: () => boolean
  needed?: number
}

function setup (over: Over = {}) {
  const clock = { now: NOW }
  const flags = { enabled: over.enabled ?? true, github: over.githubAllowed ?? false }
  const answers = { name: over.name ?? (() => rel('0.0.12')), github: over.github ?? (() => NONE) }
  let ready: ReadyUpdate | null = over.ready ?? null
  let disk: AutoSaved = over.saved ?? {}
  const released = vi.fn()
  const read = vi.fn(async (source: UpdateSource) => (source === 'name' ? answers.name() : answers.github()))
  const download = vi.fn<ReleaseReader['download']>(async (release, file, dir, progress) => {
    progress({ received: 5, total: 10 })
    return over.download !== undefined ? await over.download(release) : `${dir}/${file.name}`
  })
  const prepare = vi.fn(async (release: SignedRelease) => {
    await over.prepare?.()
    ready = { version: release.version, kind: 'unpacked', attempts: 0 }
    return ready
  })
  const discard = vi.fn(async () => { ready = null })
  const restartNow = vi.fn()
  const ask = vi.fn(async (_place: string, _version: string): Promise<GithubAnswer> => over.answer ?? 'no')
  const problems: string[] = []
  const logs: string[] = []
  const deps: AutoUpdateDeps<string> = {
    currentVersion: '0.0.11',
    now: () => clock.now,
    reader: { read, download },
    shortOfSpace: async () => over.needed,
    installer: {
      ability: async () => over.ability ?? { ok: true, kind: 'unpacked', packageName: (v) => `orivon-${v}.AppImage` },
      downloadDir: '/updates',
      claim: over.claim ?? (() => released),
      prepare,
      ready: () => ready,
      discard,
      othersOpen: over.othersOpen ?? (() => false),
      restartNow
    },
    enabled: () => flags.enabled,
    githubAllowed: () => flags.github,
    allowGithub: () => { flags.github = true },
    read: async () => disk,
    write: async (saved) => { disk = saved },
    place: over.place ?? (() => ({ place: 'window-1' })),
    ask,
    log: (line) => { logs.push(line) },
    noteProblem: (problem) => { problems.push(problem.summary); return 'note' }
  }
  const auto = createAutoUpdate(deps)
  return { auto, read, download, prepare, discard, restartNow, ask, released, clock, flags, answers, logs, problems, disk: () => disk, ready: () => ready }
}

const sources = (s: ReturnType<typeof setup>): UpdateSource[] => s.read.mock.calls.map(([source]) => source)

describe('the automatic update', () => {
  it('downloads and makes ready a newer release from the name, asking nothing', async () => {
    const s = setup()
    const seen: string[] = []
    s.auto.onChange(() => { seen.push(s.auto.view().words) })
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(1)
    expect(s.download.mock.calls[0]?.[2]).toBe('/updates')
    expect(s.prepare).toHaveBeenCalledTimes(1)
    expect(s.released).toHaveBeenCalledTimes(1)
    expect(s.ask).not.toHaveBeenCalled()
    expect(seen).toContain('Downloading Orivon 0.0.12 (0%)')
    expect(s.auto.view()).toMatchObject({ state: 'ready', version: '0.0.12', words: 'Orivon 0.0.12 is ready. It is installed when you close the browser.' })
  })

  it('does nothing when switched off, or on a copy that cannot replace itself', async () => {
    const off = setup({ enabled: false })
    await off.auto.run()
    expect(off.read).not.toHaveBeenCalled()
    expect(await off.auto.holds('v0.0.12')).toBe(false)

    const source = setup({ ability: { ok: false, reason: 'source', words: 'This copy runs from the source.' } })
    await source.auto.run()
    expect(source.read).not.toHaveBeenCalled()
    expect(await source.auto.holds('v0.0.12')).toBe(false)
    expect(source.auto.view()).toMatchObject({ state: 'idle', unavailable: 'This copy runs from the source.' })
  })

  it('holds the person\'s question while it is at work on a version', async () => {
    const s = setup()
    expect(s.auto.holdsNow('v0.0.12')).toBe(true)
    expect(await s.auto.holds('v0.0.12')).toBe(true)
  })

  it('does nothing more once the newest version is ready, and replaces an older one with a newer', async () => {
    const s = setup()
    await s.auto.run()
    s.clock.now += NAME_EVERY_MS
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(1)

    s.answers.name = () => rel('0.0.13')
    s.clock.now += NAME_EVERY_MS
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(2)
    expect(s.discard).not.toHaveBeenCalled()
    expect(s.auto.view()).toMatchObject({ state: 'ready', version: '0.0.13' })
  })

  it('reads the name at most every six hours, hourly after a failure, and not at once after a restart', async () => {
    const s = setup({ name: () => NONE })
    await s.auto.run()
    s.clock.now += NAME_EVERY_MS - HOUR
    await s.auto.run()
    expect(sources(s).filter((x) => x === 'name')).toHaveLength(1)
    s.clock.now += HOUR
    await s.auto.run()
    expect(sources(s).filter((x) => x === 'name')).toHaveLength(2)

    s.answers.name = () => DOWN
    s.clock.now += NAME_EVERY_MS
    await s.auto.run()
    s.clock.now += NAME_RETRY_MS
    await s.auto.run()
    expect(sources(s).filter((x) => x === 'name')).toHaveLength(4)

    const restarted = setup({ saved: { nameAt: NOW - HOUR } })
    await restarted.auto.run()
    expect(restarted.read).not.toHaveBeenCalled()
  })

  it('reads the name at once after a restart while a download is unfinished', async () => {
    const s = setup({ saved: { nameAt: NOW - HOUR, pending: true } })
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(1)
  })

  it('tries a broken download again on the next pass without reading the name, and notes it once', async () => {
    let fail = true
    const s = setup({ download: async () => { if (fail) throw new Error('connection reset'); return '/updates/p' } })
    await s.auto.run()
    expect(s.auto.view()).toMatchObject({ state: 'failed', words: 'Orivon 0.0.12 could not be downloaded. Orivon tries again.' })
    s.clock.now += 1_000
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(2)
    expect(sources(s).filter((x) => x === 'name')).toHaveLength(1)
    expect(s.problems.filter((p) => p.includes('could not be downloaded'))).toHaveLength(1)
    fail = false
    await s.auto.run()
    expect(s.auto.view().state).toBe('ready')
  })

  it('counts three failed downloads in a row from the name as the name not answering', async () => {
    const s = setup({ github: () => rel('0.0.12', 'github'), download: async (release) => { if (release.source === 'name') throw new Error('reset'); return '/updates/p' } })
    for (let i = 0; i < 3; i += 1) { await s.auto.run(); s.clock.now += HOUR }
    expect(s.ask).not.toHaveBeenCalled()
    await s.auto.run()
    await settled()
    expect(s.ask).toHaveBeenCalledTimes(1)
  })

  it('asks about GitHub when the name fails and GitHub really has a newer signed release, and a yes goes on at once', async () => {
    const s = setup({ name: () => DOWN, github: () => rel('0.0.12', 'github'), answer: 'yes' })
    await s.auto.run()
    await settled()
    expect(s.ask).toHaveBeenCalledWith('window-1', '0.0.12')
    expect(s.flags.github).toBe(true)
    expect(s.prepare).toHaveBeenCalledTimes(1)
    expect(s.download.mock.calls[0]?.[0].source).toBe('github')
    expect(s.auto.view().state).toBe('ready')
  })

  it('asks nobody who is offline, or when GitHub has nothing newer', async () => {
    const offline = setup({ name: () => DOWN, github: () => DOWN })
    await offline.auto.run()
    await settled()
    expect(offline.ask).not.toHaveBeenCalled()

    const nothing = setup({ name: () => DOWN, github: () => rel('0.0.11', 'github') })
    await nothing.auto.run()
    await settled()
    expect(nothing.ask).not.toHaveBeenCalled()
  })

  it('asks once a version, keeps quiet after Not now and asks again for a newer one', async () => {
    const s = setup({ name: () => DOWN, github: () => rel('0.0.12', 'github') })
    await s.auto.run()
    await settled()
    s.clock.now += 2 * HOUR
    await s.auto.run()
    await settled()
    expect(s.ask).toHaveBeenCalledTimes(1)
    expect(s.download).not.toHaveBeenCalled()
    expect(s.auto.view()).toMatchObject({ state: 'failed', version: '0.0.12' })
    expect(s.disk().askedVersion).toBe('0.0.12')

    s.answers.github = () => rel('0.0.13', 'github')
    s.clock.now += DAY
    await s.auto.run()
    await settled()
    expect(s.ask).toHaveBeenCalledTimes(2)
  })

  it('waits for a window in use to ask, and does not count a question that was never drawn', async () => {
    let place: PlaceResult<string> = { waiting: 'the window is minimised' }
    const s = setup({ name: () => DOWN, github: () => rel('0.0.12', 'github'), place: () => place, answer: 'unseen' })
    await s.auto.run()
    await settled()
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.auto.view().state).toBe('asking')
    place = { place: 'window-2' }
    await s.auto.tryAsk()
    expect(s.ask).toHaveBeenCalledTimes(1)
    expect(s.disk().askedVersion).toBeUndefined()
  })

  it('takes GitHub silently once it was allowed', async () => {
    const s = setup({ name: () => DOWN, github: () => rel('0.0.12', 'github'), githubAllowed: true })
    await s.auto.run()
    expect(s.ask).not.toHaveBeenCalled()
    expect(s.auto.view().state).toBe('ready')
  })

  it('takes GitHub only when the name is behind a release published over a day ago', async () => {
    const fresh = setup({ name: () => rel('0.0.12'), github: () => rel('0.0.13', 'github', NOW - HOUR), githubAllowed: true })
    await fresh.auto.run()
    expect(fresh.download.mock.calls[0]?.[0].version).toBe('0.0.12')

    const behind = setup({ name: () => NONE, github: () => rel('0.0.13', 'github', NOW - 2 * DAY), githubAllowed: true })
    await behind.auto.run()
    expect(behind.download.mock.calls[0]?.[0].version).toBe('0.0.13')

    const ask = setup({ name: () => rel('0.0.12'), github: () => rel('0.0.13', 'github', NOW - 2 * DAY) })
    await ask.auto.run()
    await settled()
    expect(ask.ask).toHaveBeenCalledWith('window-1', '0.0.13')
    // The name's own release is still a signed one, so it is taken meanwhile.
    expect(ask.download.mock.calls[0]?.[0].version).toBe('0.0.12')
  })

  it('asks GitHub how the name compares once a day', async () => {
    const s = setup({ name: () => NONE, github: () => NONE })
    for (let i = 0; i < 23; i += 1) { await s.auto.run(); s.clock.now += HOUR }
    expect(sources(s).filter((x) => x === 'github')).toHaveLength(1)
    s.clock.now += 2 * HOUR
    await s.auto.run()
    expect(sources(s).filter((x) => x === 'github')).toHaveLength(2)

    const restarted = setup({ name: () => NONE, saved: { githubAt: NOW - HOUR, githubNewer: false } })
    await restarted.auto.run()
    expect(sources(restarted)).toEqual(['name'])
  })

  it('hands a release still unsigned three days after it was published to the person', async () => {
    const unsigned = (publishedAt: number): SourceAnswer => ({ kind: 'none', unsigned: { version: '0.0.12', publishedAt } })
    const s = setup({ name: () => NONE, github: () => unsigned(NOW - 2 * DAY) })
    await s.auto.run()
    expect(await s.auto.holds('v0.0.12')).toBe(true)
    expect(s.auto.handedReason('v0.0.12')).toBeUndefined()
    s.clock.now += DAY + HOUR
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    expect(s.auto.handedReason('v0.0.12')).toEqual({ kind: 'unsigned' })
    expect(s.auto.handedReason('v0.0.13')).toBeUndefined()
  })

  it('hands a version whose installs did not take to the person, and does not fetch it again', async () => {
    const s = setup({ ready: { version: '0.0.12', kind: 'unpacked', attempts: 2 } })
    await s.auto.run()
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    expect(s.download).not.toHaveBeenCalled()
    expect(s.disk().handedVersion).toBe('0.0.12')
    s.answers.name = () => rel('0.0.13')
    s.clock.now += NAME_EVERY_MS
    await s.auto.run()
    expect(s.download).toHaveBeenCalledTimes(1)
    expect(await s.auto.holds('v0.0.13')).toBe(true)
  })

  it('leaves the download to the browser that holds the claim', async () => {
    const s = setup({ claim: () => null })
    await s.auto.run()
    expect(s.download).not.toHaveBeenCalled()
    expect(s.auto.view().state).toBe('idle')
  })

  it('says why an update could not be made ready, and releases the claim', async () => {
    const s = setup({ prepare: async () => { throw new Error('no space left') } })
    await s.auto.run()
    expect(s.auto.view()).toMatchObject({ state: 'failed', words: 'Orivon 0.0.12 could not be made ready: no space left' })
    expect(s.released).toHaveBeenCalledTimes(1)
    expect(s.problems).toContain('Orivon 0.0.12 could not be made ready')
  })

  it('stops the download and forgets the update when switched off, even while it is being made ready', async () => {
    let finish: () => void = () => {}
    const s = setup({ prepare: async () => { await new Promise<void>((resolve) => { finish = resolve }) } })
    const run = s.auto.run()
    await settled()
    s.flags.enabled = false
    await s.auto.switchedOff()
    finish()
    await run
    expect(s.ready()).toBeNull()
    expect(s.auto.view().state).toBe('idle')
  })

  it('restarts only when an update is ready', async () => {
    const s = setup()
    s.auto.restartNow()
    expect(s.restartNow).not.toHaveBeenCalled()
    await s.auto.run()
    s.auto.restartNow()
    expect(s.restartNow).toHaveBeenCalledTimes(1)
  })

  it('never rejects', async () => {
    const s = setup({ claim: () => { throw new Error('boom') } })
    await expect(s.auto.run()).resolves.toBeUndefined()
  })
})

describe('the saved state', () => {
  it('keeps only fields of the right kind and reads a damaged file as nothing', () => {
    expect(parseAutoSaved('{')).toEqual({})
    expect(parseAutoSaved('[1]')).toEqual({})
    expect(parseAutoSaved('{"nameAt":1,"pending":"yes","askedVersion":"1.0.0","unsigned":{"version":2},"nameFails":{"version":"1.0.0","count":2}}'))
      .toEqual({ nameAt: 1, askedVersion: '1.0.0', nameFails: { version: '1.0.0', count: 2 } })
  })
})

describe('looking because the person asked', () => {
  it('reads again whatever was read last', async () => {
    const s = setup({ name: () => NONE, github: () => NONE })
    await s.auto.run()
    s.answers.name = () => rel('0.0.12')
    await s.auto.run()
    expect(s.download).not.toHaveBeenCalled()
    await s.auto.lookNow()
    expect(s.download).toHaveBeenCalledTimes(1)
  })
})

describe('ready while another window of this install is open', () => {
  it('says so, restarts nothing, and reads the fact each time', async () => {
    let others = true
    const s = setup({ othersOpen: () => others })
    await s.auto.run()
    expect(s.auto.view()).toMatchObject({ state: 'ready', waiting: true, words: 'Orivon 0.0.12 is ready. It is installed when every Orivon window is closed, those of other profiles and private windows too.' })
    s.auto.restartNow()
    expect(s.restartNow).not.toHaveBeenCalled()
    others = false
    expect(s.auto.view().waiting).toBeUndefined()
    s.auto.restartNow()
    expect(s.restartNow).toHaveBeenCalledTimes(1)
  })
})

describe('a version only GitHub can bring, after Not now', () => {
  const blocked = (over: Over = {}) => setup({ name: () => DOWN, github: () => rel('0.0.12', 'github'), ...over })

  it('is marked so, and a press asks the same question again, where a yes goes on', async () => {
    let answer: GithubAnswer = 'no'
    const s = blocked()
    s.ask.mockImplementation(async () => answer)
    await s.auto.run()
    await settled()
    expect(s.auto.view()).toMatchObject({ state: 'failed', version: '0.0.12', notFetched: true })
    s.clock.now += 2 * HOUR
    await s.auto.run()
    await settled()
    expect(s.ask).toHaveBeenCalledTimes(1)

    await s.auto.askGithubAgain()
    expect(s.ask).toHaveBeenCalledTimes(2)
    expect(s.auto.view().notFetched).toBe(true)

    answer = 'yes'
    await s.auto.askGithubAgain()
    expect(s.flags.github).toBe(true)
    expect(s.auto.view().state).toBe('ready')
  })

  it('keeps nothing of a press that could not be asked, and asks nothing when there is nothing to ask about', async () => {
    let place: PlaceResult<string> = { place: 'window-1' }
    const s = blocked({ place: () => place })
    await s.auto.run()
    await settled()
    place = { waiting: 'the window is full screen' }
    await s.auto.askGithubAgain()
    place = { place: 'window-1' }
    await s.auto.tryAsk()
    expect(s.ask).toHaveBeenCalledTimes(1)

    const ready = setup()
    await ready.auto.run()
    await ready.auto.askGithubAgain()
    expect(ready.ask).not.toHaveBeenCalled()
  })

  it('is read back at once after a restart', async () => {
    const s = blocked()
    await s.auto.run()
    await settled()
    const again = blocked({ saved: s.disk() })
    await again.auto.run()
    expect(again.auto.view().notFetched).toBe(true)
    expect(again.ask).not.toHaveBeenCalled()
  })

  it('is marked so when the name\'s downloads of it keep failing too', async () => {
    const s = setup({ github: () => rel('0.0.12', 'github'), download: async () => { throw new Error('reset') } })
    for (let i = 0; i < 4; i += 1) { await s.auto.run(); await settled(); s.clock.now += HOUR }
    expect(s.auto.view()).toMatchObject({ state: 'failed', notFetched: true })
  })
})

describe('a version that fails every time', () => {
  it('is the person\'s after three failed preparations, each six hours apart, and is not fetched again', async () => {
    const s = setup({ prepare: async () => { throw new Error('broken package') } })
    for (let hour = 0; hour < 5; hour += 1) { await s.auto.run(); s.clock.now += HOUR }
    expect(s.download).toHaveBeenCalledTimes(1)
    for (let hour = 0; hour < 20; hour += 1) { await s.auto.run(); s.clock.now += HOUR }
    expect(s.download).toHaveBeenCalledTimes(GIVE_UP_AFTER)
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    expect(s.disk().handedVersion).toBe('0.0.12')
    expect(s.auto.view().state).toBe('idle')
  })

  it('counts downloads from GitHub too, and tells its listeners when it gives up', async () => {
    const s = setup({ name: () => DOWN, githubAllowed: true, github: () => rel('0.0.12', 'github'), download: async () => { throw new Error('reset') } })
    let held = true
    s.auto.onChange(() => { held = s.auto.holdsNow('v0.0.12') })
    for (let pass = 0; pass < 6; pass += 1) { await s.auto.run(); s.clock.now += HOUR }
    expect(s.download).toHaveBeenCalledTimes(GIVE_UP_AFTER)
    expect(held).toBe(false)
  })

  it('is the person\'s when the name\'s downloads keep failing and GitHub has nothing to take over with', async () => {
    const s = setup({ github: () => NONE, download: async () => { throw new Error('reset') } })
    for (let pass = 0; pass < 6; pass += 1) { await s.auto.run(); await settled(); s.clock.now += HOUR }
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    expect(s.download).toHaveBeenCalledTimes(3)
  })

  it('is tried again by a newer version and by "Check now"', async () => {
    let broken = true
    const s = setup({ prepare: async () => { if (broken) throw new Error('broken package') } })
    for (let pass = 0; pass < 3; pass += 1) { await s.auto.run(); s.clock.now += NAME_EVERY_MS }
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    broken = false
    await s.auto.lookNow()
    expect(s.auto.view()).toMatchObject({ state: 'ready', version: '0.0.12' })

    const newerOne = setup({ prepare: async () => { throw new Error('broken package') } })
    for (let pass = 0; pass < 3; pass += 1) { await newerOne.auto.run(); newerOne.clock.now += NAME_EVERY_MS }
    newerOne.answers.name = () => rel('0.0.13')
    newerOne.clock.now += NAME_EVERY_MS
    await newerOne.auto.run()
    expect(newerOne.download).toHaveBeenCalledTimes(4)
  })
})

describe('a disk with too little room', () => {
  const needed = 900_000_000
  const words = 'Orivon 0.0.12 needs about 0.9 GB of free disk space to update, and this disk has less.'

  it('downloads nothing, says the space needed, and notes it, never that the name did not answer', async () => {
    const s = setup({ needed, github: () => rel('0.0.12', 'github') })
    await s.auto.run()
    expect(s.download).not.toHaveBeenCalled()
    expect(s.released).toHaveBeenCalledTimes(1)
    expect(s.auto.view()).toMatchObject({ state: 'failed', words })
    expect(s.problems).toEqual(['Not enough free disk space for Orivon 0.0.12'])
    expect(s.disk().nameFails).toBeUndefined()
  })

  it('is the person\'s after three tries, and their question says why', async () => {
    const s = setup({ needed })
    for (let pass = 0; pass < GIVE_UP_AFTER; pass += 1) { await s.auto.run(); s.clock.now += HOUR }
    await settled()
    expect(await s.auto.holds('v0.0.12')).toBe(false)
    expect(s.auto.handedReason('v0.0.12')).toEqual({ kind: 'space', words })
    expect(s.ask).not.toHaveBeenCalled()
  })

  it('counts a disk that filled during the download the same way', async () => {
    const s = setup({ download: async () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }) } })
    await s.auto.run()
    expect(s.disk().nameFails).toBeUndefined()
    expect(s.disk().fails).toMatchObject({ version: '0.0.12', count: 1 })
    expect(s.auto.view().words).toContain('free disk space')
  })
})
