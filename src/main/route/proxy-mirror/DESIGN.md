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

**Chromium is asked while a read is under way, and a proxy it names is told before the read ends.** A read may take a minute (PowerShell,
below), and a node that runs without a proxy must hear within seconds that there is one. When Chromium's answers for the two ordinary
addresses move, the listeners get a pass at once with the new answers and a status that tells nothing (`unknown`, `starting`), so a name is
held rather than put to a session that may now run a script. A read that began before the move may have found the settings of before: another
goes after it, and nothing is told until that one has ended. A read that is only slow moves nothing and holds no name. Answers that
move with the same settings (a script that goes by the clock) start one more read and then none for a minute, as between two reads.

**One failed or late read is not a finding.** The first read has 3 seconds; it is made again at once with 10 seconds, and then after 1, 2, 4, 8 and 16 seconds. A
time limit counts only time main could answer in (`../awake-timer.ts`): a stalled main reads what a program printed when it is back,
so the stall is not the program's. While a session on the system's own config has nothing to be judged by (that second read, a read
being checked, or no recent answer of Chromium's about detection), the guard holds a request for a name until the next finding, for at
most 20 seconds (`../system-code.ts`): the name is neither put to the session nor refused meanwhile, and the last reading is never used
to send it. A load refused because nothing could be told is made again in the same tab once it can
([`../../sad-tab/load-error-watch.ts`](../../sad-tab/load-error-watch.ts)). After three failed reads in a row the log says the settings
cannot be read and a name no longer starts a read of its own; neither Chromium's answer for ordinary addresses nor an earlier run's
reading stands in, since a script turned on since, or one that answers `DIRECT` for those addresses, would be shown the name.

**A disagreement refuses no name where no code of the system's can run.** Manual settings that name no search for a script name
neither a script nor detection, so where no copy of them agrees with Chromium's answer, asking the system's session which proxy
would carry a name runs nothing: the guard asks it, and refuses only what it says a proxy would carry. Both reads of a pass must say
so. GNOME and KDE settings that give Chromium nothing have it read the environment, so a script named there still counts. A script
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
