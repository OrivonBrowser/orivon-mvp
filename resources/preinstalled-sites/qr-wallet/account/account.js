// ACCOUNT_0_1 for the QR Wallet, over the paired devices in a store. Everything a wallet asks about identity (the accounts and their public
// keys) is answered from storage, at once and with no device: the browser reads the list every few seconds and gives the first read
// only a moment. Signing is `operate` (one request) and `operateMany` (several, all or none), where a signing module plugs in, and until one
// does they are refused. Ciphers are not served.

import { keyAt } from './keys.js'

export const TYPE = 'qr-signer'

const refused = (reason) => ({ ok: false, reason })

/**
 * @typedef {object} QrAccountProtocol the functions of ACCOUNT_0_1 as the host runtime calls them: the call's context, then the arguments
 * @property {() => string[]} accountTypes
 * @property {() => object[]} accountList
 * @property {(context: object, accountId: unknown, request: unknown) => object} accountGetKey
 * @property {(context: object, accountId: unknown, request: unknown) => Promise<object>} accountOperate
 * @property {(context: object, accountId: unknown, requests: unknown) => Promise<object>} accountOperateMany
 * @property {(context: object, accountId: unknown, request: unknown) => object} accountCipher
 */

/**
 * @param {{ store: ReturnType<typeof import('./store.js').accountStore>, operate?: ((context: object, account: object, request: object) => Promise<object> | object) & { many?: (context: object, account: object, requests: object[]) => Promise<object> | object }, operateMany?: (context: object, account: object, requests: object[]) => Promise<object> | object }} deps
 * `operate` answers `accountOperate` for an account that exists, or leaves it `unsupported`. `operateMany` answers `accountOperateMany` the
 * same way and is, unless given, the `many` that `operate` carries (`createOperate`'s).
 * @returns {{ protocol: QrAccountProtocol }}
 */
export function createQrAccount ({ store, operate, operateMany = operate?.many }) {
  const found = (accountId) => (typeof accountId === 'string' ? store.account(accountId) : undefined)

  return {
    protocol: {
      accountTypes: () => [TYPE],
      accountList: () => store.accounts().map((account) => ({ id: account.id, type: TYPE, label: account.label, createdAt: account.createdAt, backedUp: true, state: 'ready' })),
      accountGetKey: (_context, accountId, request) => {
        const account = found(accountId)
        if (account === undefined) return refused('unknown-account')
        const key = keyAt(account, request?.scheme, request?.path)
        return key.ok ? { ok: true, publicKey: key.publicKey } : refused(key.reason)
      },
      accountOperate: async (context, accountId, request) => {
        const account = found(accountId)
        if (account === undefined) return refused('unknown-account')
        return operate === undefined ? refused('unsupported') : await operate(context, account, request)
      },
      accountOperateMany: async (context, accountId, requests) => {
        const account = found(accountId)
        if (account === undefined) return refused('unknown-account')
        return operateMany === undefined ? refused('unsupported') : await operateMany(context, account, requests)
      },
      accountCipher: () => refused('unsupported')
    }
  }
}
