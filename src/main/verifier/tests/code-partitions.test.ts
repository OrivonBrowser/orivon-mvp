import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createOriginProfileForgetter, createProfileFilesForgetter } from '../code-files-forget.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_TOTAL, MAX_RETIRED_PARTITIONS } from '../code-partitions.js'
import { VerifierStore } from '../verifier-store.js'

const SITE = 'https://tracker.example'
const INTEGRATION = 'integration:https://tracker.example#feed'
const dirs: string[] = []

function fresh (): { dir: string, parts: CodePartitions } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-partitions-')), 'verifier')
  dirs.push(dir)
  return { dir, parts: new CodePartitions(dir, () => 'a'.repeat(64)) }
}
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true })
})

describe('the principals recorded as keepers', () => {
  it('records a site principal of 200 characters, the longest the host admits', () => {
    const { parts } = fresh()
    const long = `https://${'a'.repeat(192)}`
    expect(long.length).toBe(200)
    parts.noteKept(long)
    expect(parts.hasKept(long)).toBe(true)
    const tooLong = `${long}a`
    parts.noteKept(tooLong)
    expect(parts.hasKept(tooLong)).toBe(false)
  })
})

describe('the generation of a principal\'s partition', () => {
  it('is 0 until the principal is retired, then rises by one each time, for that principal alone', () => {
    const { parts } = fresh()
    expect(parts.generationOf(SITE)).toBe(0)
    parts.retire(SITE)
    expect(parts.generationOf(SITE)).toBe(1)
    parts.retire(SITE)
    expect(parts.generationOf(SITE)).toBe(2)
    expect(parts.generationOf(INTEGRATION)).toBe(0)
    expect(parts.generationOf('https://other.example')).toBe(0)
  })

  it('counts the retirements of every partition of the principal, the shared one and each profile\'s', () => {
    const { parts } = fresh()
    expect(parts.retirementsOf(SITE)).toBe(0)
    parts.retire(SITE)
    expect(parts.retirementsOf(SITE)).toBe(1)
    parts.retire(SITE, PROFILES[0])
    expect(parts.retirementsOf(SITE)).toBe(2)
    expect(parts.retirementsOf(INTEGRATION)).toBe(0)
  })

  it('is kept between runs, and the file names no site', () => {
    const { dir, parts } = fresh()
    parts.noteKept(SITE)
    parts.retire(SITE)
    parts.retire(INTEGRATION)
    const text = readFileSync(join(dir, 'code-partitions.json'), 'utf8')
    expect(JSON.parse(text).generations).not.toHaveProperty(SITE)
    expect(Object.keys(JSON.parse(text).generations).every((key) => /^[0-9a-f]{64}$/.test(key))).toBe(true)
    expect(text).not.toContain('tracker.example')
    const again = new CodePartitions(dir, () => 'a'.repeat(64))
    expect(again.generationOf(SITE)).toBe(1)
    expect(again.generationOf(INTEGRATION)).toBe(1)
  })

  it('is not read back under another salt', () => {
    const { dir, parts } = fresh()
    parts.retire(SITE)
    expect(new CodePartitions(dir, () => 'b'.repeat(64)).generationOf(SITE)).toBe(0)
  })

  it('is forgotten with the partition salt, and so is the record of who kept something', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-partitions-')), 'verifier')
    dirs.push(dir)
    const store = new VerifierStore(dir)
    store.codePartitions.noteKept(SITE)
    store.codePartitions.retire(INTEGRATION)
    store.codePartitions.noteKept(INTEGRATION)
    expect(store.codePartitions.generationOf(INTEGRATION)).toBe(1)
    store.rotatePartitionSalt()
    expect(store.codePartitions.generationOf(INTEGRATION)).toBe(0)
    expect(store.codePartitions.hasKept(SITE)).toBe(false)
    expect(new VerifierStore(dir).codePartitions.principalsOf(SITE)).toEqual([SITE])
  })

  it('reads a file with foreign entries and keeps only what is well formed', () => {
    const { dir: dir2 } = fresh()
    mkdirSync(dir2, { recursive: true })
    const key = new CodePartitions(dir2, () => 'a'.repeat(64))
    key.retire(SITE)
    const stored = JSON.parse(readFileSync(join(dir2, 'code-partitions.json'), 'utf8')) as { generations: Record<string, number> }
    writeFileSync(join(dir2, 'code-partitions.json'), JSON.stringify({ generations: { ...stored.generations, short: 4, [`${'c'.repeat(64)}`]: -2, [`${'d'.repeat(64)}`]: 1.5 }, kept: [SITE, 'internal:browser', 'https://a#b', 7, `https://${'x'.repeat(200)}.example`] }))
    const read = new CodePartitions(dir2, () => 'a'.repeat(64))
    expect(read.generationOf(SITE)).toBe(1)
    expect(read.principalsOf('https://nobody.example')).toEqual(['https://nobody.example'])
    expect(read.principalsOf(SITE)).toEqual([SITE])
    expect(read.hasKept(SITE)).toBe(true)
    // An entry it cannot read is in the list, and may be anyone's: a principal it names, or any, is asked about.
    expect(read.hasKept('internal:browser')).toBe(true)
  })

  it('drops the oldest generation past its cap, and refuses a principal past the room of its list, dropping none', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    const hashes = Array.from({ length: MAX_RETIRED_PARTITIONS }, (_, at) => at.toString(16).padStart(64, '0'))
    const kept = Array.from({ length: MAX_KEEPING_TOTAL }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: Object.fromEntries(hashes.map((hash) => [hash, 1])), kept }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    parts.retire(SITE)
    expect(() => { parts.noteKept('https://newest.example') }).toThrow(KeepingFull)
    const stored = JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { generations: Record<string, number>, kept: string[] }
    expect(Object.keys(stored.generations)).toHaveLength(MAX_RETIRED_PARTITIONS)
    expect(Object.keys(stored.generations)).not.toContain(hashes[0])
    expect(stored.kept).toHaveLength(MAX_KEEPING_TOTAL)
    expect(stored.kept).toContain('https://site0.example')
    expect(stored.kept).not.toContain('https://newest.example')
    expect(parts.hasKept('https://site0.example')).toBe(true)
  })
})

describe('who asked the node to keep something', () => {
  it('records a site and an integration once each, and lists those of one origin and no other', () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    parts.noteKept('integration:https://other.example#feed')
    parts.noteKept('https://other.example')
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(parts.principalsOf('https://other.example')).toEqual(['https://other.example', 'integration:https://other.example#feed'])
    expect(parts.principalsOf('https://never-kept.example')).toEqual(['https://never-kept.example'])
  })

  it('lists the site\'s own principal first even when only an integration of it kept something', () => {
    const { parts } = fresh()
    parts.noteKept(INTEGRATION)
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
  })

  it('records an extension that kept something and lists it under no site', () => {
    const { parts } = fresh()
    const extension = `chrome-extension://${'a'.repeat(32)}`
    parts.noteKept(extension)
    expect(parts.hasKept(extension)).toBe(true)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
  })

  it('records no internal caller and nothing that is not a principal', () => {
    const { parts } = fresh()
    parts.noteKept('internal:browser')
    parts.noteKept('not a principal#1')
    expect(parts.hasKept('internal:browser')).toBe(false)
    expect(parts.hasKept('not a principal#1')).toBe(false)
  })

  it('is kept between runs, and a principal retired is no longer in it', () => {
    const { dir, parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasKept(SITE)).toBe(true)
    parts.retire(SITE)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).principalsOf(SITE)).toEqual([SITE, INTEGRATION])
  })
})

describe('who asked the node to announce a root', () => {
  it('records a site and an integration, and no internal caller or text that is no principal', () => {
    const { parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.noteAnnounced(INTEGRATION)
    parts.noteAnnounced('internal:browser')
    parts.noteAnnounced('not a principal#1')
    expect(parts.hasAnnounced(SITE)).toBe(true)
    expect(parts.hasAnnounced(INTEGRATION)).toBe(true)
    expect(parts.hasAnnounced('internal:browser')).toBe(false)
    expect(parts.hasAnnounced('not a principal#1')).toBe(false)
    expect(parts.hasAnnounced('https://never-announced.example')).toBe(false)
  })

  it('is kept between runs, and is not what asking to keep records', () => {
    const { dir, parts } = fresh()
    parts.noteAnnounced(SITE)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(true)
    parts.noteKept(INTEGRATION)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(INTEGRATION)).toBe(false)
  })

  it('ends with the principal\'s retirement in the shared partition, and not with one inside a profile', () => {
    const { dir, parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.retire(SITE, 'nym')
    expect(parts.hasAnnounced(SITE)).toBe(true)
    parts.retire(SITE)
    expect(parts.hasAnnounced(SITE)).toBe(false)
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(false)
  })

  it('is emptied with the rest when cached data is cleared', () => {
    const { parts } = fresh()
    parts.noteAnnounced(SITE)
    parts.clear()
    expect(parts.hasAnnounced(SITE)).toBe(false)
  })

  it('throws when it cannot be written, so an announce the Delete could not find again is never asked for', () => {
    const { dir, parts } = fresh()
    mkdirSync(dir, { recursive: true })
    mkdirSync(join(dir, `code-partitions.json.${String(process.pid)}.tmp`))
    expect(() => { parts.noteAnnounced(SITE) }).toThrow()
  })

  it('reads a file written before the set existed as having none, and a damaged member as a doubt about every principal', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ generations: {}, kept: [SITE] }))
    expect(new CodePartitions(dir, () => 'a'.repeat(64)).hasAnnounced(SITE)).toBe(false)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ announced: [SITE, 7, 'internal:browser', { a: 1 }] }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    expect(parts.hasAnnounced(SITE)).toBe(true)
    // A member this build cannot read is kept as written and may name anyone, so a Delete still asks the node about every principal.
    expect(parts.hasAnnounced('internal:browser')).toBe(true)
    expect(parts.hasAnnounced('https://other.example')).toBe(true)
  })

  it('refuses a principal past its cap and drops none', () => {
    const { dir } = fresh()
    mkdirSync(dir, { recursive: true })
    const announced = Array.from({ length: MAX_KEEPING_TOTAL }, (_, at) => `https://site${String(at)}.example`)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ announced }))
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    expect(() => { parts.noteAnnounced('https://newest.example') }).toThrow(KeepingFull)
    expect(parts.hasAnnounced('https://site0.example')).toBe(true)
    expect(parts.hasAnnounced('https://site1.example')).toBe(true)
    expect(parts.hasAnnounced('https://newest.example')).toBe(false)
    const stored = JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { announced: string[] }
    expect(stored.announced).toHaveLength(MAX_KEEPING_TOTAL)
  })
})

/** Every partition the browser names for a principal: the shared one, then each profile's. */
const EVERY_PARTITION: readonly (Profile | undefined)[] = [undefined, ...PROFILES]

/** The key the file holds a principal's generation under, as `CodePartitions` makes it for the salt the tests use. */
const keyOf = (principal: string, profile?: Profile): string => createHash('sha256').update(`orivon-code-partition\0${'a'.repeat(64)}\0${profile ?? ''}\0${principal}`).digest('hex')

/** A store whose file holds, for each of `unreadable`, a generation this build cannot read: that partition cannot be named, and the others can. */
function unreadableAt (...unreadable: ReadonlyArray<readonly [string, Profile?]>): CodePartitions {
  const { dir } = fresh()
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, generations: Object.fromEntries(unreadable.map(([principal, profile]) => [keyOf(principal, profile), { n: 3.5 }])) }))
  return new CodePartitions(dir, () => 'a'.repeat(64), () => {})
}

describe('forgetting what a principal\'s code kept', () => {
  it('names the partition anew, so what was cached under the old name is out of reach, and forgets that the principal kept anything', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept('https://other.example')
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(SITE)
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(parts.generationOf('https://other.example')).toBe(0)
    expect(parts.hasKept('https://other.example')).toBe(true)
  })

  it('names the partition anew for a principal that kept nothing too', async () => {
    const { parts } = fresh()
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(SITE)
    expect(parts.generationOf(SITE)).toBe(1)
  })

  it('names the shared partition and every profile\'s anew, so the blocks cached in any of them are out of reach', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(SITE)
    for (const profile of EVERY_PARTITION) expect(parts.generationOf(SITE, profile)).toBe(1)
    expect(parts.generationOf(INTEGRATION, 'nym')).toBe(0)
    expect(parts.hasKept(SITE)).toBe(false)
  })

  it('names the partitions of the list it is given and no others, whichever profile the site runs in now', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: [undefined, 'socks5'] })(SITE)
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
    expect(parts.generationOf(SITE, 'nym')).toBe(0)
    expect(parts.generationOf(SITE, 'direct')).toBe(0)
  })

  it('forgets an integration without touching the site\'s own partition', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(INTEGRATION)
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.generationOf(INTEGRATION)).toBe(1)
  })

  it('names every other partition anew, and says so, when one cannot be named', async () => {
    const parts = unreadableAt([SITE, 'nym'])
    parts.noteKept(SITE)
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(SITE)).rejects.toThrow('code storage is stopped for this principal')
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
    expect(parts.generationOf(SITE, 'direct')).toBe(1)
    expect(() => parts.generationOf(SITE, 'nym')).toThrow('code storage is stopped for this principal')
  })
})

describe('forgetting what a principal kept inside one profile', () => {
  it('names that profile\'s partition anew and leaves the shared partition, the other profiles and the generation as they were', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    await createProfileFilesForgetter({ partitions: () => parts })(SITE, 'nym')
    expect(parts.generationOf(SITE, 'nym')).toBe(1)
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.generationOf(SITE, 'socks5')).toBe(0)
    expect(parts.hasKept(SITE)).toBe(true)
  })

  it('says so when the partition could not be named anew, and leaves the principal recorded so a later Delete names the others', async () => {
    const parts = unreadableAt([SITE, 'nym'])
    parts.noteKept(SITE)
    await expect(createProfileFilesForgetter({ partitions: () => parts })(SITE, 'nym')).rejects.toThrow('code storage is stopped for this principal')
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.generationOf(SITE)).toBe(0)
  })

  it('does not rename the partition of an integration that kept and read nothing', async () => {
    const { parts } = fresh()
    await createProfileFilesForgetter({ partitions: () => parts })(INTEGRATION, 'nym')
    expect(parts.generationOf(INTEGRATION, 'nym')).toBe(0)
  })

  it('renames the partition of a site\'s own principal that kept nothing: its page loads are handed a stamp of it without being recorded', async () => {
    const { parts } = fresh()
    await createProfileFilesForgetter({ partitions: () => parts })(SITE, 'nym')
    expect(parts.generationOf(SITE, 'nym')).toBe(1)
  })
})

describe('forgetting what a site and its integrations kept inside one profile', () => {
  it('reaches the site\'s own principal and each integration of it that kept something, in that profile only', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    parts.noteKept('https://other.example')
    await createOriginProfileForgetter({ partitions: () => parts })(SITE, 'socks5')
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
    expect(parts.generationOf(INTEGRATION, 'socks5')).toBe(1)
    expect(parts.generationOf(INTEGRATION, 'nym')).toBe(0)
    expect(parts.generationOf(SITE)).toBe(0)
    expect(parts.generationOf('https://other.example', 'socks5')).toBe(0)
  })

  it('tries every principal when one fails, and throws the first failure', async () => {
    const parts = unreadableAt([SITE, 'nym'])
    parts.noteKept(SITE)
    parts.noteKept(INTEGRATION)
    await expect(createOriginProfileForgetter({ partitions: () => parts })(SITE, 'nym')).rejects.toThrow('code storage is stopped for this principal')
    expect(parts.generationOf(INTEGRATION, 'nym')).toBe(1)
  })
})

describe('what the file holds that this build does not hold', () => {
  /** What a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
  const FUTURE_GENERATION = '{ "n": 2.0,  "s": "\\u00e9" }'
  const FUTURE_PRINCIPAL = '{ "principal": "https://future.example",  "n": 1.0 }'
  const fileOf = (dir: string): string => join(dir, 'code-partitions.json')
  const textOf = (dir: string): string => readFileSync(fileOf(dir), 'utf8')
  const seed = (dir: string, text: string): void => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(fileOf(dir), text)
  }
  const opened = (dir: string, log: (line: string) => void = () => {}): CodePartitions => new CodePartitions(dir, () => 'a'.repeat(64), log)
  const HASH = 'e'.repeat(64)
  /** The key the file holds a principal's generation under, as `CodePartitions` makes it for the salt the tests use. */
  const keyFor = (principal: string, profile?: Profile): string => createHash('sha256').update(`orivon-code-partition\0${'a'.repeat(64)}\0${profile ?? ''}\0${principal}`).digest('hex')

  it('stays in the file byte for byte through a keep, a retirement and a read, the queue of chunk rows an earlier build wrote among it', () => {
    const { dir } = fresh()
    seed(dir, `{"generations":{"${HASH}":${FUTURE_GENERATION},"${'f'.repeat(64)}":0},"kept":[${FUTURE_PRINCIPAL},7],"read":[null,"internal:browser"],"chunks":[{"k":1.0},"short"]}`)
    const parts = opened(dir)
    parts.noteKept(SITE)
    parts.noteRead(INTEGRATION)
    parts.retire(SITE)
    const text = textOf(dir)
    for (const kept of [`"${HASH}":${FUTURE_GENERATION}`, `"${'f'.repeat(64)}":0`, FUTURE_PRINCIPAL, '7', 'null', '"internal:browser"', '{"k":1.0}', '"short"']) expect(text).toContain(kept)
    const stored = JSON.parse(text) as { generations: object, kept: unknown[], read: unknown[], chunks: unknown[] }
    expect(Object.keys(stored.generations)).toHaveLength(3)
    expect(stored.kept).toEqual([JSON.parse(FUTURE_PRINCIPAL), 7])
    expect(stored.read).toEqual([null, 'internal:browser', INTEGRATION])
    expect(stored.chunks).toEqual([{ k: 1 }, 'short'])
    expect(opened(dir).generationOf(SITE)).toBe(1)
  })

  it('holds nothing: an entry kept is no keeper and no generation, which leaves its partition unnamed; what it may name is in doubt', () => {
    const { dir } = fresh()
    seed(dir, `{"kept":[${FUTURE_PRINCIPAL},"internal:browser",7],"generations":{"short":3,"${keyFor(SITE)}":${FUTURE_GENERATION}}}`)
    const parts = opened(dir)
    expect(parts.hasKept('internal:browser')).toBe(true)
    expect(parts.principalsOf('https://future.example')).toEqual(['https://future.example'])
    expect(parts.generationOf('https://future.example')).toBe(0)
    expect(() => parts.generationOf(SITE)).toThrow('cannot read')
  })

  describe('a generation it cannot read for the key of a principal', () => {
    const NEWER = '{ "n": 3.0 }'
    const OTHER = 'https://other.example'
    const seedNewer = (dir: string): string => {
      const text = `{"version":1,"generations":{"${keyFor(SITE)}":${NEWER},"${keyFor(OTHER)}":2}}`
      seed(dir, text)
      return text
    }

    it('leaves the partition of that principal unnamed, since 0 is a name that was retired, and names the others', () => {
      const { dir } = fresh()
      seedNewer(dir)
      const parts = opened(dir)
      expect(() => parts.generationOf(SITE)).toThrow('code storage is stopped for this principal')
      expect(parts.generationOf(OTHER)).toBe(2)
      expect(parts.generationOf(SITE, 'nym')).toBe(0)
      expect(noted.map((each) => each.code)).toEqual(['kept-records', 'generation-unread'])
      expect(noted[1]).toEqual({ area: 'code-partitions', summary: 'Code storage is stopped for a site or an integration: the file holds a generation for its partition that this build cannot read.', code: 'generation-unread', detail: 'code-partitions.json' })
    })

    it('is never written over by a lower generation: a retirement throws, writes nothing, and the others are retired', () => {
      const { dir } = fresh()
      const text = seedNewer(dir)
      const parts = opened(dir)
      expect(() => { parts.retire(SITE) }).toThrow('code storage is stopped for this principal')
      expect(textOf(dir)).toBe(text)
      parts.retire(OTHER)
      parts.retire(SITE, 'nym')
      expect(textOf(dir)).toContain(`"${keyFor(SITE)}":${NEWER}`)
      expect(opened(dir).generationOf(OTHER)).toBe(3)
      expect(opened(dir).generationOf(SITE, 'nym')).toBe(1)
    })

    it('does not keep a Delete from naming the other partitions of the principal anew, and the Delete says it could not name this one', async () => {
      const { dir } = fresh()
      seedNewer(dir)
      const parts = opened(dir)
      await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY_PARTITION })(SITE)).rejects.toThrow('code storage is stopped for this principal')
      for (const profile of PROFILES) expect(parts.generationOf(SITE, profile)).toBe(1)
      expect(() => parts.generationOf(SITE)).toThrow('code storage is stopped for this principal')
      expect(textOf(dir)).toContain(`"${keyFor(SITE)}":${NEWER}`)
    })

    it('is a reason a report is given, and is ended by the clear', () => {
      const { dir } = fresh()
      seedNewer(dir)
      const parts = opened(dir)
      expect(() => parts.generationOf(SITE)).toThrow()
      expect(noted).toContainEqual(expect.objectContaining({ area: 'code-partitions', code: 'generation-unread' }))
      parts.clear()
      expect(parts.generationOf(SITE)).toBe(0)
    })
  })

  describe('past the room it has', () => {
    const hashes = Array.from({ length: MAX_RETIRED_PARTITIONS + 3 }, (_, at) => `https://p${String(at)}.example`)
    const principals = Array.from({ length: MAX_KEEPING_TOTAL + 1 }, (_, at) => `https://site${String(at)}.example`)

    it('reads the newest records and keeps the oldest as written, which name nothing and are dropped as a retirement drops them, so their partitions are named from 0', () => {
      const { dir } = fresh()
      seed(dir, JSON.stringify({ version: 1, generations: Object.fromEntries(hashes.map((principal) => [keyFor(principal), 1])), kept: principals, read: principals }))
      const parts = opened(dir)
      expect(parts.generationOf(hashes[hashes.length - 1] ?? '')).toBe(1)
      expect(parts.generationOf(hashes[3] ?? '')).toBe(1)
      expect(parts.generationOf(hashes[2] ?? '')).toBe(0)
      expect(parts.generationOf(hashes[0] ?? '')).toBe(0)
      expect(parts.hasKept('https://site0.example')).toBe(false)
      expect(parts.hasKept('https://site1.example')).toBe(true)
      expect(parts.hasKept(`https://site${String(MAX_KEEPING_TOTAL)}.example`)).toBe(true)
      // The list is full: a new principal is refused and none is dropped to make room, and what the file holds past the room is written back as it was.
      expect(() => { parts.noteKept('https://newest.example') }).toThrow(KeepingFull)
      parts.noteAnnounced('https://unrelated.example')
      const stored = JSON.parse(textOf(dir)) as { generations: object, kept: string[], read: string[] }
      expect(Object.keys(stored.generations)).toHaveLength(MAX_RETIRED_PARTITIONS + 3)
      expect(stored.kept).toContain('https://site0.example')
      expect(stored.kept).toHaveLength(MAX_KEEPING_TOTAL + 1)
      expect(stored.read).toHaveLength(MAX_KEEPING_TOTAL + 1)
      expect(opened(dir).hasKept('https://newest.example')).toBe(false)
    })

    it('goes with the principal when the principal is retired, so a record of it is not found after an upgrade', () => {
      const { dir } = fresh()
      seed(dir, JSON.stringify({ version: 1, kept: principals, read: principals }))
      const parts = opened(dir)
      expect(parts.hasKept('https://site0.example')).toBe(false)
      parts.retire('https://site0.example')
      const stored = JSON.parse(textOf(dir)) as { kept: string[], read: string[] }
      expect(stored.kept).not.toContain('https://site0.example')
      expect(stored.read).not.toContain('https://site0.example')
      expect(stored.kept).toHaveLength(MAX_KEEPING_TOTAL)
      expect(stored.kept).toContain('https://site1.example')
    })
  })

  it('writes a repeat once, since a set holds it once, whatever else is written', () => {
    const { dir } = fresh()
    seed(dir, `{"kept":["${SITE}","${SITE}"]}`)
    const parts = opened(dir)
    parts.noteRead(INTEGRATION)
    expect(JSON.parse(textOf(dir)).kept).toEqual([SITE])
    parts.retire(SITE)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(JSON.parse(textOf(dir)).kept).toEqual([])
  })

  it('writes its version first, keeps the members of the file it does not know, and reads a file with no version as version 1', () => {
    const { dir } = fresh()
    seed(dir, '{"generations":{},"future":{"n":1.0},"kept":[]}')
    const parts = opened(dir)
    parts.noteKept(SITE)
    expect(textOf(dir)).toBe(`{"version":1,"generations":{},"kept":["${SITE}"],"announced":[],"read":[],"future":{"n":1.0}}`)
    expect(opened(dir).hasKept(SITE)).toBe(true)
  })

  it('is forgotten with everything else by clear: what it cannot read, the members it does not know, and the stop, the partition salt it was made with being replaced', () => {
    const { dir } = fresh()
    seed(dir, `{"version":1,"later":{"n":1.0},"kept":[${FUTURE_PRINCIPAL}],"generations":{"${keyFor(SITE)}":${FUTURE_GENERATION}}}`)
    const parts = opened(dir)
    expect(() => parts.generationOf(SITE)).toThrow('cannot read')
    parts.noteKept(INTEGRATION)
    expect(textOf(dir)).toContain('"later":{"n":1.0}')
    expect(textOf(dir)).toContain(FUTURE_PRINCIPAL)
    parts.clear()
    expect(existsSync(fileOf(dir))).toBe(false)
    expect(parts.generationOf(SITE)).toBe(0)
    parts.noteKept(INTEGRATION)
    expect(JSON.parse(textOf(dir))).toEqual({ version: 1, generations: {}, kept: [INTEGRATION], announced: [], read: [] })
  })

  it('is said once in the log under the name of the store, and to a report as a count in fixed words', () => {
    const { dir } = fresh()
    seed(dir, `{"kept":[${FUTURE_PRINCIPAL},7]}`)
    const lines: string[] = []
    opened(dir, (line) => { lines.push(line) }).hasKept(SITE)
    expect(lines).toEqual([expect.stringMatching(/^\[code-partitions\] 2 records cannot be read by this build/)])
    expect(noted).toEqual([{ area: 'code-partitions', summary: 'The code partitions: 2 entries are kept as the file has them, because this build cannot read them.', code: 'kept-records', detail: 'code-partitions.json' }])
  })

  describe('in a file that cannot be used as a whole', () => {
    it.each([
      ['is not JSON', '{not json', 'unusable'],
      ['is no object', '[1,2]', 'unusable'],
      ['holds a list of generations', '{"generations":[],"kept":["https://a.example"]}', 'unusable'],
      ['holds no list of principals', '{"generations":{},"kept":"https://a.example"}', 'unusable'],
      ['is of another version', '{"version":2,"generations":{},"kept":["https://a.example"]}', 'other-version'],
      ['has a version that is no number', '{"version":"1","generations":{}}', 'other-version']
    ])('is copied beside itself when it %s, and stops code storage for every principal, with no generation reset to 0, until the clear', (_what, text, code) => {
      const { dir } = fresh()
      seed(dir, text)
      const parts = opened(dir)
      expect(() => parts.generationOf(SITE)).toThrow('code storage is stopped')
      expect(() => { parts.noteKept(SITE) }).toThrow('code storage is stopped')
      expect(() => { parts.retire(SITE) }).toThrow('code storage is stopped')
      expect(parts.stopped()).toBe(true)
      expect(parts.hasKept('https://a.example')).toBe(true)
      expect(parts.hasRead('https://a.example')).toBe(true)
      expect(parts.principalsOf('https://a.example')).toEqual(['https://a.example'])
      expect(readFileSync(`${fileOf(dir)}.corrupt`, 'utf8')).toBe(text)
      expect(textOf(dir)).toBe(text)
      expect(noted).toEqual([expect.objectContaining({ area: 'code-partitions', code, detail: 'code-partitions.json' })])
      parts.clear()
      expect(parts.generationOf(SITE)).toBe(0)
      parts.noteKept(SITE)
      expect(JSON.parse(textOf(dir))).toEqual({ version: 1, generations: {}, kept: [SITE], announced: [], read: [] })
    })

    it('stops code storage whether or not a copy could be made, and the file is not written over', () => {
      const { dir } = fresh()
      const text = '{not json'
      seed(dir, text)
      for (let n = 0; n < 64; n += 1) writeFileSync(`${fileOf(dir)}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
      const lines: string[] = []
      const parts = opened(dir, (line) => { lines.push(line) })
      expect(() => { parts.noteKept(SITE) }).toThrow('not written over')
      expect(() => { parts.retire(SITE) }).toThrow('code storage is stopped')
      expect(() => parts.generationOf(SITE)).toThrow('code storage is stopped')
      expect(textOf(dir)).toBe(text)
      expect(lines.every((line) => line.startsWith('[code-partitions]'))).toBe(true)
      expect(lines.join('\n')).toContain('no copy could be kept')
    })

    it('does not stop it when the file is missing, has no version, or has version 1', () => {
      const { dir } = fresh()
      expect(opened(dir).hasKept(SITE)).toBe(false)
      expect(opened(dir).stopped()).toBe(false)
      expect(opened(dir).generationOf(SITE)).toBe(0)
      expect(existsSync(`${fileOf(dir)}.corrupt`)).toBe(false)
      seed(dir, '{}')
      opened(dir).noteKept(SITE)
      expect(JSON.parse(textOf(dir)).version).toBe(1)
      seed(dir, '{"version":1,"generations":{}}')
      expect(opened(dir).generationOf(SITE)).toBe(0)
      expect(existsSync(`${fileOf(dir)}.corrupt`)).toBe(false)
      expect(noted).toEqual([])
    })
  })
})
