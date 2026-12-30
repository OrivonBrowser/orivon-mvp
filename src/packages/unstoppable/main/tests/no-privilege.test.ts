// test:changed reads src/main/standards/ src/main/integrations/ src/main/preinstalled/ src/protocols/ src/main/route/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/**
 * The Unstoppable Domains row is an added copy of a package any person may remove: what decides, routes, answers and judges for every name resolver never knows it by name, nor by its origin. No file of core names it: the build's list of packets is in `src/packages/`.
 */
const FOLDERS = ['src/main/standards', 'src/main/integrations', 'src/main/preinstalled', 'src/protocols', 'src/main/route', 'src/main/launch', 'src/broker']

const NAMES_THE_ROW = /builtin:unstoppable|builtin-unstoppable|packages\/unstoppable|unstoppable\.orivon\.eth/
/** Rows of every type are built in for some reason (the ENS row among the name resolvers), so a row being built in is no sign of this one: only a name is. */
const NEVER = /(?!)/
const UNSTOPPABLE: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: NEVER, aboutType: NEVER }

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text, UNSTOPPABLE, wholeFile)

describe('the Unstoppable Domains packet\'s row holds no privilege', () => {
  it('is named by no file of core', () => {
    const files = FOLDERS.flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(300)
    expect(files).toEqual(expect.arrayContaining(['src/main/preinstalled/start.ts', 'src/protocols/name-router.ts', 'src/main/standards/standard-router.ts']))
    const offending = files.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is listed by the build\'s list of packets, through the package\'s door', () => {
    const listed = readFileSync(join(ROOT, 'src/packages/preinstalled.ts'), 'utf8')
    expect(listed).toContain("from './unstoppable/main/index.js'")
    expect(listed).toContain('UNSTOPPABLE_PACKET')
  })

  it('finds a line that names the row, and leaves a name resolver of another kind alone', () => {
    expect(privilegedLines("const row = 'builtin:unstoppable'", false)).toHaveLength(1)
    expect(privilegedLines("const address = 'unstoppable.orivon.eth'", false)).toHaveLength(1)
    expect(privilegedLines("const row = 'builtin:ens'", false)).toEqual([])
  })
})
