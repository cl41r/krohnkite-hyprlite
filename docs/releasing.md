# Releasing Kröhnkite

A release is a commit on `master` and an annotated tag on that same commit.
There are no release branches: `master` is what was shipped plus the fixes
released since, `dev` is what is being worked on, and tags mark the shipped
points. A package is a release package exactly when it is built from the commit
a tag points at; a fix package is built from the fix commit on `master`.

## Branches

| Branch | Purpose |
| --- | --- |
| `dev` | Ongoing work. Every feature lands here. |
| `master` | What has been released, plus fixes that are released the moment they land, see [Fixes](#fixes). Only fixes and release commits move it forward. |
| `support/X.Y.Z.W` | Optional. Only for backporting fixes to an already released version, see [Hotfix](#hotfix-for-an-already-released-version). Created on demand, never at release time. |

Features reach `master` only as part of a release, when `dev` is merged into it
as described below. Fixes are different, see [Fixes](#fixes).

## Fixes

A fix does not wait for the next release and does not go through `dev` or a
pull request. It is committed on `master` and pushed straight away:

```sh
git switch master
git pull --ff-only
# apply the fix, with its tests and checks
git commit -m "fix(scope): what it fixes"
git push origin master
```

The tree on `master` is therefore what users get from `git clone` and from the
system install, so every fix is expected to be installable on its own. Builds
from such a commit are `krohnkite-<last tag>-git_<rev>.kwinscript`, see
[Package names](#package-names). Port the fix into `dev` as well, otherwise the
next release line does not contain it: `git switch dev && git cherry-pick <fix>`.

## Cutting a release

1. Make sure `dev` builds and passes the checks:

   ```sh
   go-task test
   ```

2. Merge `dev` into `master` and confirm the tree is clean before you touch
   anything else:

   ```sh
   git switch master
   git pull --ff-only
   git merge dev
   git status --short
   ```

3. Group the changes into release notes before tagging, while the impact is
   still fresh. Follow `docs/releases/0.9.11.1.md`: a summary paragraph,
   Highlights written for users, Fixes, Compatibility and Notes. Add the
   matching changelog block to `docs/kde-store.md`.

4. Commit the release and tag it:

   ```sh
   git add docs/releases/X.Y.Z.W.md docs/kde-store.md
   git commit -m "chore(release): prepare X.Y.Z.W"
   git tag -a X.Y.Z.W -m "Kröhnkite X.Y.Z.W"
   ```

   Tags have no `v` prefix here: `git describe` feeds the package version and
   the file name, so `v0.9.11.1` would leak the `v` into both.

5. Build the package from the tagged commit:

   ```sh
   go-task package
   ```

   Because `HEAD` is the tagged commit, the file is
   `builds/krohnkite-X.Y.Z.W.kwinscript`. The same name is what users see on
   Codeberg and the KDE Store.

6. Publish `master` first, then the tag, so the tag never points at a commit
   that is missing on the remote:

   ```sh
   git push origin master
   git push origin X.Y.Z.W
   ```

7. Create the Codeberg release titled `Kröhnkite X.Y.Z.W` with the body from
   `docs/releases/X.Y.Z.W.md` and attach the built package, then update the
   changelog block of the listing on the KDE Store.

8. Bring `master` back into `dev` so the release commit is part of the next
   release line:

   ```sh
   git switch dev
   git merge master
   ```

## Package names

`taskfile.yaml` names the package from the commit it was built from:

| Commit | Package |
| --- | --- |
| The commit a tag points at | `krohnkite-<tag>.kwinscript` |
| Any other commit on `master` or `main` | `krohnkite-<last tag>-git_<rev>.kwinscript` |
| Any other commit on another branch | `krohnkite-<last tag>-<branch>_<rev>.kwinscript` |

Only the first row is a release package. Builds from a fix commit on `master`
are the packages fixes are distributed as, see [Fixes](#fixes). Builds from any
other branch are development builds and must not be uploaded as releases.

`metadata.json` in the package records the package version and the build
commit, which KWin shows as `Krohnkite (<rev>)` in System Settings. The version
is taken from `git describe`, so it follows the tag without a separate bump.

## Version numbers

Stick to four components, `X.Y.Z.W`:

- `X.Y` — a milestone release that changes what the project is, such as a new
  KWin major requirement or a layout rewrite.
- `X.Y.Z` — a release with new features or behaviour changes (0.9.10.0,
  0.9.11.0).
- `X.Y.Z.W` — fixes and small additions on top of a milestone (0.9.11.1).

The numbers do not decide whether a branch is created; only a need to patch an
old release does.

## Hotfix for an already released version

Needed when users stay on an older release, for example a fix for `0.9.11.1`
after `0.9.12.0` has shipped. The tagged commit cannot be reused: a tag must
stay where it is, so the fix needs a new commit on top of it.

```sh
git switch -c support/0.9.11 0.9.11.1     # branch from the tag, not from master
# apply the fix
git commit -m "fix(scope): ..."
git tag -a 0.9.11.2 -m "Kröhnkite 0.9.11.2"
go-task package                            # krohnkite-0.9.11.2.kwinscript
git push origin support/0.9.11
git push origin 0.9.11.2
```

Then port the same fix forward: `git switch dev && git cherry-pick <fix>`, and
let it reach `master` with the next release. A fix for the current release is
not a hotfix: it goes on `master` directly, see [Fixes](#fixes). A support
branch receives only cherry-picked fixes — never merge `dev` or `master` into
it, or the release branch picks up untested work.

A support branch exists only while the version is still supported. Delete it
once users are expected to be on a newer release:

```sh
git push origin --delete support/0.9.11
git branch -d support/0.9.11
```

## Do not

- Do not create a long-lived `release` branch. It duplicates `master`, and any
  merge used to resynchronise it creates a commit with a different hash, so the
  tag ends up either off the branch or on a commit nobody else has.
- Do not merge `dev` straight into `master` outside a release.
- Do not push a tag before the commit it points at is on the remote.
- Do not retag a published release. Build a hotfix as a new version instead.
