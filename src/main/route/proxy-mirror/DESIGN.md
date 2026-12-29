# `src/main/route/proxy-mirror/`: why it has this shape

Read only when changing a decision here; [`README.md`](README.md) is the map.

**The first read starts before the browser is ready, and the first pass takes it.** A read waits on a program (or a file) and needs no
session, so the route subsystem starts it in its `beforeReady` hook (`early-read.ts`), while Chromium initialises, and the first pass
awaits that read where it would have started one. A pass that comes while it is in flight waits for it (the 3 seconds of
`READ_TIMEOUT_MS` are counted from its start), one that comes after it ended finds it done, and every later read, the second attempt of a pass
included, starts its own. Which reader runs, its time limit and what a failed or slow read comes to are the same as for a read made after
ready: the settings source is a function of the platform and the environment alone. A window held to a tunnel (read from the command line,
since the launch context does not exist yet) starts none, as it reads none later. A first pass may therefore act on settings a few
seconds old; a copy that disagrees with Chromium's own answer is read again at once, as in any pass.

What the early read saves is the read itself (about 20 to 30 ms on Windows and macOS runners, where three `reg.exe` or one `scutil` run
before the first check), not the first pass: on a first start the pass waits some 500 ms for Chromium's own first answer about a proxy
(the question `sample` asks the session that follows the system), which arrives at about the same time since the process began whether
it is asked at the end of `afterReady` or in `afterWindow`, and takes 25 to 35 ms at the next start. Starting the pass earlier did not
shorten the hook (measured on a Windows runner).

**Windows reads three keys, not one recursive query.** `reg query <key> /s` would cover the Internet Settings key and its `Connections`
subkey in one process, but it printed 235 lines over 36 keys on a clean runner and took 150 to 165 ms where the three queries together
take 21 to 32 ms, run side by side; the machine policy is another hive and needs its own query anyway; and the output is unbounded
(the zone lists of a managed computer), where a read that prints over a megabyte is a read that failed.

**An unchanged read does nothing.** The settings and Chromium's two base answers are compared with the last pass; only a difference, or a
state that is not settled (`unreadable`, `disagrees`), runs the check again. The 2-second question is asked in process of the session
that only follows the system: it costs no process and no network for fixed rules.

**[`wpad-candidates.ts`](wpad-candidates.ts)'s devolution stops before a public suffix, and a search never asks for `wpad` under one.** Chromium resolves the one label `wpad` and lets the operating system add its search domains, deliberately without devolution of its own: a domain registry that is out of date would make `wpad.co.uk` a host that anyone can register. Windows does add parents, so a search that mirrors it walks a primary suffix down to two labels, and an Azure machine's suffix (`<id>.jx.internal.cloudapp.net`) would end at `wpad.cloudapp.net`. `cloudapp.net` is a private entry of the public suffix list, so any Azure customer can register a cloud service named `wpad` and serve a script the search would fetch. `devolved` therefore tests each parent with `tldts` (`getPublicSuffix` with private domains allowed) and stops at the first that is its own public suffix; `internal.cloudapp.net` and `example.com` are registrable names with an owner, and stay. The domain the computer names is never tested: it is what the system itself asks for, and it is what a search with no devolution uses. The list is the one the build ships, so a suffix added since is not known and the test can only narrow the search, never widen it past the two-label floor. Other defences hold regardless (the search runs only where Chromium already found a script or a proxy, and a fetched script is applied only when it answers as Chromium's own session does), so this keeps a name nobody should be able to register out of the addresses fetched, and is not the only barrier. *Provisional:* how far Windows' own DNS client devolves a primary suffix is not measured, so the two-label floor is the build's own choice; what settles it is a Windows computer with a `wpad` host registered under a parent, watched on the wire.

**[`mirror-check.ts`](mirror-check.ts)'s line for a check that differs names a proxy by its kind, an address made from an exception by its number, and no address at all, on purpose.** A copy that does not answer as Chromium's own session does sends every session to the bridge, and the cause of a difference cannot be read from the status, which holds one word. The line carries what a reader of a report needs to tell the causes apart (which of the ordinary addresses differed, whether the system said `DIRECT` where the check said a proxy or the reverse, whether a second check after a fresh read ran and what it said), while the log and the report stay free of the computer's proxy addresses and of the names its exceptions list. A pair of answers of the same kind that differ only in the address is marked, so that the line never reads as two equal answers under the word `differs`. A decision logs its lines once: the same text at the next pass says nothing, and a pass whose checks agree forgets it, so a difference that comes back is said again.

**The bridge's config bypasses the hosts the launch's own `--host-resolver-rules` map to a non-public address, and no other host the launch names, on purpose.** [`launch-mapped-hosts.ts`](../launch-mapped-hosts.ts) reads the switch's final value once the shell has composed it and returns each host that one exact `MAP` clause (the first that covers it, with no `EXCLUDE` covering it) sends to an address literal that is not public. A run that maps names to loopback or to a local network and carries every session on the bridge would otherwise have each such name refused, since the bridge dials a name only to a public address (`../bridge/direct-addresses.ts`). A person can pass the switch, so the list has to be safe in their hands as well as a test's, and it is, for these reasons.
- **The list is the launch's own word and no one else's.** It is read from the command line the process started with, never from a page, a site, an app or a network answer. Whoever controls that command line already chooses the proxy of every session (`../start-proxy.ts` reads `--proxy-server`, `--proxy-pac-url` and `--no-proxy-server` as the person's own), so the list adds no way in for anyone who cannot already do more.
- **A listed name cannot be moved by a lookup.** The bridge's refusal exists because DNS can answer a public name with an address inside this computer or its network (a rebinding). Chromium applies the launch's resolver rules before any lookup, so no answer can move a listed name. The address is the one the launch named.
- **Only names the bridge would refuse are listed.** A target that is public, a name, or `~NOTFOUND` never is, so a host the launch maps to a public address stays with the bridge, which still asks the computer's proxy and checks the answer. The bypass turns a refusal into a connection to the address the launch named and takes no request off the bridge that the bridge would have carried.
- **Nothing broad is listed.** A wildcard, a pattern with a port, a host an earlier `MAP` or any `EXCLUDE` covers (so that no order of clauses can decide where it goes), and anything past 64 hosts are left out, and the bypass list keeps only plain hosts (`bridge-mode.ts`), so the list's own syntax cannot ride in on a name.
- **A name on the integration path stays closed.** A bypassed host answers `DIRECT`, and the guard for the names the verifier serves refuses that answer for a name on the integration path unless it is a developer name (`../verifier-name-guard.ts`), so a launch cannot open a name the verifier serves by mapping it.
- **Loopback is not new ground.** A request for `localhost`, `*.localhost` or a loopback literal reaches the bridge, which carries it direct as Chromium would (`../bridge/direct-addresses.ts`, `bypassesProxies`); a host mapped to loopback by the launch gets the same reach.

What it does change, for a person who passes the switch: a host they map to a private address of their network reaches that address directly, as it would in a browser with no bridge, where the bridge's stricter rule would refuse it. *Provisional*: whether the bridge's rule should be this strict for a host the computer's own setting treats as local is the owner's call, written in [`../bridge/README.md`](../bridge/README.md) as stricter than Chromium.

**Chromium is asked while a read is under way, and a proxy it names is told before the read ends.** A read may take a minute (PowerShell,
below), and a node that runs without a proxy must hear within seconds that there is one. When Chromium's answers for the two ordinary
addresses move, the listeners get a pass at once with the new answers and a status that tells nothing (`unknown`, `starting`), so a name is
held rather than put to a session that may now run a script. A read that began before the move may have found the settings of before: another
goes after it, and nothing is told until that one has ended. A read that is only slow moves nothing and holds no name. Answers that
move with the same settings (a script that goes by the clock) start one more read and then none for a minute, as between two reads. What the sessions are set to
stays until the read: on Orivon's own script over "no proxy", ordinary sites keep going direct for that long, and the names Orivon serves go to
the name front as before.

**One failed or late read is not a finding.** The first read has 3 seconds; it is made again at once with 10 seconds, and then after 1, 2, 4, 8 and 16 seconds. A
time limit counts only time main could answer in (`../awake-timer.ts`): a stalled main reads what a program printed when it is back,
so the stall is not the program's. While a session on the system's own config has nothing to be judged by (that second read, a read
being checked, or no recent answer of Chromium's about detection), the guard holds a request for a name until the next finding, for at
most 20 seconds (`../system-code.ts`): the name is neither put to the session nor refused meanwhile, and the last reading is never used
to send it. A load refused because nothing could be told is made again in the same tab once it can
([`../../sad-tab/load-error-watch.ts`](../../sad-tab/load-error-watch.ts)). After three failed reads in a row the log says the settings
cannot be read and a name no longer starts a read of its own; neither Chromium's answer for ordinary addresses nor an earlier run's
reading stands in, since a script turned on since, or one that answers `DIRECT` for those addresses, would be shown the name.
Where the bridge listens, unreadable settings are carried by it instead, and it sends a name on the integration path to the name
chain, never to the proxy.

**A disagreement counts as no code of the system's where none can run.** Manual settings that name no search for a script name
neither a script nor detection, so where no copy of them agrees with Chromium's answer and the sessions are left on the system's
config, asking the system's session which proxy would carry a name runs nothing (`codeFree`): the guard asks it, and says a proxy would
have seen the name only where one would. A name on the integration path still opens by the answer of Orivon's own listeners alone, so
what opens it behind such settings is the bridge, which carries them while it listens. Both reads of a pass must say so. GNOME and KDE settings that give Chromium nothing have it read the environment, so a script named there still counts. A script
turned on since the last read is the same gap as where the settings say no proxy. A manual proxy beside a search, a script, and
settings that cannot be carried keep the refusal.

**Where `reg.exe` is blocked, PowerShell reads the registry.** The policy "Prevent access to registry editing tools"
(`DisableRegistryTools`), common on company and school computers, makes `reg.exe` answer every query with exit code 1, which reads as
a key that is not there; the Internet Settings key is there for every user, so that answer, like a `reg.exe` that cannot start, has
`powershell.exe` (absolute path, no profile, `-Command`, which needs no execution policy) read the same values through its registry
provider and print them as `reg query` would (`read-windows-script.ts`). The script keeps to what constrained language mode allows. It
runs only then, with a minute to answer since PowerShell starts slowly (a name asked for meanwhile still waits at most twenty seconds),
and never for a `reg.exe` that only took too long. It looks for its cmdlets in its own modules folder alone.
Where neither can read, the settings are `unreadable`.

## The search for a script a computer finds by itself

What keeps the search from being the attack surface a `wpad` lookup is known for: it runs only where the settings say to look for a script; each fetch is `pac-fetch.ts`'s (direct, no credentials, at most a megabyte) with five seconds for an address and twenty for the search; a host that the router does not leave to the computer's own resolver is never asked about (`leftToComputer`), so a domain on the integration path, or every name when `*` is above the engine, never reaches the computer's DNS through the search; and nothing is applied that Chromium's own answers do not confirm on the canary hosts. The address and the text reach neither the log nor the report: the log says `found a script` or `found none` when the outcome changes.

When it runs: never searched before; Chromium's answers moved, or the copy last made did not agree with them, at least a minute after the last search; every half hour; and a script held that the last search did not find again is searched for again after a minute, three times, then dropped. A script held is forgotten when the settings stop saying to look for one, and kept while Chromium's answer is DIRECT and searches go on finding it. The parsers (the DHCP value, `scutil --dns`, `resolv.conf`) are tested against recorded outputs and against layouts written from the programs' documented output; **the measurement on each system's own runner is pending**: what `reg query` prints for the interfaces of a runner, what `scutil --dns` prints on a macOS runner, whether `reg query ... /s /v` and `/usr/sbin/scutil --dns` behave as these readers assume, and whether a script served at `wpad` under the runner's domain is found, are not recorded here yet. **A known gap, Windows:** the registry keeps the options of every interface the client has configured, not only those that are up, as Chromium asks only the adapters that are, so a stale lease can add an address that is tried first; its fetch fails or its answers differ, and the setting goes to the bridge.

**The copy is tried on a session of its own, and applied to the others only after it agrees.** `orivon-system-check` is set to the candidate
config and asked for the same addresses as `orivon-system-proxy`, which never leaves `{ mode: 'system' }` and so is Chromium's own answer. A
session that carries traffic is never set to a config that was not checked. A mirror that applied first and checked after would send
ordinary traffic wherever a misread said until the check ended, at every read for as long as the disagreement lasted. A difference is read
again at once, since the system may have moved between the read and the question; a second one points every session at the bridge (`bridge-mode.ts`), which asks the computer's setting about each host it carries, and the next read tries again. Where the bridge does not listen, the sessions are on
`{ mode: 'system' }`, where the guard in [`../verifier-name-guard.ts`](../verifier-name-guard.ts) decides.

**A copy that already passed its check outlasts a read that failed and a check that got no answer.** While one is applied, a `gsettings`
read that failed (`unreadable`), or a check in which a session did not answer within 5 seconds (or the check session was not set), changes
nothing as long as Chromium's two base answers are what they were when the copy passed: moving the sessions
for one slow call would refuse the names until the next read, and each change of config opens the guard's window of waiting for the
sessions' proxies to be set. A read that succeeds and differs, a check that gets a real different answer (even beside one that got none),
a read that fails after such a difference, and a change of the base answers all take the normal path. An unanswered check is not
recorded as done, so the next read checks the settings again.

**The sessions are set again until each has taken the config.** `apply` reports whether every session took it; when one did not (a
`setProxy` that failed or ran out of time), the next pass calls it again whether or not the settings changed, and a pass that sees nothing
new does only that.

**A pass that ends after `stop()` applies nothing.** The check session is not set either, and the route subsystem registers the stop
before it waits for the first read.

**The status is published before the sessions are moved, and as soon as a read finds settings that may run code.** A pass can wait for a script's fetch, and the sessions are put on the system's config only at its end, so a read that finds a script, detection, settings that cannot be carried or read, or a manual proxy, while the sessions are on the system's config and the last status did not say so, is published at once (`starting`), and a pass that ends on the system's config says so before it moves the sessions, since one that already moved must not be judged by the copy it left.

**Settings the mirror does not copy are carried by the bridge, once it listens.** The bridge is a loopback front of its own (`../bridge/`); a session set to it (`bridgeConfigFor(port)`: `fixed_servers` to that port, `<-loopback>` and the names a launch maps to a non-public address the only bypass, so that every other host reaches it) has the bridge decide each host, as the computer's setting would. `bridgeCarries` names what it takes: a script that could not be fetched (`unfetched`: the fetch failed, or the address is not `http:` or `https:`), one whose copy does not answer as Chromium's session does (`disagrees`), settings that cannot be read (`unreadable`) or written as a script of Orivon's own (`unsupported`: KDE's reversed exceptions, and on Linux the environment's manual variables, which include GNOME's or KDE's `no-proxy` while the environment names one), and automatic detection whose probe says Chromium found a script that the search below did not find or whose copy disagrees. The outcome says `bridged` for its state and `bridge` for its config, with the reason it was not copied. A copy that Chromium's answers rejected twice falls back to the bridge, never to `{ mode: 'system' }`.

**A script the computer finds by itself is looked for where Chromium looks, and copied only when Chromium's own answers agree.** Where the settings say to look for a script (`detect`) and Chromium has answered for the two ordinary addresses, `discovered-script.ts` fetches each address `discovery-sources.ts` names in turn and holds the first that loads and holds the word `FindProxyForURL`, as Chromium refuses any other text (`LooksLikePacScript` in `net/proxy_resolution/pac_file_decider.cc`, read at Chromium 152.0.7977.167, which tries the DHCP answer first and `http://wpad/wpad.dat` after it). The text is a script base like a fetched one: `baseOf` hands it to the composer (`composedFrom: discovered`) and the composed script is checked against Chromium's answers like any other, so a script that is not the computer's own (a lease of another network, a `wpad` that is not the one Chromium used, a captive portal's page) is carried by the bridge and never applied. A script that proxies only some hosts answers those two DIRECT, so DIRECT stands for no script only once a search has ended with none; then the composed script answers DIRECT. No script found where Chromium is not DIRECT, or one that disagrees: the bridge.

Where it looks, by system. Windows: option 252 of the `DhcpInterfaceOptions` value of each interface that is up, by its `DhcpIPAddress` (Chromium asks DHCP on Windows only), read from `reg query ... /s` as records of five little-endian words (the option, one unknown word, the length, the vendor flag, one more) followed by the data padded to a word, cut at the first zero byte and trimmed as Chromium's `SanitizeDhcpApiString` does; then `wpad.<suffix>` for the primary DNS suffix (`Domain`) and the DHCP domain (`DhcpDomain`) of the `Tcpip\Parameters` key, each with its parents down to two labels, short of a public suffix, as the Windows DNS client and Chromium's own Windows DNS configuration devolve a primary suffix (`DESIGN.md`). macOS: `wpad` under each search domain of the default resolver in `scutil --dns` (the resolvers that answer one domain, and the multicast domains, are left out), and nothing from DHCP, which cannot be read without a native call and which Chromium does not ask on macOS either. Linux: `wpad` under each search domain of `/etc/resolv.conf`, the last `search` or `domain` line winning as the resolver takes them, or under those of `LOCALDOMAIN` when it names any, which the resolver of the C library takes in place of the file. Chromium resolves the one label `wpad` and lets the operating system add its search domains, without devolution of its own, so macOS and Linux try the list as it stands and only Windows adds parents. An address DHCP gave is fetched only if it is `http:` with no credential; at most eight addresses are tried in a search.

**What stays on `{ mode: 'system' }`, and why.** Where the name front does not listen, no proxy (`none`, or `manual` with no server named) stays there: it is the same answer, and a proxy turned on is followed by Chromium itself until the next pass applies the copy, with the guard refusing a name meanwhile. Automatic detection stays there while Chromium has not shown that it found a script, reported by its own word (`detect`) with a `probe` beside it, the one place the guard learns that a search for a script finds none: Chromium's own answer for the two ordinary addresses, `direct` when both were DIRECT in a sample taken after the last read and no more than `PROBE_FRESH_MS` ago, `not-direct` for a proxy or no answer, and `unsure` for no sample since the read or one that is too old. The bridge is carried only on `not-direct`. A mirror whose bridge does not listen (it is made before the route subsystem starts it, or it stopped) leaves the sessions on the system's config, and points them at the bridge at the pass after it listens.

**A proxy that asks the bridge for a sign-in sends the sessions back to the system, and the bridge is tried again for another setting at once and for the same one after ten minutes, unless the proxy asked for NTLM or Negotiate.** The computer's proxy answers a connection the bridge made through it with 407. Orivon passes no sign-in on, so `signIn()` blocks the setting the bridge was carrying (`sign-in-blocks.ts`: the settings read and the script's version, never the routing, the bridge's port or Chromium's answers, which change while the setting does not) and every later outcome for that setting is `{ mode: 'system' }` with the reason `sign-in`: ordinary sites then get Chromium's own sign-in, and the guards hold a name on the integration path with the page that says why (`../sign-in-hold.ts`). A setting that differs from a blocked one tries the bridge again at once, and one that comes back (A, B, A) is blocked while its block stands. A block lapses after `SIGN_IN_RETRY_MS` and the next pass, which counts the lapses among its inputs, tries the bridge once more for that setting: a proxy that remembers its client once the person has signed in through a tab's prompt then carries what it refused, and one that asks again blocks the setting for another interval, so a setting that never passes costs a failed load every ten minutes, never a sign-in passed on. Each retry puts every session on the bridge until the first 407 sends them back (a `setProxy` on every session, each up to `CALL_MS`, then a round trip to the proxy), so every load that starts on the bridge in that window fails, not only the one that met the 407. A proxy whose challenge is NTLM or Negotiate (`signIn(true)`: the bridge read its `Proxy-Authenticate` headers) authenticates each connection and remembers no client, so no retry can pass it: its block never lapses, and the setting stays on `{ mode: 'system' }`, where Chromium answers the challenge itself, for as long as the setting is the same one. *Provisional*: the interval is a guess, and a measured need would settle it. A sign-in met while an apply is in flight wins over the apply: the pass that finishes sees the setting already blocked and does not point the sessions back at the bridge.

**A system script is copied by wrapping its text, and the wrapper is what keeps a routed name off the script's proxy.** `pac-wrapper.ts` builds
a script of Orivon's own and hands it to the sessions as a `data:` address. The system's text sits in it as one string of printable ASCII (each
other UTF-16 unit is a `\uXXXX` escape, so no charset or line terminator changes what it says), and runs once, through `Function`, inside a
closure of the wrapper's: the text cannot name the closure's variables, so it cannot reach the routed check or its table. Chromium reads the
global `FindProxyForURL`; the wrapper defines it as an accessor that cannot be redefined or deleted, and a text that assigns the name (bare, as
`this.` or `globalThis.`, in strict mode, through `eval` or `new Function`, inside `with`) hands the setter its function, which is the one
wrapped. The routed check compares characters by index against both spellings of every routed suffix and calls nothing on the host or on a
prototype, so a text that replaces `String.prototype` or `Array.prototype` methods changes nothing; it drops every trailing dot of the host
(Chromium hands a script the host with the root dots kept, in lower case), reads the full stops of other scripts (U+3002, U+FF0E, U+FF61) as dots, as the router does (`OTHER_STOP_CHARACTERS`, written into the text as escapes, so that it stays ASCII; Chromium's URL parser maps them to a dot before any script is asked, so this closes a spelling no page reaches, and a test holds the router, the script, the fence and the check equal on every code unit between two labels), reads a suffix followed by an empty label (`name.eth..x.`) as routed too (the
resolver rules refuse that spelling and `namesServedHost` reads it as the verifier's, and the guard puts such a name to the session, so a wrapper that
left it to the text would run the system's script with it) and treats a host that is not a string as routed. A text that does not
compile, throws while it loads, defines no function, throws when asked or answers with anything but a string of ASCII answers `DIRECT`,
as Chromium's own session does for a script that fails (the copy is applied as a mandatory script, which would fail the request itself on
an answer Chromium cannot read, where the session's own config falls back to `DIRECT`), so a broken text cannot send anything to a proxy
either; a load that failed is final, so a function assigned later (from a promise the
text started) is not taken. A text does not see the wrapper: the stack, `caller`, `arguments.callee` and `prepareStackTrace` frames reach only
strict functions, which hand out neither the function nor its `this`. Measured in Chromium's PAC context: it honours a non-configurable accessor
for `FindProxyForURL`, runs `Function`-compiled code with the helpers (`dnsResolve`, `isInNet`, `shExpMatch` and the rest) as globals, and
makes a new context for each `setProxy` of a `data:` address. The size of the address is no limit: addresses up to 16,000,054 characters
(12 MB of script, answered by the script) applied, and the longest one `pac-fetch.ts` can lead to is 8,390,482 characters (a megabyte of
control characters, each escaped as six). `pacDataUrl` refuses anything that is not ASCII, because base64 of Latin-1 would change what a
character says. The text runs as the body of a function, not as a top-level script, so its `var` and function declarations are local
to it and not properties of the global: a script that reads one back through `this` or `globalThis` sees something else than it does
in Chromium's own context. **A copy can send one host direct where Chromium proxies it**: a branch for a single host that reads such a
variable through `this` throws in the copy, so the copy answers `DIRECT` where Chromium's session answers the proxy. That fails open, for
ordinary hosts only (a routed name is `DIRECT` before the text runs), and the check cannot see it, since it asks only its canary hosts
(`example.com` over http and https).

**The plain copy cannot name a domain, and the composed script is rebuilt whenever the names move.** The manual copy carries the computer's own exceptions as they are: a name on the integration path is no exception in it, and no list of suffixes is fixed at launch. A resolver installed, moved or switched while the browser runs changes the router's table: `NAME_ROUTER.onChange` starts a pass at once and the two-second question compares what the script is composed under
(the front's port, the router's sets, the path of every other name), so the composed script gains the domain within a pass and the sessions are set to it again (`systemChanged`).
The plain copy, which a setting keeps where the front does not listen or the composed script does not pass its check, cannot name it, and neither can a session that has not
taken the composed script yet: until then the fence on every session (`../name-fence.ts`, held by `../name-hold-guard.ts`) cancels the request before any lookup and before any proxy or script is asked where it goes.
It does so for a host the router puts on the integration path that the session's own current script does not send to the front (the routing each composed config was made under is
`routingOf`). A script's wrapped text is made
once per text (`built` is keyed on the text alone), and a composed script once per set of inputs (`createNameComposer` keeps the last two, since a text is up to 8 MB).

**A proxy the start names is read as the computer's settings, and is where the sessions fall back to.** `createProxyMirror` is given `fallback` in place of `{ mode: 'system' }`: the start's config, which `read` has turned into settings and which the session `systemAnswer` asks is set to (Chromium's own answer for the start's proxy). Everything above then holds with "the system's own config" read as the start's: a composed script is checked against it and kept beside it as the plain copy, the settings that cannot be composed keep the plain copy of a manual proxy, and a script that cannot be fetched, a search that may find a script, and no front stay on the start's config as it was given.

**One composed script is tried first, wherever the name front listens.** `name-script.ts` writes a script of Orivon's own from the computer's setting and the routing: a host the router sends to the integration path
answers `PROXY 127.0.0.1:<front>` and nothing after it (a `; DIRECT` would send the name on when the front is down), and every other host the computer's answer. The base is no proxy and automatic detection that Chromium's
own answer shows finds none (`DIRECT`), a manual proxy, or the system's script (wrapped as `pac-wrapper.ts` always did, its routed check now the name test). The manual base is not handed to Chromium as `fixed_servers`, because a PAC script
answers for every host and Chromium's bypass list is written for its own matcher, so `proxy-rules.ts` and `bypass-rules.ts` read both strings into the answer each scheme gets and a closed set of bypass rules (`<local>`, a host pattern with `*` and `?`
with an optional scheme and port, an address block), measured on Chromium 152 through `session.resolveProxy`; their tests hold the table of the measured answers and name the cases of Chromium's
`proxy_bypass_rules_unittest.cc` they follow. What the script cannot say as Chromium does is refused, and the setting keeps the plain copy: `<-loopback>` (a script is never asked about loopback and link-local hosts), a scheme with a block, an address with a scheme and no brackets,
a numeric last label other than a dotted address, and a proxy address Chromium reads another way (port 0, a space, a host outside ASCII). An address with colons and no brackets matches no host in Chromium, whether bare (`::1`, which GNOME lists by default) or behind the `*` KDE's reader puts in front of it (`*::1`, which KDE lists by default beside `localhost` and `127.0.0.1`; measured on 152 with the lists `*::1`, `*2001:db8::1` and `localhost,127.0.0.1,*::1`, which answer as the empty list and as `localhost` do), so it is skipped and the setting stays composed; the loopback it names is sent direct by Chromium before any list is read. The loopback and link-local hosts Chromium sends direct before any script runs need no rule. None of the
script's text calls `dnsResolve`, `isInNet` or `myIpAddress`, so the names it routes are never put to anything that could resolve them.

**A developer run's names are answered `DIRECT`, because only the launch's own clause carries them to loopback.** `../../dev/eth-resolver.ts` maps each name of the names file to a loopback port with a `--host-resolver-rules` clause,
and Chromium applies a clause to a request it resolves itself, never to one that goes to a proxy. Those names end in `.eth`, which is on the integration path, so the router alone would send them to the name front, whose chain does not know them.
`name-feed.ts` hands the exact names to the script (`developerHosts`) and `kindOf` answers `DIRECT` for one before any other test. The match is the name and nothing else, in either case: a name under one, its parent, and its
root-dot spelling, which no clause maps and the resolver rules refuse, go to the front like any other `.eth` host. A run with no developer names adds no statement to the script, so nothing about them appears in its text.
The bridge's config bypasses the same names for the same reason, and the hosts the launch's own clauses map to a non-public address (`../launch-mapped-hosts.ts`; why that widens nothing: `DESIGN.md`): a session set to it resolves such a name itself, the clause maps it, and it never reaches the bridge.

**A composed script is applied only after it answers as Chromium does, on the hosts it leaves to the computer.** The check asks `orivon-system-check` (set to the candidate) and `orivon-system-proxy` the two ordinary sites, up to three hosts the exceptions cover and one just outside each (a block's neighbour, a
domain's near miss), and accepts only when every answer is the same. A probe of this check is never a host on the integration path or a developer run's name, since asking Chromium's own session about it would run the system's script with the name; where the script would answer for
every ordinary name (`*` above the engine) the two sites are replaced by an address of the documentation block, which no domain claims. Two other probes ask Chromium's own session about constant hosts that `*` above
the engine puts on the integration path: the sample of the ordinary address every 2 s, and the plain-copy check's hosts made from the exceptions. They carry no browsing, and the system's script runs with them. A check that differs, or a script that cannot be composed, leaves the setting on the plain copy (checked the same way), then on the system's own; one that got no answer
keeps what is applied while Chromium's answers have not moved, except that a change of the router is never kept waiting: the routing is composed again at once over the base already checked, and applied, at the start of
the next pass (`recompose`), so the sessions follow the router while a check cannot finish, and a check that gets no answer is not asked again in every pass. `status()` says which: `config` (`composed`, `copied`, `system`), `composedFrom` (`direct`, `manual`, `script`, `discovered`), `check` (the composed script's last result, kept beside a plain copy that took its place), and `bytes`
(its size, never its text, which may hold a proxy's password), and the route subsystem adds how many sessions are on each kind. The name relay reads the exceptions it keeps from `copiedConfig()`, the plain copy of the manual settings, not from the composed script.

**A text without the literal `FindProxyForURL` is refused by Chromium and run by the wrapper.** Chromium's decider refuses a script that does
not contain that string anywhere (`LooksLikePacScript` in `net/proxy_resolution/pac_file_decider.cc`, read in Chromium's source; measured in
Electron 44.9.3: a `pac_script` session gives no answer for a text that names its function as `this["Find" + "ProxyForURL"]` or by an escape
(`\u0046indProxyForURL`), and the proxy for one that holds the name only in a comment). The wrapper compiles such a text and takes the function
it assigns, so a copy of it answers a proxy where Chromium's own session fails and goes direct. The check sees the difference on its canary
hosts, unless the text answers by host: then an ordinary host goes to a proxy that Chromium's session would not use. A routed name is `DIRECT`
either way.

**The script is fetched by a session of Orivon's own, direct, and only from the address the system names.** `orivon-pac-fetch` lives in memory, is
set to `{ mode: 'direct' }` before its first request and is marked as one that sets a proxy of its own, so the fetch goes through no proxy
(the script's own, a tunnel or the mirrored one). It sends no cookies or credentials, caches nothing, takes only `http:` and `https:` and an answer with status 200, follows no redirect, and stops at a megabyte (one byte more fails, as in Chromium) and at 30 seconds.
A redirect is refused where it is met, which Chromium does not do: a session's `fetch` cannot show where a redirect leads before it goes (the response's address is empty, measured on 152, and `redirect: 'manual'` ends the call without the target), and a second
request to a host the network chose, an integration-path name among them, would be a lookup on the computer's DNS. Following one only to the same host would need a request that raises the redirect to be judged (`net.request` with its `redirect` event), which a script behind a
redirect has not yet needed; the setting is then left to the bridge as any script that could not be fetched (`unfetched`) and Chromium reads the script by its own fetch, so nothing is lost but the copy. *Provisional*, until a computer is found whose script address redirects. The text is decoded by the
charset the answer names, else by a byte-order mark, else as Latin-1 (what Chromium does); a failure is one word (`scheme`, `credentials`,
`status`, `size`, `time`, `network`, `charset`, `redirect`) and carries neither the address nor the text.

**The script is fetched again when the copy could be out of date, and Chromium's own session is told to read it again when the text changed.** A fetch
is due for a new address, once the text is half an hour old, when Chromium's answers changed and the last attempt is 20 seconds old, and once more
in the same pass when the copy and Chromium's answers differ and no fetch has been made in that pass. Chromium's own session notices an edit of a
script at the same address late or not at all (measured: nothing within 150 seconds), but `forceReloadProxyConfig` on it makes it fetch the script
again (measured), so a changed text, and a difference that stays, have the mirror ask for that before the check, once per pass. A fetch that fails
keeps the last text for the same address; with none, the sessions stay on the system's own. The text is forgotten when the settings stop naming a script.

**A script that answers differently at every question stays with the system, and costs one pass per read.** A copy that answers by the clock or
at random seldom agrees with Chromium's own answer (`disagrees`), though a counter in step with the two questions of a pass can agree, and the
copy is then as harmless as any other: it sends no name on the integration path to a proxy. The 2-second question sees such a change every time. A change in Chromium's answers with
the settings the same starts a pass only once a minute, so the reads of the settings (a process each) stay at the 30-second pace, with one fetch
and one reload of Chromium's session at most per pass.

**Each GNOME rule is what Chromium's GSettings reader makes of the key, measured.** `use-same-proxy` and the HTTP server's `enabled` switch are
not read at all; a server with an empty host is unset; a `socks` server is SOCKS5 and answers for every scheme with no server of its own;
`ignore-hosts` entries match as Chromium matches a bypass rule written the same way (`*.corp.test` and `.corp.test` match `www.corp.test` and
not `corp.test`; `corp.test` alone matches that host only). A name on the integration path is no exception: the copy does not keep a name from the proxy by a rule, since a session set to it holds such a name (`../name-fence.ts`) and the composed script sends it to the front. An IPv6 address in the
list is passed as the system wrote it, since Chromium's own reader hands each entry to the same bypass-rule parser as it stands.

**Each macOS rule is what Chromium's `SCDynamicStoreCopyProxies` reader makes of the dictionary `scutil --proxy` prints, read from its source and measured on a macOS runner.** Only the top
level counts, never `__SCOPED__`, the copy each network interface keeps below it. A server counts when its `Enable` switch is non-zero and
it names a host; a server that is off has no host or port in the output, and an FTP proxy has no line at all and no effect on `http:` or
`https:`. The HTTPS server is an HTTP proxy for `https:` addresses, a port that is not printed is the scheme's default, and the SOCKS
server is SOCKS5 (`SOCKS5 127.0.0.1:1080`, for every scheme with no server of its own, `ws:` and `wss:` included), so its rule is
`socks=socks5://`. A script that is on beats a manual proxy beside it, since Chromium asks the script first, so it is `script`; but
macOS also turns its script on, at `http://wpad/wpad.dat`, when automatic discovery is ticked, and that is `detect`, never a script of the
person's. Discovery beside a manual proxy copies the manual part, which Chromium answers with when no discovery server is found, and the
check judges it. The exceptions are Chromium bypass rules, and the copy goes through the same parser as the system's own list: a list of
fourteen kinds of entry came out the same in both, one that holds `;` or `,` included, which both cut in the same place, so each entry is
passed as it stands. `169.254/16` changes nothing (link-local addresses bypass a proxy anyway), and `*.local` matches `printer.local`, not
`local`. `<local>` comes first exactly when "Exclude simple hostnames" is on: `http://intranet/` is the proxy's without it and direct with it.
A change made in the Network settings shows in `scutil --proxy` within a tenth of a second and in Chromium's answer a few milliseconds
later, so the delay a person sees is the mirror's own two-second question.

**Windows keeps the proxy in two forms, and Chromium reads them by a rule that is neither one alone, measured.** The values under
`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings` (`ProxyEnable`, `ProxyServer`, `ProxyOverride`, `AutoConfigURL`,
`AutoDetect`) are what most tools write; the `DefaultConnectionSettings` blob under its `Connections` key (flags 1 direct, 2 proxy, 4 script,
8 detect, then the three strings) is what Internet Options writes beside them. The values are the manual proxy's when `ProxyEnable` is on (with
no `ProxyServer` that is no proxy), or off beside a `ProxyServer` or an `AutoDetect` value of 0 (no proxy, whatever the blob holds); else the
blob is (`tests/read-windows.test.ts` holds each form). A script comes from the `AutoConfigURL` value or
from a blob with flag 4 and an address, and wins over a
manual proxy in both forms; a blob address under flag 1 is not used. A running session follows a change of either form at its next question.
Detection is reported from the `AutoDetect` value or the blob's flag 8, which of them Windows honours was not measured (the runners have no
detection server); beside a manual proxy it is marked on it (`detect`), for where no copy agrees (DESIGN.md). `ProxyServer`
and `ProxyOverride` pass as written, because `setProxy` reads them with the parser that reads them in `system` mode, and the override list is
split at the separators Chromium's Windows reader splits it at (`;`, `,` and white space), so no entry holds one. The machine policy that
makes the settings per machine (`ProxySettingsPerUser` 0) is `unsupported`; a blob cut short or of a layout this reader does not know is
too, and a blob of no bytes is no blob. `reg.exe` exits with 1 for every error it reports, a key or value that is not there among them, so
a query that exits with 1 reads as nothing set (for the Internet Settings key itself, which always exists, that is `unreadable`); a query that
takes too long is `unreadable` whichever it was, and the canary check judges what the rest comes to. A read starts three `reg.exe`
processes at once (about 26 ms of wall time and 14 ms of CPU each on a GitHub Windows runner), and the 30-second reads with the 2-second question
cost 0.6% of one core in all of Orivon's processes together over twenty minutes.

**When a read starts, and an unchanged one:** [`DESIGN.md`](DESIGN.md).

**Each KDE rule is what Chromium's `kioslaverc` reader makes of the key, measured.** Chromium reads `$HOME/.config/kioslaverc` for KDE 5 and 6,
the `XDG_CONFIG_DIRS` below it, and `$KDEHOME/share/config` alone when `KDEHOME` is set; it never looks at `XDG_CONFIG_HOME`, though KDE
writes there, so the reader follows Chromium and not KDE. Without `KDE_SESSION_VERSION` 5 or 6 Chromium takes the desktop for KDE 4 and
reads `~/.kde` or `~/.kde4`, whichever changed last. The files are merged key by key, the later one winning, and an empty server in a later
file does not clear an earlier one. A line of 511 bytes or more, and a last line with no newline, are skipped. A server is `host port` or a
URL: the scheme and the credentials are dropped, and a `socks` server is SOCKS5 unless it says `socks4`. `NoProxyFor` entries are split at
commas and spaces, and Chromium turns every hostname among them into a suffix match by putting a `*` in front (`corp.test` is
`*corp.test`, which also matches `xcorp.test`); `setProxy` does not do that to the exceptions it is given, so the reader does, and leaves
a rule for an address, a block of addresses and `<local>` as it is. No `kioslaverc`, or no type in it, is no proxy (`none`): Chromium then reads the
environment, whose manual variables the bridge carries and whose `auto_proxy` script is not copied from here (the paragraph on the environment says why). Reversed exceptions, a type 4 (the servers are names of environment variables)
and a server or exception that could not be written into a rule are `unsupported`.

**The environment is read as Chromium reads it, `auto_proxy` before all the others, measured.** The source is `environment` on a desktop Chromium reads no proxy settings of its
own for (XFCE, LXQt, any other, or none). `GetConfigFromEnv` (`net/proxy_resolution/proxy_config_service_linux.cc`, read at Chromium 152.0.7977.167) looks at `auto_proxy` first and returns at once, so measured in Electron
44.9.3 on a session on `{ mode: 'system' }`: the script's answer holds for `http:`, `https:`, `.eth` and `.eth.` alike; it wins over `http_proxy`, `https_proxy` and `all_proxy` beside it; and `no_proxy` does not apply to it. The name is taken in lower case, else upper case
(`AUTO_PROXY` alone works; both set, the lower case wins), and a variable that is set and empty is set: it shadows an upper-case one that holds an address, and it is automatic
detection, which beats the manual variables beside it (`DIRECT` against `PROXY` without it), so it is `detect` and stays on `{ mode: 'system' }`. A value that is not an address Chromium can parse
(a path, an address with no scheme, white space) leaves a configuration with nothing in it: the script is never asked for and every request goes direct (`none`). An address with spaces
around it works, as does an upper-case scheme; one with `user:password@` is fetched without them by Chromium, and refused by `pac-fetch.ts` (`unfetched`). The value is read from `process.env` once, since a
running process's environment does not change and Chromium reads it once as well. Without `auto_proxy`, a manual variable (`all_proxy`, `http_proxy`, `https_proxy`, `ftp_proxy`, `socks_proxy`, `SOCKS_SERVER`, in either
case, one set and empty counting as none) is `unsupported`: the bridge carries it once it listens, and until then the sessions stay on the system's own config, where the fence holds a name on the integration path; and with none of them set there is no proxy (`none`), composed
over DIRECT like every other. **Chromium also reads the environment when the desktop's own reader gives it no proxy.** Measured with
`auto_proxy` set: GNOME in mode `none` answers `DIRECT`; GNOME in mode `manual` with no server, or in mode `auto` with an address that does not parse, and KDE with no `kioslaverc` or with no
proxy type in it, answer with the script; KDE with type 0 answers `DIRECT`. The GNOME and KDE readers report those cases as `none` (or a `script` of the desktop's own that cannot be fetched), and `none` there is composed over DIRECT only when the environment sets no proxy variable
(`auto_proxy`, in either case and even empty, or a manual one): where one is set the sessions stay on the system's own config, and a script or proxy behind it is the computer's. Windows and macOS never read the environment.

**The report says which word, never which address.** `mirror-status.ts` holds the source (`gnome`, `kde`, `windows`, `macos`, `environment`), what the read came to (`manual`,
`none`, `script`, `detect`, `unsupported`, `unreadable`, `unknown`), whether the sessions are mirrored or on the system's own, and why. The address of a script and its text reach neither the log nor the report.
`gsettings` prints an `authentication-password` line, and a KDE server entry can hold `user:password@`, so no output is logged and neither parser has a field a password could reach.
