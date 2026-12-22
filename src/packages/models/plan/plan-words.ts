// The words OpenAI asks the screens that connect or use a ChatGPT plan to carry, kept as the sources give them. The package's page and its sign-in
// sheet read them here, so a change to a sentence is one change in one place.

export const PLAN_WORDS = {
  /** The button that starts the sign-in. */
  button: 'Continue with ChatGPT',
  /** The first sign-in modal. */
  modalTitle: "You're using your ChatGPT plan",
  modalBody: 'Eligible usage in this app uses your ChatGPT plan. Manage usage in your ChatGPT settings.',
  /** Shown near the composer or the model selector while a plan answers, with a link to manage usage. */
  inUse: 'Using ChatGPT plan',
  manageUsage: 'Manage usage',
  /** The page the link goes to. */
  manageUsageUrl: 'https://chatgpt.com/settings/usage',
  sharedLimit: 'For ChatGPT Plus users, the five-hour usage limit is shared across all apps where they use their ChatGPT plan, including private and open-source clients.',
  noConversations: 'This does not grant access to their ChatGPT conversations or other account context.'
} as const
