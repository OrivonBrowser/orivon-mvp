// What a person is told when the tunnel a site goes through cannot be used: the tunnel by its name, that nothing was sent, and where another is picked.
// A front says it on its own page for plain http, and the sheet over a tab says it for the rest (`bridge/bridge-sheet.ts`). Pure.

export const TUNNEL_GONE_TITLE = 'This site\'s tunnel is not available'

export function tunnelGoneSentence (name: string): string {
  return `This site goes through ${name}, which is not available, so nothing was sent. Pick another tunnel from the tunnel button beside the address bar.`
}
