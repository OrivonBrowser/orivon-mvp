// /wasi.js of ./e2e-app-node-worker-runtime.test.ts: the calls a WASI 0.2 program's `bind` then `connect` make on the
// shim's `wasi:sockets` host, over the page's own `orivon.net`.
import { socketInterfaces } from 'orivon-shim/wasi-p2/sockets.js'
import type { Network } from 'orivon-shim/wasi-p2/sockets.js'
import type { TcpSocket } from 'orivon-shim/wasi-p2/tcp.js'
import type { OrivonNet } from '../../src/contracts/index.js'

async function connectFromBound (port: number, serverPort: number): Promise<unknown> {
  const host = socketInterfaces((window as unknown as { orivon: { net: OrivonNet } }).orivon.net)
  const network = (host['wasi:sockets/instance-network'] as { instanceNetwork: () => Network }).instanceNetwork()
  const create = host['wasi:sockets/tcp-create-socket'] as { createTcpSocket: (family: 'ipv4') => TcpSocket }
  const socket = create.createTcpSocket('ipv4')
  const at = (number: number): Parameters<TcpSocket['startBind']>[1] => ({ tag: 'ipv4', val: { port: number, address: [127, 0, 0, 1] } })
  try {
    socket.startBind(network, at(port))
    socket.finishBind()
    socket.startConnect(network, at(serverPort))
    await socket.subscribe().block()
    socket.finishConnect()
    return { localPort: socket.localAddress().val.port }
  } catch (error) {
    return { error: typeof error === 'string' ? error : (error as Error).message }
  } finally {
    socket[Symbol.dispose]()
  }
}

Object.assign(window, { wasi: { connectFromBound } })
