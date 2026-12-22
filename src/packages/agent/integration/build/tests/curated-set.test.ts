import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { curatedTexts } from '../../../../../../scripts/build/bundles/agent-build-data.js'
import { CURATED_SET, CURATED_SPECIFIERS, checkCurated } from '../curated-set.js'

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url))

describe('the curated set', () => {
  it('names each package once, with a reason, and the version that is installed', () => {
    expect(new Set(CURATED_SPECIFIERS).size).toBe(CURATED_SET.length)
    for (const each of CURATED_SET) {
      expect(each.why.length, each.specifier).toBeGreaterThan(20)
      const installed = JSON.parse(readFileSync(`${ROOT}node_modules/${each.package}/package.json`, 'utf8')) as { version: string }
      expect(installed.version, each.specifier).toBe(each.version)
    }
  })

  it('has files in node_modules that hash to their pins, and every one passes its check', async () => {
    const checked = await checkCurated(curatedTexts(ROOT))
    expect([...checked.failed]).toEqual([])
    expect([...checked.sources.keys()]).toEqual([...CURATED_SPECIFIERS])
  })
})

describe('the check of the set at load', () => {
  it('refuses a file whose text differs by one character, and leaves the others usable', async () => {
    const texts = curatedTexts(ROOT)
    const checked = await checkCurated({ ...texts, preact: `${texts.preact ?? ''} ` })
    expect([...checked.failed]).toEqual(['preact'])
    expect(checked.sources.has('preact')).toBe(false)
    expect(checked.sources.get('preact/hooks')).toBe(texts['preact/hooks'])
  })

  it('refuses a package whose file is missing, and one with an empty file', async () => {
    const texts = curatedTexts(ROOT)
    const { preact: _gone, ...without } = texts
    expect([...(await checkCurated(without)).failed]).toEqual(['preact'])
    expect([...(await checkCurated({ ...texts, 'preact/hooks': '' })).failed]).toEqual(['preact/hooks'])
  })

  it('refuses a file under a different package\'s name', async () => {
    const texts = curatedTexts(ROOT)
    const swapped = await checkCurated({ preact: texts['preact/hooks'] ?? '', 'preact/hooks': texts.preact ?? '' })
    expect([...swapped.failed].sort()).toEqual(['preact', 'preact/hooks'])
  })
})
