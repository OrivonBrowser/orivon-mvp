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
    },
    {
      id: 'ai-agent',
      label: 'AI agent',
      help: 'Lets the AI agent you chose in Integrations run and answer you in the side panel. An agent never has a network of its own: everything it does for you is a call to a standard, under the permissions you gave it. Turning this off stops what it is doing and ends it. Adding an agent from a site turns this on.',
      keywords: ['ai', 'agent', 'assistant', 'llm', 'model', 'chat', 'intent', 'integrations', 'side panel', 'stop'],
      control: { type: 'toggle', key: 'ai.agent' }
    }
  ]
}
