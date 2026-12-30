# Why the Windows setup program is as it is

## What Windows does with an installer

Measured on Windows 11 25H2, Server 2022 and Server 2025, each file marked as downloaded from the internet:

| File | SmartScreen | Smart App Control on |
|---|---|---|
| 7-Zip's installer: unsigned, the same bytes downloaded by very many people | starts | starts |
| `rustup-init.exe`: unsigned, less widely known | starts | refused |
| Orivon's installers of three releases: unsigned, 48 to 244 downloads each | warned about | refused |
| The Microsoft Store's own installer for Orivon: signed by Microsoft | starts | starts |

An unsigned file is judged by its hash. Microsoft says it takes "several weeks and hundreds of clean installs", and that
each new version starts from nothing. One release of Orivon does not get that many Windows downloads; one file
that stays the same gathers those of every release.

- **SmartScreen looks at files marked as downloaded** (the Mark of the Web), which a browser adds. A program that
  downloads another does not add it, and the known setup programs do not: so only the setup program itself is
  judged. This hides nothing. The antivirus reads the package when it is written and again when it starts.
- **Smart App Control looks at every program that starts**, marked or not. The setup program can earn its way in; the
  package cannot, being new with each release. Where it is on, the program offers the Microsoft Store, which has the
  same browser signed by Microsoft. A certificate on the package would end this, and the list then drops the line.

## Alternatives

- **A certificate alone.** It lets a program past Smart App Control, and its owner earns a name with SmartScreen over
  many files instead of one. It does not remove SmartScreen's warning on the first day, and it costs money each year.
  It goes together with this program, and is best put on before the first release of it: signing later makes a new file.
- **The Microsoft Store alone.** No warning at all, but Microsoft then decides whether and when a version goes out.
- **NSIS, which Orivon's installer is made with.** Its downloader and its signature check are extra DLLs unpacked and loaded
  at run time, and some antiviruses flag what NSIS makes because of what others made with it.
- **.NET, Go, Rust.** Larger, or with more false alarms on record. The program is C against Windows' own libraries.

## Like the ones that are trusted

Taken from the setup programs of Firefox, Chrome and Steam: one small native program, not packed or scrambled, with its
name, version and icon; no administrator asked for; a window that says what it does; the download in a folder of its
own, opened so that nobody can change it, checked, and started from that same open file; nothing left behind. It runs
no script and no command line, does not remove itself, adds nothing to the start of Windows and sends nothing about
the person. Steam's has kept its bytes for more than two years.

## Choices that outlive the program's author

- **Everything that may change is in the list**, and the list is believed for its signature, not for where it came from. A
  gateway, GitHub, a proxy or a new owner of a lapsed domain can keep a list back or serve an older genuine one, and
  nothing else. An older one is followed only when GitHub cannot be asked, and the Orivon it installs updates itself.
- **Two keys and four addresses**, because neither can be added later.
- **A list of its own**, not `orivon-update.json`: that one is written for the browser, which can be updated.
- **Certificates, proxies and TLS versions are Windows' own**, so they age with Windows and not with the program.
- **32-bit code**, which runs on every Windows, on ARM as well, and so can say that Orivon does not run there.
- **The window is a task dialog of Windows**: sharp, readable by a screen reader, usable by keyboard, with no code here.
- **A slow gateway is left for GitHub** after 30 seconds under 100 KB a second, and the download goes on from the same byte. The
  whole file is hashed at the end, so it does not matter who sent which part. A lost connection is waited for, five minutes
  from the last megabyte, and "Try again" goes on from what is there.
- **English only**, as the browser is. Windows itself translates Cancel and Close.
- **Started as administrator, its folder is Windows' own temporary one and closed to the person's other programs**, which could otherwise put a DLL
  beside the package. DLLs beside the setup program itself, in a full Downloads folder, are never looked at.

## Not covered

- Windows 10 is not among the runners: it is covered by Server 2022, which is built from the same generation (*provisional*;
  a run on a Windows 10 22H2 computer settles it).
- How many downloads the file needs before SmartScreen knows it is Microsoft's secret. Until then people see the warning
  they see today, once per download.
