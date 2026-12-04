// test:changed reads src/trust/ src/main/browsing/ src/main/integrations/ src/integrations/ src/main/preinstalled/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/** What judges a page and mixes the providers' answers: none of it may know which provider a package gives the browser, so a file that deals with Web3 Score providers may not mention a row being built in at all. */
const JUDGING = ['src/trust', 'src/main/browsing']
/** What lists, keeps and migrates the person's choices about every row: it tells built-in rows from installed ones for many types, so only a line that does it for a Web3 Score provider is refused. */
const REGISTRY = ['src/main/integrations']
/** The rest of core that decides things about integrations, pages or the broker: it may not name the package at all. */
const CORE = ['src/main', 'src/integrations', 'src/loader', 'src/broker', 'src/trust', 'src/contracts', 'src/shared']
/** The build's list of the packages it pre-installs: the one file that names the package, and it is no file of core. */
const THE_LIST = 'src/packages/preinstalled.ts'
/** Reading every source file of core takes seconds on a machine under load. */
const WALK_TIMEOUT_MS = 30_000

const NAMES_THE_ROW = /attila|packages\/attila/i
const SPEAKS_OF_SCORE_ROWS = /'web3-score'|\bWEB3_SCORE|\bScoreSource\b|\bscoreSourcesOf\b/
const NEVER = /(?!)/
const PROVIDER: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: SPEAKS_OF_SCORE_ROWS, aboutType: /web3-score/ }
const NAME_ONLY: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, PROVIDER, wholeFile)

describe('the Web3 Score provider the Attila package adds holds no privilege', () => {
  it('is named by no file of judging, mixing or the registry, and no file that deals with Web3 Score providers branches on a row being built in', () => {
    const judging = JUDGING.flatMap(sourcesUnder)
    const registry = REGISTRY.flatMap(sourcesUnder)
    expect(judging.length).toBeGreaterThan(60)
    expect(registry.length).toBeGreaterThan(60)
    expect(judging).toEqual(expect.arrayContaining(['src/trust/provider-name.ts', 'src/main/browsing/mixed-score-client.ts']))
    expect(registry).toEqual(expect.arrayContaining(['src/main/integrations/migrate-score-provider.ts', 'src/main/integrations/builtins/scores.ts']))
    const offending = [
      ...judging.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`)),
      ...registry.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    ]
    expect(offending).toEqual([])
  })

  it('is named by no file of core, and listed by the build\'s list of packets through the package\'s door', () => {
    const naming = CORE.flatMap(sourcesUnder).filter((path) => privilegedLinesOf(readFileSync(join(ROOT, path), 'utf8'), NAME_ONLY).length > 0)
    expect(naming).toEqual([])
    const listed = readFileSync(join(ROOT, THE_LIST), 'utf8')
    expect(listed).toContain("from './attila/main/index.js'")
    expect(listed).toContain('ATTILA_PACKET')
  }, WALK_TIMEOUT_MS)

  it('finds a file that names the package by its id, its address or its name, and one that branches on a row being built in beside score rows', () => {
    expect(privilegedLines("const row = 'builtin:attila'")).toHaveLength(1)
    expect(privilegedLines("const mine = 'ipfs://attila.orivonstack.eth/score'")).toHaveLength(1)
    expect(privilegedLines("const named = name === 'Attila'")).toHaveLength(1)
    expect(privilegedLines("import { ATTILA_PACKET } from '../../packages/attila/main/index.js'")).toHaveLength(1)
    expect(privilegedLines("if (row.type === 'web3-score' && row.builtIn) return true")).toHaveLength(1)
    expect(privilegedLines('const source: ScoreSource = pick()\nif (entry.builtIn) skip()')).toEqual(['if (entry.builtIn) skip()'])
    expect(privilegedLines("const hide = entry.builtIn && entry.type === 'web3-score'", false)).toHaveLength(1)
  })

  it('leaves the rows of the other types their own built-in rules', () => {
    expect(privilegedLines('const rows = entries.filter((entry) => !entry.builtIn)')).toEqual([])
    expect(privilegedLines("if (entry.builtIn) hide()\nconst kind = 'web3-score'", false)).toEqual([])
  })
})
