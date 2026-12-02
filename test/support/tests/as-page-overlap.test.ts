// `asPage` run twice at once against one fixture server, as a spec does when a library polls over the page while the spec asks for a read of its own: each call is
// handed the script it served, not the one served after it. The page is a stand-in that fetches the script a call added to it only when the network gets to it, after
// both calls have served theirs, which is the order a loaded machine produces and the one a single slot per server cannot answer.
import { createContext, runInContext } from 'node:vm'
import type { Page } from 'playwright'
import { afterEach, expect, it } from 'vitest'
import { startAppServer } from '../../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../../app-behaviours/app-behaviour-support.js'
import { asPage } from '../e2e-helpers.js'

const PATH = '/__as-page-script.js'
/** How long the stand-in waits for a call's script to have run: a call whose script was swapped for another's never sees its marker. */
const SCRIPT_WAIT_MS = 1500

let server: AppServer | undefined
afterEach(async () => {
  await server?.close()
  server = undefined
})

/** A page that keeps the script elements it is told to add and runs each one when `runScripts` is called, as a browser does once its fetch returns. */
function slowPage (): { readonly view: Page, readonly runScripts: () => Promise<void> } {
  const window: Record<string, unknown> = {}
  const context = createContext({ window, console })
  const added: string[] = []
  const view = {
    evaluate: async (_fn: unknown, argument: { url: string, marker: string } | string): Promise<unknown> => {
      if (typeof argument === 'string') return window[argument]
      added.push(`${argument.url}${argument.url.includes('?') ? '&' : '?'}asPage=${encodeURIComponent(argument.marker)}`)
      return undefined
    },
    waitForFunction: async (_fn: unknown, marker: string): Promise<void> => {
      const until = Date.now() + SCRIPT_WAIT_MS
      while (window[marker] === undefined) {
        if (Date.now() > until) throw new Error(`the script of ${marker} never ran`)
        await new Promise((resolve) => { setTimeout(resolve, 5) })
      }
    }
  } as unknown as Page
  return {
    view,
    runScripts: async () => {
      for (const url of added.splice(0)) {
        const body = await (await fetch(url)).text()
        runInContext(body, context)
      }
    }
  }
}

it('hands each of two overlapping calls the script it served', async () => {
  server = await startAppServer()
  const page = slowPage()
  const url = `${server.origin}${PATH}`
  const first = asPage(page.view, server.setAsPageScript, url, () => 'first')
  const second = asPage(page.view, server.setAsPageScript, url, () => 'second')
  await page.runScripts()
  expect(await Promise.all([first, second])).toEqual(['first', 'second'])
})

it('hands a request that names no call the latest script, and a call it has no script for too', async () => {
  server = await startAppServer()
  server.setAsPageScript('window.latest = 1')
  expect(await (await fetch(`${server.origin}${PATH}`)).text()).toBe('window.latest = 1')
  expect(await (await fetch(`${server.origin}${PATH}?asPage=__orivonAsPage404`)).text()).toBe('window.latest = 1')
})
