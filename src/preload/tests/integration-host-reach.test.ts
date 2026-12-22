// The page host's preload is parsed by every page host, so it must not carry the component Worker's runtime.
// test:changed reads src/preload/ src/main/channels.ts src/main/integration-host/component-launch.ts src/integrations/ src/protocols/resolution/ src/broker/policy/ src/standards/ src/contracts/
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const preload = resolve(import.meta.dirname, '..')

/** Every module `entry` loads at run time: its static and dynamic imports, followed through this repository's files. A package is named and not followed. */
function reaches (entry: string): { files: Set<string>, packages: Set<string> } {
  const files = new Set<string>()
  const packages = new Set<string>()
  const visit = (file: string): void => {
    if (files.has(file)) return
    files.add(file)
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
    const follow = (specifier: ts.Node | undefined): void => {
      if (specifier === undefined || !ts.isStringLiteral(specifier)) return
      const name = specifier.text
      if (!name.startsWith('.')) { packages.add(name); return }
      const path = resolve(dirname(file), name.split('?')[0] ?? name)
      const found = [path.replace(/\.js$/, '.ts'), path].find((candidate) => existsSync(candidate))
      if (found === undefined) throw new Error(`${file} imports ${name}, which is not there`)
      if (found.endsWith('.ts')) visit(found)
      else files.add(found)
    }
    const walk = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly !== true) follow(node.moduleSpecifier)
      else if (ts.isExportDeclaration(node) && !node.isTypeOnly) follow(node.moduleSpecifier)
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) follow(node.arguments[0])
      ts.forEachChild(node, walk)
    }
    walk(source)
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
