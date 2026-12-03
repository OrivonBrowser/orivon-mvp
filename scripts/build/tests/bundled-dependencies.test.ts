// test:changed reads package.json electron.vite.config.ts
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import config, { root } from '../../../electron.vite.config.js'
import { installedPackage } from '../bundles/licence-notices-plugin.js'
import { buildAliasEntries, shimRoot } from '../shim-package.js'

interface Manifest {
  readonly dependencies?: Record<string, string>
  readonly devDependencies?: Record<string, string>
}

const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as Manifest

describe('a package carries no node_modules', () => {
  it('bundles every dependency of the main process into its entries', () => {
    expect(config.main?.build?.externalizeDeps).toBe(false)
  })

  it('lists no production dependency, since electron-builder would copy it into app.asar', () => {
    expect(Object.keys(manifest.dependencies ?? {}), 'a library the main process or a page imports is bundled: put it in devDependencies').toEqual([])
  })

  it('installs the Node shim, and every package it stands on', () => {
    expect(manifest.devDependencies?.['@orivon/shim'], 'the shim is a devDependency, which the build bundles').toBeDefined()
    const shim = JSON.parse(readFileSync(resolve(shimRoot, 'package.json'), 'utf8')) as Manifest
    const named = Object.keys(shim.dependencies ?? {})
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) expect(installedPackage(name, shimRoot), `${name}, a dependency of @orivon/shim`).toBeDefined()
  })

  it('holds, at the top of node_modules, each package the page build aliases a Node module to', () => {
    // The renderer resolves the bare name from this repository, where npm hoists the shim's dependencies.
    for (const { implementation, kind } of buildAliasEntries()) {
      if (kind === 'package') expect(existsSync(join(root, 'node_modules', implementation, 'package.json')), implementation).toBe(true)
    }
  })
})
