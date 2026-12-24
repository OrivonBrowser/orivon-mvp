// The main process of the Electron app e2e-app-electron-own-proxy.test.ts serves: it gives its session a proxy and
// asks main's `net.fetch` for an address, as an app with a proxy setting of its own does.

import { app, BrowserWindow, net, session } from 'electron'

const failure = (error: unknown): string => `failed: ${(error as Error).message}`

void app.whenReady().then(async () => {
  const main = new BrowserWindow({ width: 400, height: 300 })
  await main.loadFile('index.html')
  ;(window as unknown as { el: unknown }).el = {
    setProxy: async (proxyRules: string) => await session.defaultSession.setProxy({ proxyRules }),
    resolveProxy: async (url: string) => await session.defaultSession.resolveProxy(url),
    fetchFromMain: async (url: string) => await net.fetch(url).then(async (response) => await response.text(), failure)
  }
})
