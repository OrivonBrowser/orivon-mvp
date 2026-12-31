// test:changed reads electron-builder.yml build/linux
import { existsSync, readFileSync } from 'node:fs'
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

  // The browser updates itself through a root helper that only the .deb may install.
  it('packs the update helper, its key and its polkit action, and depends on what they run', () => {
    expect(list('depends')).toEqual(expect.arrayContaining(['pkexec | policykit-1', 'openssl']))
    expect(list('fpm')).toEqual([
      'build/linux/orivon-install-update=/opt/Orivon/resources/orivon-install-update',
      'build/update-signing-key.pub.pem=/opt/Orivon/resources/update-signing-key.pub.pem',
      'build/linux/com.orivonstack.orivon.update.policy=/usr/share/polkit-1/actions/com.orivonstack.orivon.update.policy'
    ])
    for (const entry of list('fpm')) expect(existsSync(resolve(root, entry.split('=')[0] as string))).toBe(true)
    const policy = readFileSync(resolve(root, 'build/linux/com.orivonstack.orivon.update.policy'), 'utf8')
    expect(policy).toContain('<allow_active>yes</allow_active>')
    expect(policy).toContain('<allow_inactive>no</allow_inactive>')
    expect(policy).toContain('<allow_any>no</allow_any>')
    expect(policy).toContain('>/opt/Orivon/resources/orivon-install-update</annotate>')
  })
})
