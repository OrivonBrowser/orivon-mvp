import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { describe, expect, it } from 'vitest'
import { licenceNotices, noteEmbeddedPackage } from '../bundles/licence-notices-plugin.js'
import { pageScript } from '../bundles/page-script.js'

// test:changed reads scripts/build/bundles/licence-notices-plugin.ts scripts/build/bundles/page-script.ts

/** A project folder holding one installed package with a licence file and an entry file that imports `imports`. */
function project (name: string, imports: string | undefined): { root: string, packageDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'orivon-embedded-notices-'))
  const packageDir = join(root, 'node_modules', name)
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name, version: '2.0.0', license: 'MIT', main: 'index.js' }))
  writeFileSync(join(packageDir, 'index.js'), 'module.exports = 1\n')
  writeFileSync(join(packageDir, 'LICENSE'), `${name} licence text`)
  // Every build's notices hold the shipped runtime's, read from the folder its pin is in.
  const runtime = join(root, 'resources', 'bare-runtime')
  mkdirSync(runtime, { recursive: true })
  writeFileSync(join(runtime, 'bare-runtime.json'), JSON.stringify({ version: '1.0.0', licence: { spdx: 'Apache-2.0', file: 'LICENSE' } }))
  writeFileSync(join(runtime, 'LICENSE'), 'the runtime licence text')
  writeFileSync(join(root, 'entry.js'), imports === undefined ? 'export const x = 1\n' : `import value from '${imports}'\nexport const x = value\n`)
  return { root, packageDir }
}

/** The notices file a build of the project's entry writes, as the renderer's build writes the real one. */
async function noticesOf (root: string): Promise<string> {
  await build({
    configFile: false,
    root,
    logLevel: 'silent',
    plugins: [licenceNotices(root, 'notices.txt')],
    build: { outDir: 'dist', lib: { entry: join(root, 'entry.js'), formats: ['es'], fileName: 'out' } }
  })
  return readFileSync(join(root, 'notices.txt'), 'utf8')
}

describe('the licence notices of what a build carries without loading it as a module', () => {
  it('lists a package a plugin read and embedded as text, once it is named', async () => {
    const { root, packageDir } = project('embedded-as-text', undefined)
    noteEmbeddedPackage(packageDir)
    const notices = await noticesOf(root)
    expect(notices).toContain('embedded-as-text@2.0.0 (licence: MIT)')
    expect(notices).toContain('embedded-as-text licence text')
  })

  it('lists the packages a page script bundles, since the main build embeds it as text', async () => {
    const { root } = project('bundled-into-a-page-script', 'bundled-into-a-page-script')
    expect(await pageScript(root, 'entry.js', 'page')).toContain('page')
    const notices = await noticesOf(project('unrelated', undefined).root)
    expect(notices).toContain('bundled-into-a-page-script@2.0.0 (licence: MIT)')
  })
})
