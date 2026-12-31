// When an update is fetched and made ready, and when the person is asked anything about it: one pass reads the name
// (and GitHub when the name is silent or behind), downloads what is newer than this copy and hands it to the
// installer. Everything comes in, no Electron is imported, and nothing here rejects. DESIGN.md says why the rules are
// what they are.
import type { Ability, SignedRelease, SourceAnswer, UpdateSource } from './auto-update-types.js'
import { MAX_INSTALL_ATTEMPTS } from './auto-update-types.js'
import type { AutoUpdate, AutoUpdateDeps } from './auto-update-deps.js'
import { fetchAndPrepare, reasonOf } from './auto-update-fetch.js'
import type { FetchOutcome } from './auto-update-fetch.js'
import type { AutoSaved } from './auto-update-state.js'
import { downloadFailedWords, notFetchedWords, notReadyWords, spaceWords, viewOf } from './auto-update-view.js'
import type { AutoState, AutoView, HandedReason } from './auto-update-view.js'
import { bareVersion, compareVersions, parseVersion } from './github-release-version.js'
import { LATEST_RELEASE_NAME } from './release-url.js'
import { failureCode } from './update-check.js'

export type { AutoUpdate, AutoUpdateDeps, GithubAnswer } from './auto-update-deps.js'

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** The name is read at most this often, and this often after something went wrong. */
export const NAME_EVERY_MS = 6 * HOUR
export const NAME_RETRY_MS = HOUR
/** GitHub is asked how the name compares at most this often, which is also how long its answer is good for. */
export const GITHUB_EVERY_MS = DAY
/** GitHub's release must be out this long before a name that lacks it counts as behind. */
export const BEHIND_AFTER_MS = DAY
/** A full release still without its signed list this long is the person's to install. */
export const UNSIGNED_HANDED_AFTER_MS = 3 * DAY
/** Downloads from the name that fail this many passes in a row count as the name not answering. */
export const NAME_FAILS = 3
/** A version that fails this many tries, from GitHub or while being made ready, is the person's to install. */
export const GIVE_UP_AFTER = 3
/** A package that could not be made ready is not fetched again sooner than this. */
export const PREPARE_RETRY_MS = 6 * HOUR
/** A pass runs on the hour, so a wait that is a minute short of one is over. */
const SLACK_MS = 60_000
/** A question that closed before it was drawn is asked again this many times, then waits for the next pass. */
const UNSEEN_ASKS = 3

const notFetchedState = (version: string): AutoState => ({ kind: 'failed', version, words: notFetchedWords(version), notFetched: true })

/** Positive when `a` is the newer version; false-safe: a version that cannot be read is never newer. */
function newer (a: string, b: string): boolean {
  const x = parseVersion(a)
  const y = parseVersion(b)
  return x !== null && y !== null && compareVersions(x, y) > 0
}

export function createAutoUpdate<Place> (deps: AutoUpdateDeps<Place>): AutoUpdate {
  const { currentVersion: current, installer, reader, log } = deps
  let state: AutoState = { kind: 'idle' }
  let saved: AutoSaved = {}
  let loading: Promise<void> | undefined
  let ability: Ability | undefined
  let learning: Promise<Ability> | undefined
  /** What the name answered last in this run. */
  let lastName: SourceAnswer | undefined
  /** GitHub's last answer in this run that reached it. */
  let lastGithub: { readonly at: number, readonly answer: SourceAnswer } | undefined
  let running: Promise<void> | undefined
  let again = false
  let abort: AbortController | undefined
  let question: string | undefined
  let asking = false
  let unseen = 0
  let lastWait: string | undefined
  const noted = new Set<string>()
  const listeners = new Set<() => void>()

  const set = (next: AutoState): void => {
    if (JSON.stringify(next) === JSON.stringify(state)) return
    state = next
    for (const listener of listeners) listener()
  }

  /** A note per kind of failure and reason, once a run: an offline person is not given one every hour. */
  const failed = (summary: string, why: string): void => {
    log(`${summary}: ${why}`)
    const code = failureCode(why)
    if (noted.has(`${summary} ${code}`)) return
    noted.add(`${summary} ${code}`)
    deps.noteProblem?.({ area: 'update', summary, code, detail: why })
  }

  let writing: Promise<void> = Promise.resolve()
  const remember = async (change: Partial<{ [Key in keyof AutoSaved]: AutoSaved[Key] | undefined }>): Promise<void> => {
    const next: Record<string, unknown> = { ...saved, ...change }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    saved = next as AutoSaved
    writing = writing.then(async () => {
      try {
        await deps.write(saved)
      } catch (error) {
        log(`could not remember the update state: ${reasonOf(error)}`)
      }
    })
    await writing
  }

  const load = async (): Promise<void> => {
    loading ??= deps.read().then((value) => { saved = value }, (error: unknown) => { log(`could not read the update state: ${reasonOf(error)}`) })
    await loading
  }

  const learn = async (): Promise<Ability> => {
    learning ??= installer.ability()
      .catch((error: unknown): Ability => ({ ok: false, reason: 'unsupported', words: `Orivon cannot tell whether it can update this copy: ${reasonOf(error)}` }))
      .then((found) => {
        ability = found
        if (!found.ok) log(`this copy does not update itself (${found.reason})`)
        for (const listener of listeners) listener()
        return found
      })
    return await learning
  }

  /** The version is the person's to install: its installs did not take, it failed too often, or its signature never came. */
  const handed = (version: string): boolean => {
    const ready = installer.ready()
    if (ready?.version === version && ready.attempts >= MAX_INSTALL_ATTEMPTS) return true
    return saved.handedVersion === version || unsignedTooLong(version)
  }

  const unsignedTooLong = (version: string): boolean => {
    const published = saved.unsigned?.version === version ? saved.unsigned.publishedAt : undefined
    return published !== undefined && deps.now() - published >= UNSIGNED_HANDED_AFTER_MS
  }

  const holdsNow = (tag: string): boolean => deps.enabled() && ability?.ok !== false && !handed(bareVersion(tag))

  const readSource = async (source: UpdateSource): Promise<SourceAnswer> => {
    try {
      return await reader.read(source)
    } catch (error) {
      return { kind: 'failed', why: reasonOf(error) }
    }
  }

  const unsignedOf = (answer: SourceAnswer): AutoSaved['unsigned'] => (answer.kind === 'none' ? answer.unsigned : undefined)

  const nameDue = (): boolean => {
    const at = saved.nameAt
    const now = deps.now()
    if (at === undefined || now < at) return true
    if (lastName === undefined && saved.pending === true) return true
    return now - at >= (saved.nameRetry === true ? NAME_RETRY_MS : NAME_EVERY_MS) - SLACK_MS
  }

  /** The name's answer, read again only when it is due; a release already in hand is kept while it waits. */
  const readName = async (): Promise<SourceAnswer | undefined> => {
    if (!nameDue()) return lastName
    const answer = await readSource('name')
    if (answer.kind === 'failed') {
      failed(`${LATEST_RELEASE_NAME} did not answer`, answer.why)
      lastName = answer
      await remember({ nameAt: deps.now(), nameRetry: true })
      return answer
    }
    lastName = answer
    const version = answer.kind === 'release' ? answer.release.version : undefined
    log(`${LATEST_RELEASE_NAME} has ${version ?? 'no signed release'}, running ${current}`)
    await remember({ nameAt: deps.now(), nameRetry: false, ...(version === undefined ? {} : { nameVersion: version }), ...(unsignedOf(answer) === undefined ? {} : { unsigned: unsignedOf(answer) }) })
    return answer
  }

  /**
   * GitHub's answer: the one in hand while it is a day old or less, else a new read, unless a day has not passed since a
   * read that found nothing newer. Undefined when there is nothing to go on.
   */
  const readGithub = async (): Promise<SourceAnswer | undefined> => {
    const now = deps.now()
    if (lastGithub !== undefined && now - lastGithub.at < GITHUB_EVERY_MS - SLACK_MS) return lastGithub.answer
    const at = saved.githubAt
    if (at !== undefined && now >= at && now - at < GITHUB_EVERY_MS - SLACK_MS && saved.githubNewer !== true) return undefined
    const answer = await readSource('github')
    if (answer.kind === 'failed') {
      failed('GitHub did not answer about a new version', answer.why)
      return answer
    }
    lastGithub = { at: now, answer }
    const found = answer.kind === 'release' && newer(answer.release.version, current)
    log(`GitHub has ${answer.kind === 'release' ? answer.release.version : 'no newer signed release'}, running ${current}`)
    await remember({ githubAt: now, githubNewer: found, unsigned: unsignedOf(answer) })
    return answer
  }

  /** The version is the person's from now: nothing fetches it again until a newer one or "Check now". */
  const handOver = async (version: string, why?: string): Promise<void> => {
    log(`${version} is the person's to install`)
    await remember({ handedVersion: version, handedWhy: why, pending: false })
    set({ kind: 'idle' })
    // The notice and the button may ask now, whatever the state was.
    for (const listener of listeners) listener()
  }

  /** Counts a failed try. Downloads from the name are counted apart: after some, GitHub is tried before the person. */
  const countFailure = async (release: SignedRelease, outcome: Extract<FetchOutcome, { kind: 'failed' }>): Promise<void> => {
    const { version, source } = release
    const { stage, why } = outcome
    failed(stage === 'prepare' ? `Orivon ${version} could not be made ready` : stage === 'space' ? `Not enough free disk space for Orivon ${version}` : `Orivon ${version} could not be downloaded`, why)
    const words = outcome.stage === 'space' ? spaceWords(version, outcome.needed) : stage === 'prepare' ? notReadyWords(version, why) : downloadFailedWords(version)
    if (source === 'name' && stage === 'download') {
      const count = saved.nameFails?.version === version ? saved.nameFails.count + 1 : 1
      await remember({ nameFails: { version, count }, nameRetry: true })
    } else {
      const count = saved.fails?.version === version ? saved.fails.count + 1 : 1
      // Making a package ready is the dear half, so it is left alone longer before the download is tried again.
      await remember({ fails: { version, count, words, ...(stage === 'prepare' ? { after: deps.now() + PREPARE_RETRY_MS } : {}) }, nameRetry: true })
      if (count >= GIVE_UP_AFTER) {
        await handOver(version, stage === 'space' ? words : undefined)
        return
      }
    }
    set({ kind: 'failed', version, words })
  }

  const fetchRelease = async (release: SignedRelease, able: Extract<Ability, { ok: true }>): Promise<void> => {
    const { version } = release
    const waiting = saved.fails
    if (waiting?.version === version && waiting.after !== undefined && deps.now() < waiting.after) {
      set({ kind: 'failed', version, words: waiting.words })
      return
    }
    const controller = new AbortController()
    abort = controller
    const outcome = await fetchAndPrepare({
      reader,
      installer,
      enabled: deps.enabled,
      shortOfSpace: deps.shortOfSpace,
      now: deps.now,
      log,
      starting: async () => { await remember({ pending: true }) },
      percent: (percent) => { set({ kind: 'downloading', version, percent }) }
    }, release, able, controller, release.source === 'name' ? LATEST_RELEASE_NAME : 'GitHub')
    if (abort === controller) abort = undefined
    if (outcome.kind === 'ready') {
      await remember({ pending: false, nameFails: undefined, fails: undefined, handedVersion: undefined, handedWhy: undefined })
      log(`${version} is ready`)
      set({ kind: 'ready', version })
    } else if (outcome.kind === 'failed') {
      await countFailure(release, outcome)
    } else {
      if (outcome.kind === 'busy') log(`another browser of this install is getting ${version}`)
      set({ kind: 'idle' })
    }
  }

  const ask = async (version: string): Promise<void> => {
    if (saved.askedVersion === version) return
    question = version
    unseen = 0
    // Not awaited: the question can stay open for hours, and a pass must not wait behind it.
    tryAsk().catch((error: unknown) => { log(`the question about GitHub failed: ${reasonOf(error)}`) })
  }

  const tryAsk = async (): Promise<void> => {
    const version = question
    if (version === undefined || asking || !deps.enabled()) return
    if (deps.githubAllowed()) {
      question = undefined
      await run()
      return
    }
    asking = true
    try {
      const where = deps.place()
      if ('waiting' in where) {
        if (lastWait !== where.waiting) log(`the question about GitHub waits: ${where.waiting}`)
        lastWait = where.waiting
        return
      }
      lastWait = undefined
      log(`asking whether ${version} may come from GitHub`)
      const answer = await deps.ask(where.place, version)
      if (answer === 'unseen') {
        unseen += 1
        if (unseen >= UNSEEN_ASKS) question = undefined
        return
      }
      question = undefined
      log(`answer about GitHub: ${answer}`)
      await remember({ askedVersion: version })
      if (answer === 'yes') {
        deps.allowGithub()
        asking = false
        await run()
      } else if (state.kind === 'asking') {
        set(notFetchedState(version))
      }
    } catch (error) {
      question = undefined
      log(`could not ask about GitHub: ${reasonOf(error)}`)
    } finally {
      asking = false
    }
  }

  const pass = async (): Promise<void> => {
    if (!deps.enabled()) {
      set({ kind: 'idle' })
      return
    }
    await load()
    const able = await learn()
    if (!able.ok) {
      set({ kind: 'idle' })
      return
    }
    const waiting = installer.ready()
    if (waiting !== null && waiting.attempts >= MAX_INSTALL_ATTEMPTS && saved.handedVersion !== waiting.version) {
      log(`${waiting.version} did not install after ${String(waiting.attempts)} starts: it is the person's to install`)
      await remember({ handedVersion: waiting.version })
    }

    const name = await readName()
    let release = name?.kind === 'release' && newer(name.release.version, current) ? name.release : undefined
    const nameSilent = name?.kind === 'failed' ||
      (release !== undefined && saved.nameFails?.version === release.version && saved.nameFails.count >= NAME_FAILS)

    let notFetched: string | undefined
    const nameGaveUp = release !== undefined && saved.nameFails?.version === release.version && saved.nameFails.count >= NAME_FAILS
    // GitHub is asked once the name has answered or failed in this run, so a start that reads nothing asks nothing.
    if (name !== undefined) {
      const github = await readGithub()
      // The name's downloads keep failing and GitHub has nothing to take over with: the person's to install.
      const takesOver = github?.kind === 'release' && release !== undefined && !newer(release.version, github.release.version)
      if (nameGaveUp && release !== undefined && !takesOver && github?.kind !== 'failed' && !handed(release.version)) await handOver(release.version)
      if (github?.kind === 'release' && newer(github.release.version, current)) {
        const { version } = github.release
        const newest = release?.version ?? (name.kind === 'release' ? name.release.version : current)
        const behind = !nameSilent && newer(version, newest) && github.publishedAt !== undefined && deps.now() - github.publishedAt >= BEHIND_AFTER_MS
        if (behind || (nameSilent && !newer(release?.version ?? current, version))) {
          if (deps.githubAllowed()) release = github.release
          else {
            notFetched = version
            await ask(version)
          }
        }
      }
    }

    const ready = installer.ready()
    if (ready !== null && (release === undefined || !newer(release.version, ready.version))) {
      await remember({ pending: false })
      set(ready.attempts >= MAX_INSTALL_ATTEMPTS ? { kind: 'idle' } : { kind: 'ready', version: ready.version })
      return
    }
    // Read back at the next start, so the person is not left with nothing until the name is due again.
    if (notFetched !== undefined) await remember({ pending: true })
    if (release !== undefined && !handed(release.version)) {
      await fetchRelease(release, able)
      // The name's download of the version GitHub has failed too: what helps is the same yes.
      if (notFetched === release.version && (state as AutoState).kind === 'failed' && !deps.githubAllowed()) set(notFetchedState(notFetched))
      return
    }
    if (release === undefined && notFetched !== undefined && !handed(notFetched)) {
      set(question === notFetched && saved.askedVersion !== notFetched ? { kind: 'asking', version: notFetched } : notFetchedState(notFetched))
      return
    }
    set({ kind: 'idle' })
  }

  const run = async (): Promise<void> => {
    again = true
    running ??= (async () => {
      while (again) {
        again = false
        try {
          await pass()
        } catch (error) {
          failed('The update could not go on', reasonOf(error))
          set({ kind: 'idle' })
        }
      }
      running = undefined
    })()
    await running
  }

  const stop = (): void => { abort?.abort() }

  const othersOpen = (): boolean => {
    try {
      return installer.othersOpen()
    } catch (error) {
      log(`could not tell whether another window is open: ${reasonOf(error)}`)
      return false
    }
  }

  const view = (): AutoView => {
    const shown: AutoState = deps.enabled() ? state : { kind: 'idle' }
    return viewOf(shown, ability?.ok === false ? ability.words : undefined, shown.kind === 'ready' && othersOpen())
  }

  return {
    current,
    run,
    lookNow: async () => {
      await load()
      lastGithub = undefined
      // The person asked, so what was given up on is tried once more.
      await remember({ nameAt: undefined, githubAt: undefined, fails: undefined, nameFails: undefined, handedVersion: undefined, handedWhy: undefined })
      await run()
    },
    tryAsk,
    askGithubAgain: async () => {
      if (state.kind !== 'failed' || state.notFetched !== true || asking) return
      const { version } = state
      question = version
      unseen = 0
      await tryAsk()
      // A press that could not be asked now is not kept: the button is there to press again.
      if (question === version) question = undefined
    },
    stop,
    switchedOff: async () => {
      stop()
      question = undefined
      set({ kind: 'idle' })
      try {
        if (installer.ready() !== null) await installer.discard()
      } catch (error) {
        log(`could not forget the waiting update: ${reasonOf(error)}`)
      }
      for (const listener of listeners) listener()
    },
    restartNow: () => {
      if (state.kind !== 'ready') return
      if (othersOpen()) {
        log(`not restarting into ${state.version}: another window of this install is open`)
        // A page that offered the restart is told what it is now.
        for (const listener of listeners) listener()
        return
      }
      log(`restarting into ${state.version}`)
      try {
        installer.restartNow()
      } catch (error) {
        failed('Orivon could not restart into the update', reasonOf(error))
      }
    },
    othersOpen,
    view,
    describe: async () => {
      await learn()
      return view()
    },
    holds: async (tag) => {
      if (!deps.enabled()) return false
      await load()
      await learn()
      return holdsNow(tag)
    },
    holdsNow,
    handedReason: (tag): HandedReason | undefined => {
      const version = bareVersion(tag)
      if (unsignedTooLong(version)) return { kind: 'unsigned' }
      return saved.handedVersion === version && saved.handedWhy !== undefined ? { kind: 'space', words: saved.handedWhy } : undefined
    },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}
