// The secrets rule set: secretlint's recommended rules, which are JavaScript only and run here with no native module. They are
// loaded on the first scan, not at start-up, and the one filter among them is left out: it obeys a "secretlint-disable" comment in the
// scanned text, and the text is the site's, so a site could switch the scan off for itself. The matched text is masked by the library
// and never read here; a finding keeps the rule's name and the line. The private key rule reads only some key encodings, so a
// private key's own header line is also a finding, whatever the key inside is.

import type { SecretLintCoreConfig, SecretLintCoreResultMessage } from '@secretlint/types'
import type { Finding } from './types.js'

/** What each rule finds, in the words a sheet shows. A rule this table lacks is told by its package name. */
const LABELS: Readonly<Record<string, string>> = {
  aws: 'an AWS access key or secret',
  gcp: 'a Google Cloud credential',
  privatekey: 'a private key',
  npm: 'an npm token',
  basicauth: 'a password inside a web address',
  slack: 'a Slack token',
  sendgrid: 'a SendGrid key',
  shopify: 'a Shopify token',
  stripe: 'a Stripe key',
  github: 'a GitHub token',
  gitlab: 'a GitLab token',
  grafana: 'a Grafana token',
  openai: 'an OpenAI key',
  anthropic: 'an Anthropic key',
  groq: 'a Groq key',
  huggingface: 'a Hugging Face token',
  linear: 'a Linear key',
  notion: 'a Notion token',
  '1password': 'a 1Password token',
  'database-connection-string': 'a password inside a database address',
  'hashicorp-vault': 'a HashiCorp Vault token',
  vercel: 'a Vercel token',
  databricks: 'a Databricks token',
  docker: 'a Docker token',
  figma: 'a Figma token',
  cloudflare: 'a Cloudflare token',
  tailscale: 'a Tailscale key'
}

const RULE_PREFIX = '@secretlint/secretlint-rule-'
const PRIVATE_KEY_RULE = `${RULE_PREFIX}privatekey`
/** The first line of a PEM private key (PKCS#8, RSA, EC, OpenSSH, encrypted) and of a PGP one. */
const PRIVATE_KEY_HEADER = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g

let config: Promise<{ readonly lint: typeof import('@secretlint/core').lintSource, readonly config: SecretLintCoreConfig }> | undefined

async function load (): Promise<{ readonly lint: typeof import('@secretlint/core').lintSource, readonly config: SecretLintCoreConfig }> {
  const [{ lintSource }, preset] = await Promise.all([import('@secretlint/core'), import('@secretlint/secretlint-rule-preset-recommend')])
  const scanners = preset.rules.filter((rule) => rule.meta.type === 'scanner' && !rule.meta.id.includes('-rule-filter-'))
  return { lint: lintSource, config: { rules: scanners.map((rule) => ({ id: rule.meta.id, rule })) } }
}

/** The rules the scan runs, by package name: for a test to see which are in force. */
export async function secretRuleIds (): Promise<readonly string[]> {
  return (await (config ??= load())).config.rules.map((rule) => rule.id)
}

const labelOf = (ruleId: string): string => {
  const short = ruleId.startsWith(RULE_PREFIX) ? ruleId.slice(RULE_PREFIX.length) : ruleId
  return LABELS[short] ?? `a credential (${short})`
}

/** The secrets in `text`, one finding per place a rule matched, with the line and never the match. */
export async function scanSecrets (text: string, path: string): Promise<readonly Finding[]> {
  const { lint, config: rules } = await (config ??= load())
  const result = await lint({ source: { filePath: path === '' ? 'content' : path, content: text, ext: '', contentType: 'text' }, options: { config: rules, maskSecrets: true, noPhysicFilePath: true } })
  const seen = new Set<string>()
  const found: Finding[] = []
  for (const message of result.messages as readonly SecretLintCoreResultMessage[]) {
    if (message.type !== 'message') continue
    const line = message.loc.start.line
    const key = `${message.ruleId}\n${String(line)}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ kind: 'secret', severity: 'block', path, line, reason: `looks like ${labelOf(message.ruleId)}` })
  }
  for (const header of text.matchAll(PRIVATE_KEY_HEADER)) {
    const line = text.slice(0, header.index).split('\n').length
    const key = `${PRIVATE_KEY_RULE}\n${String(line)}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({ kind: 'secret', severity: 'block', path, line, reason: `looks like ${labelOf(PRIVATE_KEY_RULE)}` })
  }
  return found.sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
}
