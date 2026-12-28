// A name may point at one file and no folder. A picture, a video or a text is then served as what its first bytes show, so
// the tab shows it instead of saving an unnamed download. Driven through the test seam's gateway: nothing leaves the machine.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'

// 8x8 pixels.
const GIF = Buffer.from('R0lGODlhCAAIAPcfMQAAACQAAEgAAGwAAJAAALQAANgAAPwAAAAkACQkAEgkAGwkAJAkALQkANgkAPwkAABIACRIAEhIAGxIAJBIALRIANhIAPxIAABsACRsAEhsAGxsAJBsALRsANhsAPxsAACQACSQAEiQAGyQAJCQALSQANiQAPyQAAC0ACS0AEi0AGy0AJC0ALS0ANi0APy0AADYACTYAEjYAGzYAJDYALTYANjYAPzYAAD8ACT8AEj8AGz8AJD8ALT8ANj8APz8AAAAVSQAVUgAVWwAVZAAVbQAVdgAVfwAVQAkVSQkVUgkVWwkVZAkVbQkVdgkVfwkVQBIVSRIVUhIVWxIVZBIVbRIVdhIVfxIVQBsVSRsVUhsVWxsVZBsVbRsVdhsVfxsVQCQVSSQVUiQVWyQVZCQVbSQVdiQVfyQVQC0VSS0VUi0VWy0VZC0VbS0Vdi0Vfy0VQDYVSTYVUjYVWzYVZDYVbTYVdjYVfzYVQD8VST8VUj8VWz8VZD8VbT8Vdj8Vfz8VQAAqiQAqkgAqmwAqpAAqrQAqtgAqvwAqgAkqiQkqkgkqmwkqpAkqrQkqtgkqvwkqgBIqiRIqkhIqmxIqpBIqrRIqthIqvxIqgBsqiRsqkhsqmxsqpBsqrRsqthsqvxsqgCQqiSQqkiQqmyQqpCQqrSQqtiQqvyQqgC0qiS0qki0qmy0qpC0qrS0qti0qvy0qgDYqiTYqkjYqmzYqpDYqrTYqtjYqvzYqgD8qiT8qkj8qmz8qpD8qrT8qtj8qvz8qgAA/yQA/0gA/2wA/5AA/7QA/9gA//wA/wAk/yQk/0gk/2wk/5Ak/7Qk/9gk//wk/wBI/yRI/0hI/2xI/5BI/7RI/9hI//xI/wBs/yRs/0hs/2xs/5Bs/7Rs/9hs//xs/wCQ/ySQ/0iQ/2yQ/5CQ/7SQ/9iQ//yQ/wC0/yS0/0i0/2y0/5C0/7S0/9i0//y0/wDY/yTY/0jY/2zY/5DY/7TY/9jY//zY/wD8/yT8/0j8/2z8/5D8/7T8/9j8//z8/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQEBAAfACwAAAAACAAIAAAINQABHMDxA9gxfP8EHgP2A8eBhPgWNjwAAEBEhg4rXpyoUWLGAzd44MEHjdihAy924CA57FhAADs=', 'base64')
// 32x32 pixels, VP8, four seconds, a key frame each second.
const WEBM = Buffer.from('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', 'base64')
/** Plain text, with a letter that is two bytes in UTF-8. */
const NOTE = 'just words, a caf\u00e9 and <script>document.title = "ran"</script>\n'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:single-file-root-opens] shows a root that is one picture, one video or one text file, and saves nothing', async () => {
  await runPhase('ipfs-single-file', async (check) => {
    const gateway = await startNamedGateway({ picture: GIF, film: WEBM, note: Buffer.from(NOTE) })
    const picture = gateway.roots['picture']!
    const film = gateway.roots['film']!
    const note = gateway.roots['note']!
    const downloads = await mkdtemp(join(tmpdir(), 'orivon-single-file-'))
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query` }
      })
      const running = app
      // Every download is noted and cancelled, in the sessions there are and in any made later.
      await running.evaluate(({ app: electronApp, session }, dir) => {
        electronApp.setPath('downloads', dir)
        const saved: string[] = []
        ;(globalThis as { __savedDownloads?: string[] }).__savedDownloads = saved
        const watch = (of: Electron.Session): void => { of.prependListener('will-download', (event, item) => { saved.push(item.getURL()); event.preventDefault() }) }
        watch(session.defaultSession)
        electronApp.on('session-created', watch)
      }, downloads)
      const saved = async (): Promise<string[]> => await running.evaluate(() => (globalThis as { __savedDownloads?: string[] }).__savedDownloads ?? [])
      const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      if (!listening) throw new Error('the verifier host never reported listening')
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      /** The tab's page once it is on `cid`, after it has shown the file or saved it instead. */
      const open = async (cid: string, shows: string): Promise<import('playwright').Page> => {
        await clickAddressBarRetrying(chrome, `ipfs://${cid}`)
        const tab = (): import('playwright').Page | undefined => running.windows().find((w) => w.url().startsWith(`https://${cid}.ipfs.orivon/`))
        const shown = await waitFor(async () => (await saved()).length > 0 || await tab()?.evaluate((js) => Boolean((0, eval)(js)), shows).catch(() => false) === true, 30_000)
        expect(await saved()).toEqual([])
        expect(shown).toBe(true)
        const loaded = await waitForTab(chrome, { address: `ipfs://${cid}/` })
        check(`the tab is on the address (${JSON.stringify(loaded.info)})`, loaded.ok)
        return tab()!
      }

      // Text that holds a script is shown as it is written, and the script does not run.
      const text = await open(note, "document.body?.innerText.includes('just words') === true")
      expect(await text.evaluate(() => [document.contentType, document.characterSet, document.body.innerText.trim(), document.scripts.length])).toEqual(['text/plain', 'UTF-8', NOTE.trim(), 0])

      const image = await open(picture, "document.querySelector('img')?.naturalWidth === 8")
      expect(await image.evaluate(() => document.contentType)).toBe('image/gif')

      const video = await open(film, "document.querySelector('video')?.videoWidth === 32")
      expect(await video.evaluate(() => document.contentType)).toBe('video/webm')
      await video.evaluate(() => { document.querySelector('video')!.currentTime = 3 })
      const sought = await waitFor(async () => await video.evaluate(() => { const v = document.querySelector('video')!; return !v.seeking && v.currentTime >= 3 }), 15_000)
      check('the video seeks', sought)
      expect(sought).toBe(true)
      const part = await video.evaluate(async () => {
        const answer = await fetch(location.href, { headers: { range: 'bytes=100-103' } })
        return { status: answer.status, range: answer.headers.get('content-range'), type: answer.headers.get('content-type'), bytes: Array.from(new Uint8Array(await answer.arrayBuffer())) }
      })
      expect(part).toEqual({ status: 206, range: `bytes 100-103/${String(WEBM.length)}`, type: 'video/webm', bytes: Array.from(WEBM.subarray(100, 104)) })
      expect(await saved()).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
      await rm(downloads, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
