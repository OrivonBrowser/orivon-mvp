// test:changed reads src/main/browsing/ src/main/omnibox/ src/main/integrations/ src/integrations/ src/renderer/pages/settings/ src/renderer/pages/integrations/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, privilegedLines as privilegedLinesOf, sourcesUnder } from '../../../tests/privilege-scan.js'
import type { PrivilegeRule } from '../../../tests/privilege-scan.js'

/** What turns a typed search into an address and what lists the engines in a page: none of it may know which engine the browser comes with, so a file that deals with search engines may not mention a row being built in at all. */
const ADDRESS_BAR = ['src/main/browsing', 'src/main/omnibox', 'src/renderer/pages/settings']
/** What lists, keeps and migrates the person's choices about every row, or draws every row's page: it tells built-in rows from installed ones for many types, so only a line that does it for a search engine is refused. */
const EVERY_ROW = ['src/main/integrations', 'src/integrations', 'src/renderer/pages/integrations']

const NAMES_THE_ROW = /duckduckgo|startpage|brave search|search\.brave|ecosia|qwant|mojeek|\bbing\b|google|explore\.orivonstack|packages\/search|\bSEARCH_(?:ORIGIN|ROWS|PACKET)\b|orivon\.search|search\.orivon\.(?:invalid|eth)|builtin:search/i
const SPEAKS_OF_ENGINES = /'search'|\bSearchIntegration\b|\bsearchModeOf\b|\bOpenEngine\b|\bEngineSource\b/
const SEARCH: PrivilegeRule = { names: NAMES_THE_ROW, speaksOf: SPEAKS_OF_ENGINES, aboutType: /'search'/ }

/** The spell checker's dictionary comes from Google's server, and Settings says so: the server of a download, not a search engine. */
const DICTIONARY_HOST = 'downloaded from Google once per language'

const privilegedLines = (text: string, wholeFile = true): readonly string[] => privilegedLinesOf(text.replaceAll(DICTIONARY_HOST, ''), SEARCH, wholeFile)

describe('the built-in search engines hold no privilege', () => {
  it('are named by no file of the address bar, the engine list or the registry, and no file that deals with search engines branches on a row being built in', () => {
    const addressBar = ADDRESS_BAR.flatMap(sourcesUnder)
    const everyRow = EVERY_ROW.flatMap(sourcesUnder)
    expect(addressBar.length).toBeGreaterThan(80)
    expect(everyRow.length).toBeGreaterThan(80)
    expect(addressBar).toEqual(expect.arrayContaining(['src/main/browsing/search-engines.ts', 'src/main/omnibox/omnibox-window.ts', 'src/renderer/pages/settings/engines.ts']))
    expect(everyRow).toEqual(expect.arrayContaining(['src/main/integrations/seed-builtins.ts', 'src/renderer/pages/integrations/search-model.ts']))
    const offending = [
      ...addressBar.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8')).map((line) => `${path}: ${line.trim()}`)),
      ...everyRow.flatMap((path) => privilegedLines(readFileSync(join(ROOT, path), 'utf8'), false).map((line) => `${path}: ${line.trim()}`))
    ]
    expect(offending).toEqual([])
  })

  it('finds a file that names an engine by its row, its address or its name, and one that branches on a row being built in beside search engines', () => {
    expect(privilegedLines("const row = 'builtin:search-x'")).toHaveLength(1)
    expect(privilegedLines("const mine = 'https://duckduckgo.com/?q=%s'")).toHaveLength(1)
    expect(privilegedLines("const named = name === 'Brave Search'")).toHaveLength(1)
    expect(privilegedLines("import { SEARCH_ROWS } from '../../packages/search/main/index.js'")).toHaveLength(1)
    expect(privilegedLines("if (row.type === 'search' && row.builtIn) return true")).toHaveLength(1)
    expect(privilegedLines("const engines: OpenEngine[] = pick()\nif (entry.builtIn) skip()")).toEqual(['if (entry.builtIn) skip()'])
    expect(privilegedLines("const hide = entry.builtIn && entry.type === 'search'", false)).toHaveLength(1)
  })

  it('leaves the rows of the other types their own built-in rules, and a browser named beside the engines', () => {
    expect(privilegedLines('const rows = entries.filter((entry) => !entry.builtIn)')).toEqual([])
    expect(privilegedLines("if (entry.builtIn) hide()\nconst kind = 'search'", false)).toEqual([])
    expect(privilegedLines("const browsers = ['chrome', 'firefox', 'brave']")).toEqual([])
  })

  it('is named by no file of core: only the lines of the build\'s list of packets, which is in src/packages/, name it', () => {
    const list = readFileSync(join(ROOT, 'src/packages/preinstalled.ts'), 'utf8')
    expect(list.split('\n').filter((line) => NAMES_THE_ROW.test(line))).toEqual(["import { SEARCH_PACKET } from './search/main/index.js'", '  SEARCH_PACKET,'])
    const elsewhere = ['src/main', 'src/renderer', 'src/preload', 'src/shared', 'src/broker', 'src/integrations', 'src/protocols', 'src/loader', 'src/standards'].flatMap(sourcesUnder)
      .flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n').filter((line) => /orivon\.search|\bSEARCH_(?:ORIGIN|ROWS|PACKET)\b|builtin:search-|packages\/search/.test(line)).map((line) => `${path}: ${line.trim()}`))
    expect(elsewhere).toEqual([])
  })
})
