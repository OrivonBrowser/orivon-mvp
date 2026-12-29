// What the two buttons on the card of an integration that waits for the person do: 'Review' shows who publishes the site now and,
// once accepted, lets the integration run; 'Remove' takes it out of the browser after a confirmation. Both find the integration
// by its row id in main, whatever the popup sent.
import { askCaller } from '../consent/ask-caller.js'
import { keepsKeysHere } from '../integrations/kept-keys.js'
import type { SubsystemContext } from '../registry.js'

const REMOVE = 1

export function integrationActionsOf (ctx: SubsystemContext): (id: string, action: 'review' | 'remove') => void {
  const report = (what: string) => (error: unknown): void => { console.error(`[integrations] ${what} failed`, error) }
  async function remove (id: string): Promise<void> {
    const row = ctx.integrations?.entries().find((entry) => entry.id === id && !entry.builtIn)
    if (row === undefined || ctx.integrationInstall === undefined) return
    const asked = await askCaller(undefined, {
      kind: 'confirm',
      title: `Remove ${row.name}?`,
      message: `${row.name} stops, and what it was given in this browser is taken back.${keepsKeysHere(row.declaration) ? ' Its recovery phrases are deleted with it. Back them up first.' : ''}`,
      buttons: ['Keep it', 'Remove'],
      cancelId: 0,
      guarded: [REMOVE],
      focus: 'dialog'
    })
    if (asked.clicked !== true || asked.response !== REMOVE) return
    const removed = await ctx.integrationInstall.remove(id)
    if (!removed.ok) await askCaller(undefined, { kind: 'notice', title: 'Not removed', message: `${row.name} could not be removed (${removed.reason}).`, buttons: ['OK'], cancelId: 0 })
    else {
      if (removed.keptFilesRemain === true) await askCaller(undefined, { kind: 'notice', title: 'Removed', message: `${row.name} was removed, but Orivon could not make what its code kept unreachable. Clearing Cached files under Privacy removes it, along with everything else kept for other sites and integrations.`, buttons: ['OK'], cancelId: 0 })
      if (removed.folderRemains === true) await askCaller(undefined, { kind: 'notice', title: 'Removed', message: `${row.name} was removed, but its files folder on this computer could not be deleted.`, buttons: ['OK'], cancelId: 0 })
    }
  }
  return (id, action) => {
    if (action === 'review') {
      void ctx.integrationInstall?.updates?.review(id).catch(report('the review of a publisher'))
      return
    }
    void remove(id).catch(report('the removal of an integration'))
  }
}
