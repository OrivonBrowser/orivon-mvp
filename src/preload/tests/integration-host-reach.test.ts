// The page host's preload is parsed by every page host, so it must not carry the component Worker's runtime.
// test:changed reads src/preload/ src/main/channels.ts src/main/integration-host/component-launch.ts src/integrations/ src/protocols/resolution/ src/broker/policy/ src/standards/ src/contracts/
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const preload = resolve(import.meta.dirname, '..')

/** An `import` or `export ... from` the build keeps (a type-only statement is erased), or a dynamic `import()`. */
const IMPORT = /^(?:import|export)\s+(?!type\s)(?:[^'"`;]*?\s+from\s+)?(['"])([^'"\n]+)\1|\bimport\s*\(\s*(['"])([^'"\n]+)\3\s*\)/gm

/** Every module `entry` loads at run time, followed through this repository's files. A package is named and not followed. */
function reaches (entry: string): { files: Set<string>, packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (file: string): void => {
    if (files.has(file)) return
    files.add(file)
    // Block comments go first, so that an `import()` a comment's type names is not followed.
    for (const match of readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(IMPORT)) {
      const name = match[2] ?? match[4] ?? ''
      if (!name.startsWith('.')) { packages.add(name); continue }
      const path = resolve(dirname(file), name.split('?')[0] ?? name)
      const found = [path.replace(/\.js$/, '.ts'), path].find((candidate) => existsSync(candidate))
      if (found === undefined) throw new Error(`${file} imports ${name}, which is not there`)
      if (found.endsWith('.ts')) visit(found)
      else files.add(found)
    }
  }
  visit(entry)
  return { files, packages }
}

const shimOf = (entry: string): string[] => [...reaches(join(preload, entry)).packages].filter((name) => name.startsWith('@orivon/shim')).sort()

describe('what the two preloads of an integration host carry', () => {
  it('a page host\'s preload reaches no part of the component runtime', () => {
    expect(shimOf('integration-host.ts')).toEqual([])
    expect(reaches(join(preload, 'integration-host.ts')).files).not.toContain(join(preload, 'integration-host-component.ts'))
  })

  it('a component host\'s preload does, so the walk that cleared the page half sees it', () => {
    expect(shimOf('integration-component-host.ts')).toContain('@orivon/shim/worker/launch.js')
  })
})
