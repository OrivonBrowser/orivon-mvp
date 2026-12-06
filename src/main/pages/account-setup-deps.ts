// What the Integrations page's setup of an installed Account stands on: the sheet that draws the Account's panel, the count of accounts
// the wallet lists, and the redraw when either changes. The rules of the setup itself are `../integration-host/account-setup.ts`.
import { openConfirmationForContents } from '../shell/confirm-sheet/confirm-for-contents.js'
import { carriedOriginsOf } from '../integrations/listed-origins.js'
import { installedAccountsOf } from '../wallet/installed-accounts.js'
import type { AccountSetupDeps } from '../integration-host/account-setup.js'
import type { SubsystemContext } from '../registry.js'

/**
 * The setup of an installed Account is its panel in the confirmation sheet. The count of accounts is the one the wallet lists, read when
 * asked; `changed` is called when that list changes and when a setup sheet ends (after the lists are read again, for the setup is where
 * they change), so the page's button words follow.
 */
export function accountSetupDepsFor (
  ctx: SubsystemContext,
  integrations: AccountSetupDeps['integrations'],
  changed: () => void
): AccountSetupDeps {
  let watching = false
  const watched = (): ReturnType<typeof installedAccountsOf> => {
    const installed = installedAccountsOf(ctx)
    if (!watching) {
      watching = true
      installed.onChange(changed)
    }
    return installed
  }
  return {
    integrations,
    carried: carriedOriginsOf(ctx),
    ask: (contents, spec) => openConfirmationForContents(contents, spec),
    accountsOf: async (id) => {
      const source = watched().sources().find((each) => each.entryId === id)
      return source === undefined ? 0 : (await source.provider.accountList()).length
    },
    ended: () => {
      watched().refresh()
      changed()
    }
  }
}
