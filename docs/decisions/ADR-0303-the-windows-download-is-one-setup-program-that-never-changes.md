# ADR-0303: The Windows download is one setup program that never changes

- **Status:** accepted; that the file carries no certificate is provisional until its first release, which fixes its bytes for good
- **Date:** 2026-12-30
- **Type:** product
- **Decided by:** owner for the idea and the order of the sources; AI recommendation for the rest

## Decision

People on Windows download `Orivon-Setup.exe`, about 300 KB, whose bytes are the same in every release. It reads a small list
that Orivon's offline key signed, from `latest.orivon.eth.limo` first and GitHub next, downloads the newest release's own
installer, checks its SHA-256 and starts it. Everything that may change is in the list; the program is committed
as it was built and the release workflow only attaches it. Where Smart App Control is on it offers Orivon in the Microsoft
Store instead. The versioned installer stays in every release, for people without internet, winget, the one-line
install and the browser's own updates.

## Context

Windows warns about an unsigned file until its hash is known, which Microsoft puts at "several weeks and hundreds of clean
installs", counted anew for every version. A release of Orivon gets 13 to 160 Windows downloads, so none was ever known, and each one
warned everybody. [`packaging/windows-setup/DESIGN.md`](../../packaging/windows-setup/DESIGN.md) holds what was measured.

## Alternatives considered

- **Keep one installer per release.** It never earns a name.
- **A certificate and no setup program.** It costs money each year, and a new signature is warned about as well until it
  is known. It is still the only thing besides the Store that lets the package itself past Smart App Control.
- **Only the Microsoft Store.** It never warns, and Orivon is there; but Microsoft then decides when a version goes out.
- **Have the program built with each release from the same source.** A newer compiler changes the bytes without anybody meaning to.

## Reasoning

The files Windows lets through without a signature are those whose bytes many people already have. One file for all releases
is the only way a project of this size gets there. Starting a package the program downloaded itself brings no second warning,
as with every known setup program, because the mark that asks for one is put on by browsers.

## Consequences

- **People see the warning until the file is known.** Nobody outside Microsoft can say how long that takes.
- **A mistake in the program cannot be mended** without starting again from nothing, so it does as little as it can, and
  its tests cover each way the work can go wrong.
- **Four addresses and the GitHub repository's name are kept for good.** `windows-setup.yml` asks them every week.
- **A second key exists**, whose private half has to be kept apart from the first. With both lost the program is dead.
- **A release that is not signed is not offered**: the program goes on installing the last signed one, which then updates itself.
- **Whoever holds a source can keep back a newer release**, or serve an older signed one. They cannot serve their own.

## Reversibility

- **Cost to reverse:** low for the project (link the versioned installer again); the copies people have keep working while the
  addresses answer.
- **What would make us revisit:** a certificate on Orivon's own files; SmartScreen still warning about the file after a thousand
  downloads; Microsoft judging a file by what it downloads.
