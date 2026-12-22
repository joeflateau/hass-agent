# Release signing

Joe, December 22, 2026: "make sure hass agent is signed and that signing carries
the permissions between updates".

## What has to be true

Someone who allows HASS Agent under **Privacy & Security** once does not have to do
it again after an update.

macOS remembers a permission together with the program's _designated requirement_.
For an ad-hoc signature that requirement is the hash of that exact build, so every
update looks like a different program. With a Developer ID signature it is the
signing identifier plus the team, which stay the same from one release to the next.

| #   | Rule                                                                                                    | Checked by                                                                         |
| --- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Every released executable has the identifier and team in [`signing.json`](../signing.json).             | `scripts/verify-signature.sh`, run when signing and again on the packaged archives |
| 2   | A release without the certificate fails. It never falls back to ad-hoc.                                 | `scripts/signing.test.ts`                                                          |
| 3   | The installer refuses a download that is not signed as rule 1 says, before touching the installed copy. | `installer.test.ts`                                                                |
| 4   | Local and pull request builds stay ad-hoc and never see the certificate.                                | `scripts/signing.test.ts`                                                          |

**Never change `signing.json` casually.** A new identifier or team makes every user
grant their permissions again. The first signed release does this once, because
earlier releases were ad-hoc. A renewed certificate from the same team does not.

## How releases are signed

`release.yml` builds with `signed: true`. That job uses the `release-signing` GitHub
environment, which holds `MAC_DEVELOPER_ID_P12_BASE64` and
`MAC_DEVELOPER_ID_P12_PASSWORD`. Limit that environment to `v*` tags and `main`. The
certificate goes into a temporary keychain that is deleted at the end of the job.

Releases are not notarized and do not use the hardened runtime. The installer
downloads with `curl`, which does not mark files as quarantined, so macOS does not
ask for notarization. A copy downloaded with a browser may still be blocked.

## Proof

December 22, 2026, Mac mini, macOS 26.7.4. Two different builds of a small stand-in
program were signed as rule 1 says, installed at one path with the installer's
`mv -f`, and started by `launchd`, as HASS Agent is. Joe allowed the first one.

| Installed build                                      | Accessibility     |
| ---------------------------------------------------- | ----------------- |
| Signed build A, before being allowed                 | not allowed       |
| Signed build A, after Joe allowed it                 | allowed           |
| Replaced by signed build B                           | **still allowed** |
| Replaced by an ad-hoc build with the same identifier | not allowed       |
| Signed build B, then A again                         | allowed           |

A separate helper program that the stand-in started had the same answer every time,
so a helper started by HASS Agent uses HASS Agent's permission.

Not yet shown: a real release signed on GitHub, and a real HASS Agent update. The
test builds were signed with the same certificate by a different tool (`rcodesign`),
without a timestamp. Apple's `codesign` accepted them against rule 1.
