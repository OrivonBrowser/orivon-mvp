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
