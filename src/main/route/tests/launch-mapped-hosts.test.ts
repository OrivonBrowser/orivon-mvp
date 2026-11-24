// The hosts a launch's `--host-resolver-rules` send to an address that is not public, and nothing else: the only names the bridge bypasses on a
// launch's word. Everything that could make the list name more than the person's own exact clauses is refused here.

import { describe, expect, it } from 'vitest'
import { MOST_LAUNCH_MAPPED_HOSTS, launchMappedHosts } from '../launch-mapped-hosts.js'

/** What the end-to-end specs pass: their names to loopback, every other name nowhere. */
const SPEC_RULES = 'MAP plain.test 127.0.0.1, MAP other.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'

describe('the hosts a launch maps to an address that is not public', () => {
  it('names each host a clause maps to loopback, as the end-to-end specs map theirs', () => {
    expect(launchMappedHosts(SPEC_RULES)).toEqual(['plain.test', 'other.test'])
  })

  it.each([
    ['a private address', 'MAP nas.test 10.0.0.5', ['nas.test']],
    ['a link-local address', 'MAP nas.test 169.254.1.1', ['nas.test']],
    ['an address with a port forced', 'MAP app.test 127.0.0.1:8875', ['app.test']],
    ['an IPv6 loopback address', 'MAP app.test [::1]', ['app.test']],
    ['an IPv6 loopback address with a port', 'MAP app.test [::1]:8875', ['app.test']],
    ['the host in upper case', 'MAP APP.Test 127.0.0.1', ['app.test']],
    ['white space around every clause', '  MAP  a.test   127.0.0.1  ,   MAP b.test 127.0.0.1 ', ['a.test', 'b.test']]
  ])('takes %s', (_name, rules, hosts) => {
    expect(launchMappedHosts(rules)).toEqual(hosts)
  })

  it.each([
    ['a public address, which the bridge carries as it is', 'MAP site.test 93.184.216.34'],
    ['a public IPv6 address', 'MAP site.test [2606:2800:220:1:248:1893:25c8:1946]'],
    ['a name, which a lookup would resolve', 'MAP site.test other.test'],
    ['nowhere', 'MAP site.test ~NOTFOUND'],
    ['an address that is not one', 'MAP site.test 127.0.0'],
    ['a wildcard pattern', 'MAP *.test 127.0.0.1'],
    ['a pattern with `?`', 'MAP si?e.test 127.0.0.1'],
    ['a pattern with a port', 'MAP site.test:8080 127.0.0.1'],
    ['a pattern with list syntax in it', 'MAP a;b.test 127.0.0.1'],
    ['a clause that is not a map', 'EXCLUDE site.test'],
    ['a clause with more words than a map has', 'MAP site.test 127.0.0.1 extra'],
    ['a clause with no target', 'MAP site.test'],
    ['nothing', ''],
    ['text that is no clause at all', '--no-sandbox ,, ;'],
  ])('leaves out %s', (_name, rules) => {
    expect(launchMappedHosts(rules)).toEqual([])
  })

  it('leaves out a host an EXCLUDE clause covers, whichever clause comes first', () => {
    expect(launchMappedHosts('MAP site.test 127.0.0.1, EXCLUDE site.test')).toEqual([])
    expect(launchMappedHosts('EXCLUDE site.test, MAP site.test 127.0.0.1')).toEqual([])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, EXCLUDE *.test')).toEqual([])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, EXCLUDE site.test:443')).toEqual([])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, EXCLUDE 127.0.0.1')).toEqual(['site.test'])
  })

  it('takes a host only where its own clause is the first MAP that covers it, as Chromium takes the first that matches', () => {
    expect(launchMappedHosts('MAP *.test 93.184.216.34, MAP site.test 127.0.0.1')).toEqual([])
    expect(launchMappedHosts('MAP site.test:443 93.184.216.34, MAP site.test 127.0.0.1')).toEqual([])
    expect(launchMappedHosts('MAP site.test 93.184.216.34, MAP site.test 127.0.0.1')).toEqual([])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, MAP *.test ~NOTFOUND')).toEqual(['site.test'])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, MAP site.test 93.184.216.34')).toEqual(['site.test'])
    expect(launchMappedHosts('MAP site.test 127.0.0.1, MAP other.test 93.184.216.34')).toEqual(['site.test'])
  })

  it('does not take a host the clause the shell adds for `*.localhost` covers first, which the bridge already carries direct', () => {
    expect(launchMappedHosts('MAP app.eth 127.0.0.1:8875, MAP *.localhost 127.0.0.1, MAP my.localhost 127.0.0.1')).toEqual(['app.eth'])
  })

  it('takes at most a bounded number, so that a long command line cannot make a long bypass list', () => {
    const rules = Array.from({ length: MOST_LAUNCH_MAPPED_HOSTS + 20 }, (_unused, n) => `MAP host${String(n)}.test 127.0.0.1`).join(',')
    expect(launchMappedHosts(rules)).toHaveLength(MOST_LAUNCH_MAPPED_HOSTS)
  })
})
