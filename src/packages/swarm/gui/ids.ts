// The ids the package's own page's script finds its controls by, written once for the document (`page.ts`) and the script (`gui.ts`).

export const GUI_IDS = {
  status: 'gui-status',
  nodeLine: 'storage-node',
  refresh: 'storage-refresh',
  batches: 'storage-batches',
  uploads: 'storage-uploads',
  own: {
    state: 'own-node-state',
    address: 'own-node-address',
    token: 'own-node-token',
    tokenHint: 'own-node-token-hint',
    actions: 'own-node-actions',
    check: 'own-node-check',
    forget: 'own-node-forget',
    message: 'own-node-message',
    builtin: 'own-node-use-builtin',
    own: 'own-node-use-own'
  }
} as const

/** The rows of the card, by the id each is found by; the uploads' row is drawn only while there are uploads. */
export const ROW_IDS = { batches: 'row-swarm-storage-batches', uploads: 'row-swarm-storage-publishing', own: 'row-swarm-own-node', limit: 'row-swarm-storage-uploads' } as const
