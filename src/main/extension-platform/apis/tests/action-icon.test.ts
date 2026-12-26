// The pictures of the buttons: which one is served, and that no path leaves the extension's folder.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { A, extensionOf, rig } from './action-fixtures.js'
import { bySize, fileInExtension } from '../action-icon.js'

vi.mock('electron', async () => {
  const { readFileSync } = await import('node:fs')
  const image = (text: string): unknown => ({ isEmpty: () => text === '', toPNG: () => Buffer.from(text) })
  return {
    Menu: {},
    session: {},
    nativeImage: {
      createFromPath: (file: string) => image(readFileSync(file, 'utf8')),
      createFromDataURL: (url: string) => image(url.slice(url.indexOf(',') + 1))
    }
  }
})
vi.mock('../../popup/popup.js', async () => ({ createPopup: (await import('./action-fake-popup.js')).fakeCreatePopup }))

const base = mkdtempSync(join(tmpdir(), 'action-icon-'))
const root = join(base, 'extension')
mkdirSync(join(root, 'icons'), { recursive: true })
for (const size of ['16', '48', '128']) writeFileSync(join(root, 'icons', `${size}.png`), `png${size}`)
writeFileSync(join(root, 'bad.png'), '')
writeFileSync(join(base, 'secret.png'), 'secret')
symlinkSync(join(base, 'secret.png'), join(root, 'link.png'))
afterAll(() => { rmSync(base, { recursive: true, force: true }) })

const MAP = { 16: 'icons/16.png', 48: 'icons/48.png', 128: 'icons/128.png' }

function make (manifest: Record<string, unknown> = { action: { default_icon: MAP } }): any {
  return rig({ extensions: [{ ...extensionOf(A, manifest), path: root }] })
}

async function icon (r: any, path = `${A}/32/1`, query = ''): Promise<[number, string]> {
  const response: Response = await r.actions.icon(new URL(`crx://extension-icon/${path}${query}`))
  return [response.status, await response.text()]
}

describe('the icon of a button', () => {
  it('is the manifest\'s, at the size asked for, else the icons list', async () => {
    const r = make()
    expect(await icon(r)).toEqual([200, 'png48'])
    expect(await icon(r, `${A}/32/2`)).toEqual([200, 'png48'])
    expect(await icon(r, `${A}/16/0`)).toEqual([200, 'png16'])
    expect(await icon(make({ icons: MAP }), `${A}/128/1`)).toEqual([200, 'png128'])
  })

  it("is the tab's own when one was set, else the general one, and the toolbar is told when", async () => {
    const r = make()
    r.call('setIcon', { imageData: { 16: 'data:image/png;base64,general', 32: 'data:image/png;base64,general32' } })
    r.call('setIcon', { tabId: 7, path: 'icons/128.png' })
    expect(await icon(r, `${A}/32/1`, '?tabId=7')).toEqual([200, 'png128'])
    expect(await icon(r, `${A}/32/1`, '?tabId=8')).toEqual([200, 'general32'])
    expect(await icon(r, `${A}/32/1`, '?tabId=-1')).toEqual([200, 'general32'])
    const first = r.toolbarCall('state').actions[0]
    r.call('setIcon', { path: 'icons/16.png' })
    expect(r.toolbarCall('state').actions[0].iconModified).toBeGreaterThan(first.iconModified)
    expect(first.tabs[7].iconModified).toBeGreaterThan(0)
    expect(JSON.stringify(first)).not.toContain('data:')
  })

  it('falls back to the general one for a tab whose icon was taken away, and to the manifest\'s', async () => {
    const r = make()
    r.call('setIcon', { tabId: 7, path: 'icons/128.png' })
    r.call('setIcon', { tabId: 7, path: '' })
    expect(await icon(r, `${A}/32/1`, '?tabId=7')).toEqual([200, 'png48'])
    expect(r.toolbarCall('state').actions[0].tabs[7]).toEqual({})
  })

  it('is 400 for another host, an extension that is not loaded, no icon or a picture that cannot be read', async () => {
    const r = make()
    const other: Response = await r.actions.icon(new URL(`crx://other-host/${A}/32/1`))
    expect(other.status).toBe(400)
    expect(await icon(r, `${'c'.repeat(32)}/32/1`)).toEqual([400, ''])
    expect((await icon(make({ action: {} })))[0]).toBe(400)
    expect((await icon(make({ action: { default_icon: 'bad.png' } })))[0]).toBe(400)
    expect((await icon(make({ action: { default_icon: 'absent.png' } })))[0]).toBe(400)
  })

  it('never reads outside the extension\'s folder', async () => {
    for (const path of ['../secret.png', '/../../secret.png', 'icons/..\\..\\secret.png', 'link.png', join(base, 'secret.png'), `chrome-extension://${A}/%2e%2e/secret.png`]) {
      expect(fileInExtension(root, A, path)).toBeUndefined()
      const r = make()
      r.call('setIcon', { path })
      expect((await icon(r))[0]).toBe(400)
    }
    expect(fileInExtension(root, A, '/icons/16.png')).toBeDefined()
    expect(fileInExtension(root, A, `chrome-extension://${A}/icons/16.png`)).toBeDefined()
  })

  it('tries the nearest size at or above the one asked first, then smaller ones', () => {
    expect(bySize({ 16: 'a', 32: 'b', 64: 'c' }, 32)).toEqual(['b', 'c', 'a'])
    expect(bySize({ 16: 'a', 32: 'b', 64: 'c' }, 48)).toEqual(['c', 'b', 'a'])
    expect(bySize({ 16: 'a', 19: 'b' }, 32)).toEqual(['b', 'a'])
    expect(bySize({ 0: 'only' }, 32)).toEqual(['only'])
  })
})
