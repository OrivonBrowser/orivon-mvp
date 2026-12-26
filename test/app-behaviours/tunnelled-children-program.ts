// Bundled as the website's /child.js: one of each thing a child process can send. What it answers says each was tried; where
// it went is counted at the servers.

import { connect } from 'net'
import type { ChildAsk, ChildTold } from './tunnelled-children-entry.js'

const outcome = async (work: () => Promise<string>): Promise<string> => { try { return await work() } catch (error) { return `failed: ${String(error)}` } }

const viaSocket = async ({ host, port }: ChildAsk): Promise<string> => await new Promise((resolve, reject) => {
  const socket = connect({ host, port })
  socket.once('connect', () => { socket.destroy(); resolve('open') })
  socket.once('error', reject)
})

const viaWebSocket = async ({ site }: ChildAsk): Promise<string> => await new Promise((resolve) => {
  const socket = new WebSocket(`${site.replace(/^http/, 'ws')}/socket`)
  socket.onopen = () => { socket.close(); resolve('open') }
  socket.onerror = () => { resolve('refused by the server') }
})

process.on('message', (message: unknown) => {
  const ask = message as ChildAsk
  void (async () => {
    const told: ChildTold = {
      fetch: await outcome(async () => await (await fetch(`${ask.site}/from-the-child`, { method: 'POST', body: 'sent by the child' })).text()),
      third: await outcome(async () => await (await fetch(ask.third)).text()),
      ungranted: await outcome(async () => String((await fetch(ask.ungranted)).status)),
      moved: await outcome(async () => await (await fetch(`${ask.site}/moved`)).text()),
      away: await outcome(async () => String((await fetch(`${ask.site}/away`)).status)),
      webSocket: await outcome(async () => await viaWebSocket(ask)),
      socket: await outcome(async () => await viaSocket(ask))
    }
    process.send?.(told)
  })()
})
process.send?.('ready')
