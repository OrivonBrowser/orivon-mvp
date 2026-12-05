import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { LoadChoicesStore, MAX_CHOICE_ORIGINS } from '../load-choices.js'

const dirs: string[] = []
function seeded (contents: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-load-kept-'))
  dirs.push(dir)
  writeFileSync(join(dir, 'f.json'), contents)
  return join(dir, 'f.json')
}
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const open = (file: string): LoadChoicesStore => new LoadChoicesStore(file, undefined, () => {})
const textOf = (file: string): string => readFileSync(file, 'utf8')
const SITE = 'https://pick.eth'
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'

/** The first two of the sites are the oldest in the file and fall past the room it has. */
const past = (first: string): string => {
  const sites = Array.from({ length: MAX_CHOICE_ORIGINS }, (_, index) => `"https://s${String(index + 2)}.eth":{"from":"https"}`)
  return `{"version":1,"sites":{${first},"https://s1.eth":{"from":"https"},${sites.join(',')}}}`
}

describe('the confirmations of a site the file keeps because it is past the room', () => {
  it('are taken out of the entry alone: its source and its cross-check stay, and so does the check across sources after a restart', async () => {
    const file = seeded(past(`"https://s0.eth":{"from":"${SWARM_ROW}","crossCheck":true,"confirmedGrants":["https k","<new> b"],"mode":3}`))
    const store = open(file)
    expect(store.get('https://s0.eth')).toEqual({ crossCheck: false })
    store.forgetConfirmedGrants('https://s0.eth')
    await store.flush()
    const text = textOf(file)
    expect(text).toContain(`"https://s0.eth":{"from":"${SWARM_ROW}","crossCheck":true,"mode":3}`)
    expect(text).not.toContain('confirmedGrants')
    store.forgetConfirmedGrants('https://s0.eth')
    await store.flush()
    expect(textOf(file)).toBe(text)
    expect(open(file).get('https://s0.eth')).toEqual({ crossCheck: false })
  })

  it('take the entry with them when nothing else is left of it, and the rest of the file stays', async () => {
    const file = seeded(past('"https://s0.eth":{"confirmedGrants":["https k","<new> b"]}'))
    const store = open(file)
    store.forgetConfirmedGrants('https://s0.eth')
    await store.flush()
    expect(textOf(file)).not.toContain('https://s0.eth')
    expect(textOf(file)).toContain('"https://s1.eth":{"from":"https"}')
  })
})

describe('an entry for a site that this build cannot read at all', () => {
  it('is kept whole when only the confirmations are forgotten, since it cannot be told apart from the rest of it, and the store says so', async () => {
    const entry = `"https://odd.eth":"from=${SWARM_ROW};crossCheck;confirmed=k"`
    const file = seeded(`{"version":1,"sites":{${entry},"${SITE}":{"from":"https","confirmedGrants":["https k"]}}}`)
    const store = open(file)
    store.forgetConfirmedGrants('https://odd.eth')
    store.forgetConfirmedGrants(SITE)
    await store.flush()
    expect(textOf(file)).toContain(entry)
    expect(textOf(file)).not.toContain('"https k"')
    expect(noted.filter((each) => each.code === 'grants-kept')).toHaveLength(1)
    expect(noted.find((each) => each.code === 'grants-kept')?.summary).toContain('cannot tell what it holds apart')
    store.forget('https://odd.eth')
    await store.flush()
    expect(textOf(file)).not.toContain('odd.eth')
  })
})

describe('members of an entry that a newer build named for grants', () => {
  const entry = `"${SITE}":{"from":"https","grantsV2":[1,2],"fromV2":{"n":1}}`

  it('go with the confirmations, and no other member does', async () => {
    const file = seeded(`{"version":1,"sites":{${entry}}}`)
    const store = open(file)
    store.forgetConfirmedGrants(SITE)
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"https","fromV2":{"n":1}}}}`)
  })

  it('are not taken for a key of the choice that happens to be spelled with the word, which stays', async () => {
    const file = seeded(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheckConfirmed":true,"grantsV2":[1]}}}`)
    const store = open(file)
    store.forgetConfirmedGrants(SITE)
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"https","crossCheckConfirmed":true}}}`)
  })

  it('stay when the source and the cross-check are forgotten, which are not about grants', async () => {
    const file = seeded(`{"version":1,"sites":{${entry}}}`)
    const store = open(file)
    store.forget(SITE)
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"grantsV2":[1,2]}}}`)
  })

  it('stay when the person chooses a source anew, and the members about the choice are replaced', async () => {
    const file = seeded(`{"version":1,"sites":{${entry}}}`)
    const store = open(file)
    store.setFrom(SITE, SWARM_ROW)
    await store.flush()
    expect(textOf(file)).toBe(`{"version":1,"sites":{"${SITE}":{"from":"${SWARM_ROW}","grantsV2":[1,2]}}}`)
  })
})

describe('a choice the store refused', () => {
  it('says why, in words for the person, for a file left as it is and for an entry it cannot read, and says nothing for a site it would take', () => {
    const file = seeded(`{"version":1,"sites":{"https://num.eth":5}}`)
    const store = open(file)
    expect(store.refusalOf('https://num.eth')).toContain('holds an entry for this site that this version of Orivon cannot read')
    expect(store.refusalOf(SITE)).toBeUndefined()
    const blocked = open(seeded('{"version":7}'))
    expect(blocked.refusalOf(SITE)).toContain('cannot be changed safely')
  })
})
