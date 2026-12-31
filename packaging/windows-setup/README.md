# `packaging/windows-setup/`: the Windows setup program

`Orivon-Setup.exe` is what people download to install Orivon on Windows. It finds the newest release, downloads that
release's own installer (`Orivon-Setup-<version>-x64.exe`), checks it and starts it. **Its bytes never change**, so that
Windows, which judges an unsigned file by its hash, comes to know it. [`DESIGN.md`](DESIGN.md) says why each part is
as it is, and [`ADR-0303`](../../docs/decisions/ADR-0303-the-windows-download-is-one-setup-program-that-never-changes.md) is the decision.

## Never change the committed file

`Orivon-Setup.exe` and `Orivon-Setup.exe.sha256` are released as they are. A new icon, a fixed typo, a newer compiler or a
signature makes another file, which Windows treats as unknown: every person is warned again until it has earned its name
anew. What can change without it: everything in the signed list below, so the package, its name, its arguments, the
addresses it comes from, the Windows versions it is for and the words for the others. Replace the file only when the
one people have cannot install Orivon any more, and then expect the warning.

## What is here

| File | What it holds |
|---|---|
| `Orivon-Setup.exe`, `.sha256` | The released program and its hash. The release workflow attaches this file and builds none |
| `src/main.c` | The window, the four addresses of the list, and the order of the work |
| `src/list.c` | Reads the signed list; `src/keys.h` holds the two public keys |
| `src/http.c` | HTTPS through Windows (WinHTTP), going on where a download broke off |
| `src/package.c` | Downloads the package into a folder of its own, holds it, checks its SHA-256, starts it, removes it |
| `src/log.c` | `%TEMP%\Orivon-Setup.log`, the last run |
| `src/setup.rc`, `setup.manifest`, `setup.ico` | Version, icon, no administrator, sharp on any screen |
| `build.ps1` | Builds it with Microsoft's compiler, the same bytes each time for one version of the compiler |
| `tests/scenarios.mjs` | Everything that can go wrong on the way, with the program built for a test key |
| `tests/real.mjs` | The released program with a real release: no warning from Windows, and Orivon runs |
| `tests/orivon-setup-0.2.2.txt` | A list Orivon's key signed, with which `real.mjs --list` proves the committed file itself |
| `tests/published.mjs` | What the four addresses serve today |

[`windows-setup.yml`](../../.github/workflows/windows-setup.yml) runs them on each Windows there is a runner for, the
scenarios in four parts side by side (`--part 1/4`; `--only 'Cancel|proxy'` picks some), and `real.mjs` and `published.mjs` every week against
what is published once a release carries the program. `scenarios.mjs` changes the hosts file, the trusted certificates and the registry: never run it on
a computer somebody uses.

**What it may depend on.** Windows' own libraries, and [`vendor/monocypher/`](../../vendor/monocypher/) for the
signature. **What must never go in:** a private key; an address or a rule that could sit in the list instead.
**Durable**, not tied to Electron.

## The signed list, `orivon-setup.txt`

[`setup-list.mjs`](../../scripts/release/setup-list.mjs) writes it and `sign-update.mjs` signs it for each release. Every
copy ever downloaded reads this format, so a word may be added (an unknown one is skipped) and none may change its
meaning.

```
orivon-setup/1 <Ed25519 signature, 128 hex digits>
version 0.3.0
serial 300000
title <heading for a person whose Windows no package is for>
otherwise <what to tell them>
page <https page behind the button that offers more help>
smart-app-control <https page offered where Smart App Control is on>
package <file name>.exe <bytes> <SHA-256>
for <x64|arm64|x86> <lowest Windows build>
arguments <put before the person's own>
from <https address>
```

- The signature covers `orivon-setup/1`, a line feed and everything after the first line. At most 64 KB.
- The gateway's list is compared with GitHub's, and the one with the higher `serial` is followed: a gateway that lags, or is made
  to, does not hold anybody at an old release.
- `title`, `otherwise` and `page` can say anything one day, a new setup program included: name no Windows in any `for` line.
- Words that belong to no package may stand anywhere. The first `package` with a `for` line naming this computer is taken; `for`, `arguments` and up to eight `from` lines
  belong to the package above them. The `from` addresses are tried in order.
- `smart-app-control` is left out once the package carries a certificate Windows trusts.

## The addresses

Asked in this order until one gives a list signed by either key. **All four have to keep answering for as long as
anybody has the program**, or be answered by somebody who holds a key:

1. `https://latest.orivon.eth.limo/orivon-setup.txt`
2. `https://github.com/OrivonBrowser/orivon-mvp/releases/latest/download/orivon-setup.txt`
3. `https://github.com/OrivonBrowser/orivon-mvp/releases/download/windows-setup/orivon-setup.txt`, a standing
   pre-release that always holds the last signed list, for the time between a release and its signature
4. `https://orivonstack.com/orivon-setup.txt`, Orivon's own domain, from which the list can name any new place

Renaming the GitHub repository keeps 2 and 3 working only while nobody takes the old name.

## The keys

`build/update-signing-key.pub.pem` signs every release. `build/spare-signing-key.pub.pem` signs nothing until the first one
is lost or stolen: its private half is kept apart from the first. With both lost, the program can never install
again. A stolen key can make the program install anything until all four addresses are out of the thief's reach.

## Exit codes

The installer's own once it has run; 1 when the person cancelled; 2 when nothing could be installed. `/S` shows no
window and is handed to the installer with everything else on the command line.
