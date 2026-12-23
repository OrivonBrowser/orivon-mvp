// test:changed reads electron-builder.yml build/linux
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root } from '../../../electron.vite.config.js'

const config = readFileSync(resolve(root, 'electron-builder.yml'), 'utf8')
const deb = config.slice(config.indexOf('\ndeb:\n'), config.indexOf('\ntoolsets:'))

/** The entries of the list `key` of the deb section. */
function list (key: string): string[] {
  const block = new RegExp(`^  ${key}:\\n((?:    (?:-|#).*\\n)+)`, 'm').exec(deb)?.[1] ?? ''
  return block.split('\n').flatMap((line) => /^ {4}- (.+)$/.exec(line)?.[1] ?? [])
}

describe('the deb', () => {
  // electron-builder's own list lacks what Electron links beyond GTK and NSS; without them the installed program does
  // not start on a system that does not already have them.
  it('depends on every library the program links that a bare system may lack', () => {
    expect(list('depends')).toEqual(expect.arrayContaining(['libgtk-3-0', 'libnss3', 'libgbm1', 'libasound2t64 | libasound2']))
  })

  // The proxy's settings are read with the `gsettings` program; on a GNOME desktop where it is missing, no `.eth` page
  // opens (src/main/route/proxy-mirror).
  it('depends on the package that holds gsettings', () => {
    expect(list('depends')).toContain('libglib2.0-bin')
  })

  // The check electron-builder's script makes runs as root, who may make a user namespace where the person may not.
  it('makes the sandbox helper setuid root on every system, as Chromium browsers do', () => {
    expect(deb).toMatch(/^ {2}afterInstall: build\/linux\/after-install\.tpl$/m)
    const script = readFileSync(resolve(root, 'build/linux/after-install.tpl'), 'utf8')
    const lines = script.split('\n').filter((line) => !line.trimStart().startsWith('#'))
    expect(lines.filter((line) => line.includes('chrome-sandbox'))).toEqual(["chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true"])
  })
})
