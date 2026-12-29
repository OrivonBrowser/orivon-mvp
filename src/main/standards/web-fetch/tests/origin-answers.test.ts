import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { answersFile } from '../answers-file.js'
import { MAX_KEPT_ANSWERS } from '../limits.js'
import { createOriginAnswers } from '../origin-answers.js'
import type { AnswerStorage } from '../origin-answers.js'

const AGENT = integrationPrincipal('https://agent.example', 'ai-agent') ?? ''
const HELPER = integrationPrincipal('https://other.example', 'helper') ?? ''
const PAGES = 'https://pages.example'
const NEWS = 'https://news.example'

/** A storage over a value held in memory, which keeps what was last saved. */
function memory (initial?: unknown): AnswerStorage & { saved: unknown[], asideCount: number } {
  let file = initial
  const storage = {
    saved: [] as unknown[],
    asideCount: 0,
    load: () => file,
    save (value: unknown) { file = value; storage.saved.push(value) },
    setAside () { storage.asideCount += 1 }
  }
  return storage
}

const at = (time = 1): () => number => () => time
const list = (storage: { saved: unknown[] }): any[] => ((storage.saved.at(-1) as { allowed: unknown[] }).allowed)

describe('the answers about reading a website', () => {
  it('knows nothing of a pair it was not told, and keys each answer by caller and website', () => {
    const answers = createOriginAnswers(undefined, at())
    answers.allow(AGENT, PAGES)
    expect(answers.get(AGENT, PAGES)).toBe('allow')
    expect(answers.get(AGENT, NEWS)).toBeUndefined()
    expect(answers.get(HELPER, PAGES)).toBeUndefined()
  })

  it('keeps an Allow in the file and a Not now for the run alone', () => {
    const storage = memory()
    const first = createOriginAnswers(storage, at(5))
    first.allow(AGENT, PAGES)
    first.deny(AGENT, NEWS)
    expect(first.get(AGENT, NEWS)).toBe('deny')
    expect(storage.saved).toHaveLength(1)
    expect(list(storage)).toEqual([{ caller: AGENT, origin: PAGES, at: 5 }])
    const second = createOriginAnswers(storage, at())
    expect(second.get(AGENT, PAGES)).toBe('allow')
    expect(second.get(AGENT, NEWS)).toBeUndefined()
  })

  it('lets a later Allow replace a Not now, and a later Not now never remove an Allow from the file', () => {
    const answers = createOriginAnswers(undefined, at())
    answers.deny(AGENT, PAGES)
    answers.allow(AGENT, PAGES)
    expect(answers.get(AGENT, PAGES)).toBe('allow')
  })

  it('keeps nothing in a private session, which has no storage', () => {
    const answers = createOriginAnswers(undefined, at())
    answers.allow(AGENT, PAGES)
    expect(answers.counts()).toEqual({ allowed: 1, unreadable: 0, blocked: false, refusedAll: 0 })
  })

  it('keeps the newest answers when the file is full, at read and at write alike', () => {
    const entries = Array.from({ length: MAX_KEPT_ANSWERS + 5 }, (_, index) => ({ caller: AGENT, origin: `https://site${String(index)}.example`, at: index }))
    const storage = memory({ version: 1, allowed: entries })
    const answers = createOriginAnswers(storage, at())
    expect(answers.counts().allowed).toBe(MAX_KEPT_ANSWERS)
    expect(answers.get(AGENT, 'https://site0.example')).toBeUndefined()
    expect(answers.get(AGENT, `https://site${String(MAX_KEPT_ANSWERS + 4)}.example`)).toBe('allow')
    answers.allow(AGENT, 'https://newest.example')
    expect(answers.counts().allowed).toBe(MAX_KEPT_ANSWERS)
    expect(answers.get(AGENT, 'https://newest.example')).toBe('allow')
    expect(answers.get(AGENT, 'https://site5.example')).toBeUndefined()
  })

  describe('refusing every website a caller asks about', () => {
    const SITE = 'https://app.example'
    const OTHER_SITE = 'https://second.example'

    it('refuses for the caller alone, for the run, and keeps nothing in the file', () => {
      const storage = memory()
      const answers = createOriginAnswers(storage, at())
      expect(answers.refusesAll(SITE)).toBe(false)
      answers.allow(AGENT, PAGES)
      answers.refuseAll(SITE)
      expect(answers.refusesAll(SITE)).toBe(true)
      expect(answers.refusesAll(OTHER_SITE), 'another site is asked as before').toBe(false)
      expect(answers.refusesAll(AGENT), 'so is an integration').toBe(false)
      expect(answers.get(AGENT, PAGES), 'what an Allow says is left alone').toBe('allow')
      expect(list(storage), 'the file holds the Allow and nothing of the refusal').toEqual([{ caller: AGENT, origin: PAGES, at: 1 }])
      expect(JSON.stringify(storage.saved)).not.toContain(SITE)
      expect(createOriginAnswers(storage, at()).refusesAll(SITE), 'and the next run asks again').toBe(false)
    })

    it('does not touch an Allow the site already has, which is still read', () => {
      const answers = createOriginAnswers(undefined, at())
      answers.allow(SITE, PAGES)
      answers.refuseAll(SITE)
      expect(answers.get(SITE, PAGES)).toBe('allow')
    })

    it('counts the callers refused, never which', () => {
      const answers = createOriginAnswers(undefined, at())
      expect(answers.counts()).toEqual({ allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 })
      answers.refuseAll(SITE)
      answers.refuseAll(SITE)
      answers.refuseAll(OTHER_SITE)
      expect(answers.counts().refusedAll).toBe(2)
      expect(JSON.stringify(answers.counts())).not.toContain('example')
    })

    it('is forgotten with the site\'s data and with every answer, and by nothing else', () => {
      const answers = createOriginAnswers(undefined, at())
      answers.refuseAll(SITE)
      answers.refuseAll(OTHER_SITE)
      answers.forgetSite(PAGES)
      expect(answers.refusesAll(SITE), 'a website the site asked about is not the site').toBe(true)
      answers.forgetSite(SITE)
      expect(answers.refusesAll(SITE)).toBe(false)
      expect(answers.refusesAll(OTHER_SITE)).toBe(true)
      answers.forgetAll()
      expect(answers.refusesAll(OTHER_SITE)).toBe(false)
      expect(answers.counts().refusedAll).toBe(0)
    })

    it('holds while a file that cannot be read blocks the answers, since the refusal never reaches the file', () => {
      const storage = memory({ version: 2, allowed: [] })
      const answers = createOriginAnswers(storage, at())
      expect(answers.counts().blocked).toBe(true)
      answers.refuseAll(SITE)
      expect(answers.refusesAll(SITE)).toBe(true)
      expect(storage.saved).toEqual([])
    })
  })

  describe('forgetting', () => {
    function seeded (): { answers: ReturnType<typeof createOriginAnswers>, storage: ReturnType<typeof memory> } {
      const storage = memory({ version: 1, allowed: [
        { caller: AGENT, origin: PAGES, at: 1 },
        { caller: AGENT, origin: NEWS, at: 2 },
        { caller: HELPER, origin: PAGES, at: 3 },
        { caller: 'https://page.example', origin: PAGES, at: 4 }
      ] })
      return { answers: createOriginAnswers(storage, at()), storage }
    }

    it('forgets everything a site\'s callers were allowed, and what was allowed about the site as a website, across a restart', () => {
      const { answers, storage } = seeded()
      answers.deny(AGENT, 'https://elsewhere.example')
      answers.forgetSite('https://agent.example')
      expect(answers.get(AGENT, PAGES)).toBeUndefined()
      expect(answers.get(AGENT, 'https://elsewhere.example')).toBeUndefined()
      expect(answers.get(HELPER, PAGES)).toBe('allow')
      expect(createOriginAnswers(storage, at()).get(AGENT, NEWS)).toBeUndefined()
      answers.forgetSite(PAGES)
      const restarted = createOriginAnswers(storage, at())
      expect(restarted.get(HELPER, PAGES)).toBeUndefined()
      expect(restarted.counts().allowed).toBe(0)
    })

    it('forgets everything on request', () => {
      const { answers, storage } = seeded()
      answers.forgetAll()
      expect(createOriginAnswers(storage, at()).counts()).toEqual({ allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 })
    })
  })

  describe('a file a newer build wrote', () => {
    const unknown = { caller: AGENT, origin: PAGES, at: 'yesterday', scope: 'once' }
    const futureKind = { caller: 'agent:next', origin: NEWS, at: 9 }

    it('carries an entry it cannot read through every write, where it never acts as an answer', () => {
      const storage = memory({ version: 1, allowed: [unknown, futureKind, { caller: AGENT, origin: NEWS, at: 2 }], note: 'kept' })
      const answers = createOriginAnswers(storage, at(7))
      expect(answers.get(AGENT, PAGES)).toBeUndefined()
      expect(answers.counts()).toEqual({ allowed: 1, unreadable: 2, blocked: false, refusedAll: 0 })
      answers.allow(HELPER, PAGES)
      const written = storage.saved.at(-1) as { note: string, allowed: unknown[] }
      expect(written.note).toBe('kept')
      expect(written.allowed).toEqual(expect.arrayContaining([unknown, futureKind, { caller: HELPER, origin: PAGES, at: 7 }]))
    })

    it('does not count what it cannot read against the cap', () => {
      const unreadable = Array.from({ length: 10 }, (_, index) => ({ weird: index }))
      const readable = Array.from({ length: MAX_KEPT_ANSWERS }, (_, index) => ({ caller: AGENT, origin: `https://s${String(index)}.example`, at: index }))
      const answers = createOriginAnswers(memory({ version: 1, allowed: [...unreadable, ...readable] }), at())
      expect(answers.counts()).toEqual({ allowed: MAX_KEPT_ANSWERS, unreadable: 10, blocked: false, refusedAll: 0 })
    })

    it('forgets an entry it cannot read when it names the site, and keeps the others', () => {
      const storage = memory({ version: 1, allowed: [unknown, futureKind] })
      const answers = createOriginAnswers(storage, at())
      answers.forgetSite('https://agent.example')
      expect(list(storage)).toEqual([futureKind])
      answers.forgetSite(NEWS)
      expect(createOriginAnswers(storage, at()).counts().unreadable).toBe(0)
    })
  })

  describe('a file it cannot read as a whole', () => {
    it('sets it aside with a copy, asks every website, never writes it, and says so', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      for (const file of [{ version: 2, allowed: [] }, { version: 1 }, [], 'text']) {
        const storage = memory(file)
        const answers = createOriginAnswers(storage, at())
        expect(answers.counts()).toMatchObject({ blocked: true, allowed: 0 })
        expect(storage.asideCount).toBe(1)
        answers.allow(AGENT, PAGES)
        expect(answers.get(AGENT, PAGES), 'an Allow still lasts the run').toBe('allow')
        answers.forgetSite('https://agent.example')
        expect(storage.saved).toEqual([])
      }
      error.mockRestore()
    })

    it('treats a file that throws when read the same way', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const storage = { ...memory(), load: () => { throw new Error('EACCES') } }
      expect(createOriginAnswers(storage, at()).counts().blocked).toBe(true)
      error.mockRestore()
    })
  })

  describe('the file on disk', () => {
    let folder = ''
    afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

    it('is written whole, read back, and a damaged one is copied beside it without being touched', () => {
      folder = mkdtempSync(join(tmpdir(), 'orivon-web-fetch-'))
      const path = join(folder, 'sub', 'web-fetch-answers.json')
      const first = createOriginAnswers(answersFile(path), at(3))
      first.allow(AGENT, PAGES)
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, allowed: [{ caller: AGENT, origin: PAGES, at: 3 }] })
      expect(createOriginAnswers(answersFile(path), at()).get(AGENT, PAGES)).toBe('allow')

      writeFileSync(path, '{ not json')
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const damaged = createOriginAnswers(answersFile(path), at())
      error.mockRestore()
      expect(damaged.counts().blocked).toBe(true)
      damaged.allow(AGENT, NEWS)
      expect(readFileSync(path, 'utf8')).toBe('{ not json')
      expect(readdirSync(join(folder, 'sub')).sort()).toEqual(['web-fetch-answers.json', 'web-fetch-answers.json.unreadable'])
    })
  })
})

describe('an Allow of a caller whose origin another server may hold next', () => {
  it.each(['http://localhost:3000', 'http://site.example', 'integration:http://127.0.0.1:8080#reader'])('holds for the run and is never written or read back: %s', (caller) => {
    let file: unknown = { version: 1, allowed: [{ caller, origin: 'https://old.example', at: 1 }] }
    const storage = { load: () => file, save: (next: unknown) => { file = next }, setAside: () => {} }
    const answers = createOriginAnswers(storage, () => 1)
    expect(answers.get(caller, 'https://old.example')).toBeUndefined()
    answers.allow(caller, 'https://new.example')
    expect(answers.get(caller, 'https://new.example')).toBe('allow')
    answers.allow('https://kept.example', 'https://new.example')
    expect(JSON.stringify(file)).not.toContain(caller)
    expect(JSON.stringify(file)).toContain('kept.example')
  })
})
