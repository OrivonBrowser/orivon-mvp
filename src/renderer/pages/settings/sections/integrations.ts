import type { Section } from '../model.js'

export const integrations: Section = {
  id: 'integrations',
  title: 'Integrations',
  intro: 'Choose what your browser uses for each job: nodes, scores, loading, search and more.',
  rows: [
    {
      id: 'integrations-open',
      label: 'Integrations',
      help: 'The nodes, name resolvers, Web3 Score providers, tunnels, catalogues, search engines and link handlers your browser uses, in the order it asks them. Turn one off, put another first, add one from a site, or go back to the built-in.',
      keywords: ['integrations', 'nodes', 'node', 'scores', 'score', 'providers', 'loading', 'load order', 'resolvers', 'names', 'tunnel', 'catalogue', 'search', 'link handlers', 'standards', 'health', 'extensions', 'puzzle', 'add'],
      control: { type: 'action', label: 'Open Integrations', run: async (state) => { await state.openPage('integrations') } }
    }
  ]
}
