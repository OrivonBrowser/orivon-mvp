// The control channel's method names: the closed set of operations a page may request over CONTROL_CHANNEL.
// Split out of ./ipc-validation.ts, which keeps the payload shapes and validators.

import { isBareControlMethod } from './bare-params.js'
import type { BareControlMethod } from './bare-params.js'

/**
 * The wired control operations. Anything else is 'invalid'.
 *
 * The `fs.dir*` nine (A195) are `DirectoryHandle`'s own method set
 * (`contracts/handles.ts`) reaching CONTROL_CHANNEL -- one case per member,
 * each carrying the picked folder's handle `id` the same way `fs.read`/
 * `fs.write`/... already carry a file's. `fs.dirOpen` is the one that does
 * NOT get a matching `fs.dir*` sibling of its own for what it returns: it
 * resolves a `FileHandle`, so every subsequent call against it is `fs.read`/
 * `fs.write`/`fs.fstat`/`fs.truncate`/`fs.sync`/`fs.close` -- fs.open's own
 * six, reused for free (A194's own transport/dispatch/fs.ts comment on why that is
 * the correct reuse, not a second mechanism). The `bare.*` five are `./bare-params.ts`'s.
 */
export type ControlMethod =
  | 'app.manifest' | 'app.grants' | 'app.requestGrant' | 'app.nextOpenUrl' | 'app.requestSchemeHandler' | 'app.isSchemeHandler' | 'app.clientId'
  | 'app.setProgress' | 'app.setBadge' | 'app.openDevTools' | 'fs.readFile' | 'fs.writeFile'
  | 'fs.mkdir' | 'fs.readdir' | 'fs.stat' | 'fs.rm' | 'fs.rename' | 'fs.rmdir' | 'fs.utimes' | 'fs.chmod'
  | 'fs.open' | 'fs.read' | 'fs.write' | 'fs.fstat' | 'fs.truncate' | 'fs.sync' | 'fs.close'
  | 'fs.userSelected'
  | 'fs.dirReaddir' | 'fs.dirStat' | 'fs.dirMkdir' | 'fs.dirRm' | 'fs.dirRename'
  | 'fs.dirReadFile' | 'fs.dirWriteFile' | 'fs.dirOpen' | 'fs.dirRmdir' | 'fs.dirWatch' | 'fs.watchNext'
  | 'id.publicKey' | 'id.sign'
  | 'net.connect' | 'net.connectSecure' | 'net.udpBind' | 'net.listen' | 'net.listenSecure' | 'net.close'
  | 'net.setNoDelay' | 'net.setKeepAlive' | 'net.lookup' | 'net.resolve' | 'net.localAddresses' | 'net.cancel'
  | 'net.udpJoinGroup' | 'net.udpLeaveGroup' | 'net.udpMulticastInterface' | 'net.udpMulticastLoopback'
  | 'fetch.open'
  | 'web.openContext' | 'web.evaluate' | 'web.close' | 'web.awaitClose' | 'web.setEmbedScript'
  | 'secrets.available' | 'secrets.encrypt' | 'secrets.decrypt'
  | 'trust.websiteScore' | 'trust.mark'
  | 'integrations.installed' | 'integrations.install'
  | 'use.request' | 'use.call' | 'use.stream' | 'use.next' | 'use.cancel'
  | 'pay.request' | 'pay.status'
  | 'door.request' | 'door.wait'
  | BareControlMethod

/**
 * The methods whose request may carry no budget of the page's (`NO_BUDGET`, ../../main/channels.ts): each waits for the person, for a wallet or for a program that is running, and the broker
 * ends it by what it knows. A question ends when the person answers it or the page leaves; a handle call ends at the deadline of its function, or, for a function
 * that has none, when its Account answers, the page withdraws it or its grant is taken back. A stream, a long poll, a dial, a file or a capability grant keeps
 * the bound it has.
 */
export function mayCarryNoBudget (method: string): boolean {
  return method === 'use.request' || method === 'use.call' || method === 'pay.request' ||
    method === 'door.request' ||
    // A host's reads of a program it runs, which last as long as the program does (`main/integration-host/native-bridge.ts`).
    method === 'native.read' || method === 'native.wait'
}

export function isControlMethod (method: string): method is ControlMethod {
  return method === 'app.manifest' || method === 'app.grants' || method === 'app.requestGrant' ||
    method === 'app.nextOpenUrl' || method === 'app.requestSchemeHandler' || method === 'app.isSchemeHandler' || method === 'app.clientId' ||
    method === 'app.setProgress' || method === 'app.setBadge' || method === 'app.openDevTools' ||
    method === 'fs.readFile' || method === 'fs.writeFile' ||
    method === 'fs.mkdir' || method === 'fs.readdir' || method === 'fs.stat' ||
    method === 'fs.rm' || method === 'fs.rename' || method === 'fs.rmdir' || method === 'fs.utimes' || method === 'fs.chmod' ||
    method === 'fs.open' || method === 'fs.read' || method === 'fs.write' ||
    method === 'fs.fstat' || method === 'fs.truncate' || method === 'fs.sync' || method === 'fs.close' ||
    method === 'fs.userSelected' ||
    method === 'fs.dirReaddir' || method === 'fs.dirStat' || method === 'fs.dirMkdir' ||
    method === 'fs.dirRm' || method === 'fs.dirRename' || method === 'fs.dirReadFile' ||
    method === 'fs.dirWriteFile' || method === 'fs.dirOpen' || method === 'fs.dirRmdir' ||
    method === 'fs.dirWatch' || method === 'fs.watchNext' ||
    method === 'id.publicKey' || method === 'id.sign' ||
    method === 'net.connect' || method === 'net.connectSecure' ||
    method === 'net.udpBind' || method === 'net.listen' || method === 'net.listenSecure' || method === 'net.close' ||
    method === 'net.setNoDelay' || method === 'net.setKeepAlive' ||
    method === 'net.lookup' || method === 'net.resolve' || method === 'net.localAddresses' || method === 'net.cancel' ||
    method === 'net.udpJoinGroup' || method === 'net.udpLeaveGroup' ||
    method === 'net.udpMulticastInterface' || method === 'net.udpMulticastLoopback' ||
    method === 'fetch.open' ||
    method === 'web.openContext' || method === 'web.evaluate' || method === 'web.close' || method === 'web.awaitClose' ||
    method === 'web.setEmbedScript' ||
    method === 'secrets.available' || method === 'secrets.encrypt' || method === 'secrets.decrypt' ||
    method === 'trust.websiteScore' || method === 'trust.mark' ||
    method === 'integrations.installed' || method === 'integrations.install' ||
    method === 'use.request' || method === 'use.call' || method === 'use.stream' || method === 'use.next' || method === 'use.cancel' ||
    method === 'pay.request' || method === 'pay.status' ||
    method === 'door.request' || method === 'door.wait' ||
    isBareControlMethod(method)
}
