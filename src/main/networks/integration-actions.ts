// What the two buttons on the card of an integration that waits for the person do: 'Review' shows who publishes the site now and,
// once accepted, lets the integration run; 'Remove' takes it out of the browser after a confirmation. Both find the integration
// by its row id in main, whatever the popup sent.
import { askCaller } from '../consent/ask-caller.js'
import type { SubsystemContext } from '../registry.js'
import { MNEMONIC_ACCOUNT_ID } from '../wallet/builtins.js'

const REMOVE = 1

/** `openWallet` opens the wallet page at a path in a tab; Import a recovery phrase is the built-in Account's alone. */
export function integrationActionsOf (ctx: SubsystemContext, openWallet: (path: string) => void): (id: string, action: 'review' | 'remove' | 'import-phrase') => void {
  const report = (what: string) => (error: unknown): void => { console.error(`[integrations] ${what} failed`, error) }
  async function remove (id: string): Promise<void> {
    const row = ctx.integrations?.entries().find((entry) => entry.id === id && !entry.builtIn)
    if (row === undefined || ctx.integrationInstall === undefined) return
    const asked = await askCaller(undefined, {
      kind: 'confirm',
      title: `Remove ${row.name}?`,
      message: `${row.name} stops, and what it was given in this browser is taken back.`,
      buttons: ['Keep it', 'Remove'],
      cancelId: 0,
      guarded: [REMOVE],
      focus: 'dialog'
    })
    if (asked.clicked !== true || asked.response !== REMOVE) return
    const removed = await ctx.integrationInstall.remove(id)
    if (!removed.ok) await askCaller(undefined, { kind: 'notice', title: 'Not removed', message: `${row.name} could not be removed (${removed.reason}).`, buttons: ['OK'], cancelId: 0 })
    else if (removed.folderRemains === true) await askCaller(undefined, { kind: 'notice', title: 'Removed', message: `${row.name} was removed, but its files folder on this computer could not be deleted.`, buttons: ['OK'], cancelId: 0 })
  }
  return (id, action) => {
    if (action === 'import-phrase') {
      if (id === MNEMONIC_ACCOUNT_ID) openWallet('/import')
      return
    }
    if (action === 'review') {
      void ctx.integrationInstall?.updates?.review(id).catch(report('the review of a publisher'))
      return
    }
    void remove(id).catch(report('the removal of an integration'))
  }
}
