// The Electron side of the wallet domain: the clipboard, the question drawn on the tab the page is in, and the services
// the wallet subsystem started. Also what tells the wallet page that something under it changed.
import { app, clipboard } from 'electron'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { secretClipboard } from '../passwords/secret-clipboard.js'
import { VAULT_ACCOUNT_ID } from '../passwords/vault-account.js'
import { VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../integrations/builtins/passwords.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import { askQuestion } from '../shell/question/ask-question.js'
import { choicesServedBy, forgetServed } from './account-connections.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import { PHRASE_CLEAR_MS, walletDomain } from './wallet-domain.js'
import { seatedWalletService } from './wallet-service-seat.js'
import { walletServices } from './wallet-subsystem.js'

function started (): NonNullable<ReturnType<typeof walletServices>> {
  const wallet = walletServices()
  if (wallet === undefined) throw new Error('startInternalPages requires the wallet subsystem -- check walletSubsystem\'s position in subsystems.ts')
  return wallet
}

export function walletDomainFor (ctx: SubsystemContext): InternalDomain {
  const wallet = started()
  const secrets = secretClipboard({
    write: async (text) => { await clipboard.writeText(text) },
    read: async () => await clipboard.readText(),
    clear: () => { clipboard.clear() }
  }, undefined, PHRASE_CLEAR_MS)
  // The timer never runs in a process that is gone: a phrase copied just before quitting is cleared here.
  app.once('before-quit', () => { void secrets.flush().catch((error: unknown) => { console.error('[wallet] clearing the clipboard on quit failed:', error) }) })
  const holds = (id: string): boolean => ctx.integrations?.entries().some((entry) => entry.id === id) === true
  return walletDomain({
    keystore: wallet.keystore,
    privateSession: ctx.privateSession,
    allowedInPrivate: () => holds(MNEMONIC_ACCOUNT_ID),
    vault: () => holds(VAULT_ENTRY_ID) ? { id: VAULT_ACCOUNT_ID, name: VAULT_ACCOUNT_NAME } : undefined,
    clipboard: secrets,
    ask: async (caller, spec) => await askQuestion({ contents: caller.contents }, spec, { endOnNavigation: true }),
    serving: async (accountId) => {
      const service = seatedWalletService()
      if (service === undefined) return []
      return choicesServedBy(await service.sources(), wallet.triage.state(), { entryId: MNEMONIC_ACCOUNT_ID, accountId }).map(({ principal, code }) => ({ principal, code }))
    },
    forget: (served) => { forgetServed({ triage: wallet.triage, revoke: (principal, code) => { ctx.broker?.use.revoke(principal, code) } }, served) }
  })
}

/** Tells the wallet page to read again when the accounts, or the registry rows that decide what it shows, change. Carries no data. */
export function watchWallet (services: Pick<ShellServices, 'internalPages'>, ctx: SubsystemContext): void {
  const changed = (): void => { services.internalPages.publish('wallet.changed', undefined, ['wallet']) }
  started().keystore.onChange(changed)
  ctx.integrations?.onChange(changed)
}
