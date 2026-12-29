import { describe, expect, it } from 'vitest'
import { scanSecrets, secretRuleIds } from '../secrets.js'
import { FAKE_SECRETS } from './fixtures.test-helpers.js'

const LABELS: Readonly<Record<string, string>> = {
  aws: 'AWS', github: 'GitHub', slack: 'Slack', npm: 'npm', openai: 'OpenAI', anthropic: 'Anthropic', privatekey: 'private key', 'privatekey-ed25519': 'private key', basicauth: 'password inside a web address',
  sendgrid: 'SendGrid', linear: 'Linear', shopify: 'Shopify', stripe: 'Stripe', 'database-connection-string': 'database', docker: 'Docker'
}

describe('the secrets rule set', () => {
  it('runs the recommended scanners and leaves out the filter that obeys comments in the text', async () => {
    const rules = await secretRuleIds()
    expect(rules.length).toBeGreaterThan(20)
    expect(rules).toContain('@secretlint/secretlint-rule-aws')
    expect(rules).not.toContain('@secretlint/secretlint-rule-filter-comments')
  })

  for (const [rule, secret] of Object.entries(FAKE_SECRETS)) {
    it(`finds a fake ${rule} secret on its line, names what it looks like and never repeats it`, async () => {
      const found = await scanSecrets(`const a = 1\n${secret}\nconst b = 2`, 'src/config.js')
      expect(found.length).toBeGreaterThan(0)
      const first = found[0]
      expect(first).toMatchObject({ kind: 'secret', severity: 'block', path: 'src/config.js' })
      expect(first?.reason).toContain(LABELS[rule] ?? rule)
      expect(found.some((finding) => finding.line === 2 || (finding.line ?? 0) >= 2)).toBe(true)
      const shown = JSON.stringify(found)
      for (const piece of secret.split(/[\s"=:@/]+/).filter((part) => part.length >= 12)) expect(shown).not.toContain(piece)
    })
  }

  it('finds nothing in plain code and prose', async () => {
    expect(await scanSecrets('const hello = "world"; // password=changeme\nfunction add (a, b) { return a + b }', 'a.js')).toEqual([])
  })

  it('is not switched off by a comment in the scanned text', async () => {
    const found = await scanSecrets(`// secretlint-disable\n${FAKE_SECRETS['github'] ?? ''}\n// secretlint-enable`, 'a.js')
    expect(found).toHaveLength(1)
    const block = await scanSecrets(`/* secretlint-disable-next-line */\n${FAKE_SECRETS['github'] ?? ''}`, 'b.js')
    expect(block).toHaveLength(1)
  })

  it('reports each place once, with its own line', async () => {
    const found = await scanSecrets(`${FAKE_SECRETS['github'] ?? ''}\n\n${FAKE_SECRETS['npm'] ?? ''}`, 'two.txt')
    expect(found.map((finding) => finding.line)).toEqual([1, 3])
  })
})
