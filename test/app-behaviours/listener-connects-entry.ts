// Bundled against the shim by ./e2e-app-listener-connects-out.test.ts into a fixture page's script: a page that asks another program of this computer for
// something in each way a page can, before and after it opens a listener of its own. `location.search` names the program's port and one the app was not granted.

import http from 'http'

export interface Asked { readonly fetch: string, readonly xhr: string, readonly socket: string, readonly worker: string }
export interface ListenerConnectsResult { readonly before?: Asked, readonly listening?: Asked, readonly notGranted?: Asked, readonly image?: string, readonly error?: string }

const byFetch = async (url: string): Promise<string> => await fetch(url).then(async (answer) => await answer.text(), () => 'refused')

const byXhr = async (url: string): Promise<string> => await new Promise((resolve) => {
  const request = new XMLHttpRequest()
  request.onload = () => { resolve(request.responseText) }
  request.onerror = () => { resolve('refused') }
  request.open('GET', url)
  request.send()
})

const bySocket = async (url: string): Promise<string> => await new Promise((resolve) => {
  try {
    const socket = new WebSocket(url)
    socket.onopen = () => { resolve('open'); socket.close() }
    socket.onerror = () => { resolve('refused') }
  } catch {
    resolve('refused')
  }
})

const asImage = async (url: string): Promise<string> => await new Promise((resolve) => {
  const image = new Image()
  image.onload = () => { resolve('shown') }
  image.onerror = () => { resolve('refused') }
  image.src = url
})

/** A worker's own `fetch`, which the network stack makes itself. */
const byWorker = async (url: string): Promise<string> => await new Promise((resolve) => {
  const worker = new Worker('/worker.js')
  worker.onmessage = (event: MessageEvent<string>) => { resolve(event.data); worker.terminate() }
  worker.onerror = () => { resolve('no worker') }
  worker.postMessage(url)
})

async function ask (port: string): Promise<Asked> {
  const at = `127.0.0.1:${port}`
  navigator.sendBeacon(`http://${at}/beacon`, 'said')
  return { fetch: await byFetch(`http://${at}/fetch`), xhr: await byXhr(`http://${at}/xhr`), socket: await bySocket(`ws://${at}/socket`), worker: await byWorker(`http://${at}/worker`) }
}

async function run (): Promise<ListenerConnectsResult> {
  const query = new URLSearchParams(location.search)
  const granted = query.get('granted') ?? ''
  const before = await ask(granted)
  const server = http.createServer((_req, res) => { res.end('own') })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { before, listening: await ask(granted), notGranted: await ask(query.get('other') ?? ''), image: await asImage(`http://127.0.0.1:${granted}/a.gif`) }
}

;(globalThis as unknown as { listenerConnectsResult: Promise<ListenerConnectsResult> }).listenerConnectsResult =
  run().catch((error: unknown) => ({ error: String((error as Error)?.stack ?? error) }))
