# ADR-0302: Orivon updates itself, only from a release an offline key signed

- **Status:** accepted
- **Date:** 2026-12-29
- **Type:** security
- **Decided by:** owner

## Decision

An installed Orivon downloads a newer release in the background and installs it when the last Orivon process of the
install closes, or at the next start when the last run ended without installing. Nothing is asked. The person can turn
it off (`updates.install`), and can restart into a release that is ready. What is installed is a package whose SHA-256
and size appear in `orivon-update.json`, a list that an Ed25519 key held offline by the maintainer signed
(`orivon-update.json.sig`, over the exact bytes of the list). The public half is in
`build/update-signing-key.pub.pem`, which may hold several keys, so a key can be rotated in before the old one is
retired.

- **Source.** The release is read from `latest.orivonstack.eth`, which Orivon resolves and verifies itself. When that
  does not answer, or lags GitHub's newest signed release by more than a day, the person is asked once per version
  whether GitHub may be used; a yes is remembered (`updates.github`). Both sources are held to the same signature.
- **Who is not updated.** A Microsoft Store install, a run from source, a package manager other than our `.deb`, a
  folder that cannot be written, and a Windows install for all users. They are told of the release and offered the
  download pages, as is a version whose install failed twice or that stays unsigned for three days.
- **How a copy is replaced.** An AppImage, an unpacked folder and a macOS app are swapped by renames from a copy made
  ready beside them, the old one put back when the second rename fails; the Windows installer runs silently; a `.deb`
  is installed by a small helper that runs as root through polkit, without a password for the person at the computer,
  and checks the signature, the hash, the package name and that the version is newer, itself.
- **The restart.** Restarting goes through the ordinary quit, and the next start brings the windows and tabs back.

`.github/workflows/update-packaged.yml` holds each of these to it: an installed package of a test build replaces itself
with a newer one, on Linux (the AppImage, the one-line install, the `.deb`), Windows and macOS.

## Context

Orivon checked for a release and told the person, and installed nothing, because unsigned `electron-updater` verifies a
hash fetched from the same host as the binary: a stolen GitHub token would be a remote-code-execution channel into
every browser. Signing the list with an offline key removes that channel, and the owner asks that every installed
Orivon be updated by itself when a release ships.

## Alternatives considered

- **`electron-updater`.** Its trust is a hash on the same host as the binary. It needs Developer ID signing for
  Squirrel.Mac and would be a second source beside the name.
- **The signing key as a CI secret.** The token that publishes a release could then also sign it: the compromise this
  exists to remove.
- **Ask before each install.** People who do not answer stay on an old Chromium; the switch keeps the choice.
- **An apt repository.** It updates the `.deb` alone, and every other package needs this design anyway.

## Reasoning

A person who installs Orivon has already trusted the maintainer's key once, by installing a build that carries it.
The signature covers hashes, so the transport does not matter: an IPFS copy and a GitHub copy verify the same way.
Installing at close interrupts no one.

## Consequences

- **Key custody.** The private key signs after each release job. Losing it ends updates until people install a build
  with a new key by hand. There is no revocation list (*provisional*): a leaked key is answered by a release carrying a
  new key, which its holder can sign too, and by asking people to reinstall.
- **What a stolen GitHub token or a hostile name can do:** withhold updates (a freeze), or make an install fail. It
  cannot install its own package, nor an older version: a changed package fails its hash, a changed list its
  signature, and only a newer version is installed. A frozen name is left for GitHub after a day, and only if the
  person allows it. A token can also publish a release of a higher version that no key signed. A copy that updates
  itself installs none of it, and after three days asks only that the person check `https://orivonstack.com/`, with no
  button to the release. A copy that does not update itself (the switch off, or an install that cannot replace itself)
  asks with a download button for GitHub, so there the token reaches whoever downloads and runs the package.
- **What signing does not cover.** The maintainer signs what the release holds when the script runs; a package replaced
  before then is signed too. `ipfs.json` must agree, and closing the gap needs reproducible builds.
- **The `.deb` helper runs as root** on any request of an active local session. It accepts only a signed, newer
  `orivon` package, so what it can be made to do is install an official release. The package's maintainer scripts run
  as root with it.
- **The package can be replaced between the check and the install** by a process of the same user, which can already
  run whatever it likes as that user. The `.deb` helper works on its own root-only copies.

## Reversibility

- **Cost to reverse:** moderate. The key and the list format are read by every installed browser, so a change of format
  means serving the old one for a while.
- **What would make us revisit:** a second key holder, which wants a threshold or a revocation list; an install path
  that fails on a real system.
