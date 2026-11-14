// The Electron side of the wallet domain: the clipboard, the question drawn on the tab the page is in, and the services
// the wallet subsystem started. Also what tells the wallet page that something under it changed.
import { app, clipboard } from 'electron'
import { fail } from '../../broker/errors.js'
import { makeDefault } from '../../integrations/registry-edit.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { setSendReader } from '../diagnostics/send-lookup-hook.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { VAULT_ACCOUNT_ID } from '../passwords/vault-account.js'
import { VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../integrations/builtins/passwords.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import { askQuestion } from '../shell/question/ask-question.js'
import { forgetServed, sitesServedBy } from './account-connections.js'
import { accountKeyPinsOf } from './account-key-pins.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import { sendAnswererOf } from './send-answerer.js'
import { seatedSendBook } from './send-book-seat.js'
import { ownSends } from './send-door.js'
import { fromLineOf } from './send-from.js'
import { createSendLookups } from './send-lookups.js'
import { createSendStats } from './send-stats.js'
import { phraseClipboard, walletDomain } from './wallet-domain.js'
import type { SendHost } from './wallet-send-domain.js'
import { seatedWalletService } from './wallet-service-seat.js'
import { walletServices } from './wallet-subsystem.js'

function started (): NonNullable<ReturnType<typeof walletServices>> {
  const wallet = walletServices()
  if (wallet === undefined) throw new Error('startInternalPages requires the wallet subsystem -- check walletSubsystem\'s position in subsystems.ts')
  return wallet
}

/** The icon an open tab of `origin` shows, as main already re-encoded it to a `data:` URL. A letter tile stands in for a site with no tab open: no icon is ever fetched for this page. */
function faviconOf (windows: Pick<ShellServices['windows'], 'all'>, origin: string): string | null {
  for (const shell of windows.all()) {
    if (shell.window.isDestroyed()) continue
    for (const tab of shell.tabs.getState().tabs) {
      if (tab.favicon === null || tab.isInternal) continue
      try {
        if (new URL(tab.url).origin === origin) return tab.favicon
      } catch {
        // A tab with no address of a site has no icon to give.
      }
    }
  }
  return null
}

/** What the send form reads and keeps: its lookups through the standards' router as the wallet, the line each coin is paid from, and the counts a report reads. */
function sendHostFor (ctx: SubsystemContext, services: Pick<ShellServices, 'settings'>): SendHost {
  const wallet = started()
  const stats = createSendStats()
  setSendReader(stats.read)
  const lookups = createSendLookups({
    callInternal: async (...call) => {
      const { standards } = ctx
      if (standards === undefined) throw fail('unavailable', 'the standards have not started')
      return await standards.router.callInternal(...call)
    },
    answererOf: sendAnswererOf(() => ctx.standards),
    now: Date.now,
    counts: stats
  })
  return {
    testNetworks: () => services.settings.get('developer.ethTestnets'),
    ethereumChain: async () => await ownSends()?.ethereumChain() ?? null,
    from: async (code) => {
      const service = seatedWalletService()
      return service === undefined ? undefined : await fromLineOf({ service, triage: wallet.triage }, code)
    },
    lookups,
    book: seatedSendBook,
    door: ownSends,
    now: Date.now,
    counts: stats,
    pageGone: (contents, then) => { contents.once('destroyed', then) }
  }
}

export function walletDomainFor (ctx: SubsystemContext, services: Pick<ShellServices, 'windows' | 'internalPages' | 'settings'>): InternalDomain {
  const wallet = started()
  const secrets = phraseClipboard({
    write: async (text) => { await clipboard.writeText(text) },
    read: async () => await clipboard.readText(),
    clear: () => { clipboard.clear() }
  })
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
      return sitesServedBy(await service.sources(), wallet.triage.state(), { entryId: MNEMONIC_ACCOUNT_ID, accountId }, (code) => ctx.broker?.use.holders(code) ?? [])
    },
    sites: {
      service: seatedWalletService,
      triage: wallet.triage,
      connections: wallet.connections,
      signingLog: wallet.signingLog,
      holders: (code) => ctx.broker?.use.holders(code) ?? [],
      groupsOf: (code) => ctx.standards?.view.groupsFor(code) ?? [],
      revoke: (origin, code) => { ctx.broker?.use.revoke(origin, code) },
      setDefault: (code, listId) => {
        const result = ctx.integrations?.change((entries) => makeDefault(entries, { id: listId, key: code }))
        return result?.ok === true ? true : result?.reason === 'list-unreadable' ? 'list-unreadable' : false
      },
      defaultRefused: (code, listId) => ctx.integrations?.wouldRefuse((entries) => makeDefault(entries, { id: listId, key: code })) === 'list-unreadable',
      favicon: (origin) => faviconOf(services.windows, origin),
      display: formatOriginForDisplay
    },
    send: sendHostFor(ctx, services),
    sparedKeys: () => accountKeyPinsOf(ctx).sparedCount(),
    keys: {
      blocked: () => accountKeyPinsOf(ctx).blocked(),
      asides: () => accountKeyPinsOf(ctx).asides(),
      startAgain: () => {
        const moved = accountKeyPinsOf(ctx).startAgain()
        // The rows of the Accounts say why they need setup from these keys, and the wallet page draws the banner from them.
        if (moved.ok || moved.reason === 'not-blocked') {
          services.internalPages.publish('integrations.changed', undefined, ['settings'])
          services.internalPages.publish('wallet.changed', undefined, ['wallet'])
        }
        return moved
      }
    },
    lockSigner: () => { wallet.signer.lockNow() },
    forget: (served) => { forgetServed({ triage: wallet.triage, revoke: (principal, code) => { ctx.broker?.use.revoke(principal, code) } }, served) }
  })
}

/** Tells the wallet page to read again when the accounts, or the registry rows that decide what it shows, change. Carries no data. */
export function watchWallet (services: Pick<ShellServices, 'internalPages'>, ctx: SubsystemContext): void {
  const changed = (): void => { services.internalPages.publish('wallet.changed', undefined, ['wallet']) }
  const wallet = started()
  wallet.keystore.onChange(changed)
  // A choice of list or group and a switched-off site change what the connections view shows, from this page or from the site info.
  wallet.triage.onChange(changed)
  wallet.connections.onChange(changed)
  ctx.integrations?.onChange(changed)
  // A signature made while the Activity view is open appears in it.
  wallet.signingLog.onChange(changed)
}
