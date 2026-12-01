# Krohnkite Hyprlite

A personal fork of [Kröhnkite](https://codeberg.org/anametologin/Krohnkite),
the dynamic tiling script for KWin 6, that makes its Binary Tree layout feel
closer to [Hyprland](https://hyprland.org/)'s dwindle layout.

**This is not the official Krohnkite.** It is a separate KWin script with its
own plugin id (`krohnkite-hyprlite`). Bugs in this fork should not be reported
upstream. Everything else in Krohnkite (layouts, docks, settings, shortcuts)
works as upstream documents it; see the
[upstream wiki](https://codeberg.org/anametologin/Krohnkite/wiki).

![Kröhnkite binary tree layout](img/demo.gif)

## Why this fork exists

Krohnkite tiles every window and lets minimum sizes decide who gets how much
room. With apps that can't shrink, that goes wrong:

- **A new window gets squished to a sliver.** The Binary Tree splits the
  focused window; if that one can't shrink (Steam: 1010×600), the new window
  gets whatever is left, down to about 20px.
- **A window already tiled gets squished by a new one.** The other way round:
  Steam opens next to a terminal and the terminal ends up 20px wide.
- **Windows overlap.** A window whose minimum size is bigger than its tile
  (System Settings) is drawn on top of its neighbors.
- **Moving windows reshapes the layout.** "Move left/right/up/down" splits the
  tile it moves into, instead of trading places like Hyprland's `swapwindow`.
- **Monocle hides the window you are on.** With focus follows mouse, switching
  to Monocle shows whichever window happened to be on top, not the focused one.

Upstream's `unfitGreater` option only covers the overlap case, and floats the
*oldest* window instead of the new one. Surface capacity counts windows, not
their sizes. None of the other settings help, so this fork adds the following.

## What it changes

| Feature | What it does | Setting (default) |
|---|---|---|
| **Fit guard** | A window is tiled only where it and its neighbors fit: every tile at least its window's minimum size and at least 400×300. If the spot next to the focused window doesn't work, every other spot in the tree is tried; if none does, the window moves to the next screen, or floats ("Not enough room: …"). Keyboard moves and drags that would squish a window are refused, and resizing by hand stops at 400×300. Apps that raise their minimum after opening (Steam) are rechecked. | `fitGuardEnabled` (on), `fitGuardMinWidth` (400), `fitGuardMinHeight` (300) |
| **Swap moves** | Moving a window trades places with its neighbor; the layout keeps its shape. Moving past the screen edge swaps with, or joins, the facing window on the next screen, and every window goes straight into its final tile. | `binaryTreeMoveSwaps` (on) |
| **Monocle focus** | Switching to Monocle by shortcut brings the focused window to the front. | `monocleRaiseFocused` (on) |

All settings are in the settings dialog (fit guard: Options → Unfitted
Windows; swap moves: Layouts → Binary Tree; monocle focus: Layouts →
Monocle). With all of them off, the fork behaves like upstream. Design notes,
code locations and tests: [docs/hyprlite.md](docs/hyprlite.md).

## Differences from upstream to keep in mind

- **Plugin id `krohnkite-hyprlite`.** Its settings live under
  `[Script-krohnkite-hyprlite]` in `~/.config/kwinrc` (not
  `[Script-krohnkite]`), it is enabled by `krohnkite-hyprliteEnabled` under
  `[Plugins]`, and it installs to
  `~/.local/share/kwin/scripts/krohnkite-hyprlite`.
- **Don't enable it together with the original.** Both would tile the same
  windows. The shortcut names are the same as upstream's (`Krohnkite…`), so
  existing key bindings keep working, but only one of the two scripts can
  own them.
- **Built from source only.** There are no release packages; build it as
  described under *Installing from Git repository* below.
- Based on upstream `master` at 99a9c98 (0.9.11.1 plus later fixes). Upstream
  changes are merged from the `upstream` remote.

---

The rest of this file is upstream's README, with commands adjusted to the
fork's plugin id.

## Features

- DWM-like window tiling
  - Dynamically tiled windows similar to hyprland
  - Floating windows
- Fully integrates into KWin features, including:
  - **Multi-screen**
  - **Activities & Virtual desktop**
  - Basic window management (minimize, fullscreen, switching, etc.)
- Multiple Layout Support
  - Tiling layout
  - Monocle layout
  - Desktop-friendly layouts (Spread, Stair)

## Development Requirements

- Typescript (see package.json)
- [go-task](https://github.com/go-task/task)
- p7zip (7z)
- python3 (reload helper and its tests)

`go-task reload`, `go-task reload-file`, and the development autoinstall daemon
(`tools/autoinstall`) also need a running KWin session with `qdbus6` reachable on
the session bus; nothing else in the project uses it.

Run the automated tests with `go-task test` (or `npm run check`). The reload
helper tests use an isolated fake `qdbus6`; they do not contact KWin.

## Look at me
### Reload Krohnkite configuration
&emsp;<b>Important:</b> After changing the configuration, simply clicking `Apply` is not enough, ask KWin to reload its configuration
   ```sh
   qdbus6 org.kde.KWin /KWin org.kde.KWin.reconfigure
   ```

### Apply code changes without logout

```sh
go-task reload
```

This builds, installs, and reloads Kröhnkite through KWin's scripting interface.
Every reload copies the complete bundle to a fresh cache directory, bypassing
cached QML and JavaScript, and starts the reloaded script through KWin's scripting
interface. KWin starts every script that is still pending at that point; a reload
leaves the reloaded script as the pending one. No logout or compositor restart is
required. The copied bundle stays available for lazy
resource loading, and superseded bundles are deleted. After each successful
reload, the helper records that bundle path under the cache directory. If a later
replacement is refused by KWin, it best-effort reloads the last known working
bundle; recovery is unavailable when no prior bundle is recorded or its files are
gone, and does not guarantee exact restoration. QML errors inside a bundle appear
in KWin's journal only, so a bundle that loads but fails to run is not rolled back.
For a command preview: `python3 tools/reload-script.py pkg --dry-run`.

A package that is already built or downloaded needs no rebuild:

```sh
go-task reload-file -- path/to/krohnkite-hyprlite-*.kwinscript
```

The helper accepts a build directory or a `.kwinscript` archive.

`go-task reload` and `go-task reload-file` are the paths that take effect without
a restart. A package installed or upgraded any other way - `go-task install` or
`kpackagetool6` - is picked up only after KWin starts again, so log out and back
in (or restart the compositor). The autoinstall daemon runs the same helper after
every successful install, but only when Krohnkite is already loaded; a package
installed by it while the script is not loaded is used on the next login.

### Enable Krohnkite
```
kwriteconfig6 --file kwinrc --group Plugins --key krohnkite-hyprliteEnabled true && qdbus6 org.kde.KWin /KWin reconfigure
```
### Disable Krohnkite
```
kwriteconfig6 --file kwinrc --group Plugins --key krohnkite-hyprliteEnabled false && qdbus6 org.kde.KWin /KWin reconfigure
```
### Troubleshooting

1. Delete unused KWin shortcuts. You can use any D-Bus program which can invoke D-Bus methods. Service name -`org.kde.kglobalaccel` path - `/component/kwin` method - `org.kde.kglobalaccel.Component.cleanUp`. Arch Linux example:

   ```sh
   qdbus6 org.kde.kglobalaccel /component/kwin org.kde.kglobalaccel.Component.cleanUp
   ```

2. If you have a gap or you have gray rectangle (or white, etc.), that means that there is a program with size 1x1 that has to be filtered by title or other ways. Make sure that the following programs, if you have them, have been added to the filter:

   ```
   xwaylandvideobridge,plasmashell,ksplashqml
   ```

### Collect diagnostics for a bug report

Krohnkite ships a read-only diagnostics collector (Python 3 is required):

```sh
python3 ~/.local/share/kwin/scripts/krohnkite-hyprlite/contents/code/collect-diagnostics.py
```

It writes `krohnkite-diagnostics-*.txt` with the Plasma, KWin and Qt versions,
the display layout, enabled KWin scripts, every Krohnkite setting, and shortcut
conflicts. Values of user-defined title and desktop rules are hidden by default;
the collector can include them only when a maintainer asks for them. The report
is generated locally and is never uploaded. It does not contain your host name,
user name, home directory paths, IP or MAC addresses, UUIDs, monitor serial
numbers or EDID data, open windows, window titles, KWin window rules, or journal
contents.

If the path above does not exist, run the collector from this repository
(upstream's copy looks for the original `krohnkite` plugin instead):

```sh
python3 tools/collect-diagnostics.py
```

Review the generated file before attaching it to an issue. If a maintainer asks
for the hidden user-defined values, rerun with `--include-user-rules` and review
the result again before sharing it.

## Installation

You can install Kröhnkite in multiple ways.

### Using .kwinscript package file

Build `krohnkite-hyprlite-x.x.x.x.kwinscript` (see *Installing from Git repository* below; this fork has no downloadable releases), and install it through
_System Settings_.

1. Download the kwinscript file
2. Open `System Settings` > `Window Management` > `KWin Scripts`
3. Press `Import KWin script...` on the top-right corner
4. Select the downloaded file

Alternatively, through command-line:
get info about package:

```
kpackagetool6 -t KWin/Script -s krohnkite-hyprlite
```

install:

```
kpackagetool6 -t KWin/Script -i krohnkite-hyprlite-x.x.x.x.kwinscript
```

upgrade:

```
kpackagetool6 -t KWin/Script -u krohnkite-hyprlite-x.x.x.x.kwinscript
```

uninstall:

```
kpackagetool6 -t KWin/Script -r krohnkite-hyprlite
```

### Installing from Git repository

Make sure you have [go-task](https://taskfile.dev/installation/), [npm](https://docs.npmjs.com/downloading-and-installing-node-js-and-npm), [7-zip](https://www.7-zip.org/download.html) and Python 3 packages installed. All packages after building will be in `builds` folder.
The simplest method to automatically build and install kwinscript package would be:

```
go-task install
```

The new code is used after the next login; use `go-task reload` to switch without
logging out.

You can also build `.kwinscript` package file using:

```
go-task package
```

uninstall package:

```
go-task uninstall
```

## Tests

Run the full test suite with `go-task test` (or `npm run check`). The layout
icon tests run against the real installer in isolated temporary XDG data
directories. The native Qt UI rendering check runs when PySide6 is installed
and otherwise reports an explicit skip. `npm test` runs only the layout icon
tests.

## Settings

### Add a class name, a resource name or a window caption to ignore or float

1. to find window's className, resourcename, or caption, see [readme](https://github.com/anametologin/krohnkite#search-a-window-parameters-to-filter-float-etc)
2. `By Class` matches the window class (`resourceClass`; the app id on Wayland). Enable `Also match resource name` to make class rules (ignore and float) also match `resourceName` — the WM_CLASS instance name on X11, or the executable file name on Wayland. Keep it off on Wayland when windows of the same application must be told apart by `--class`: every kitty window, for example, has the resource name `kitty`.
3. you can use the name of class in square brackets: `[myNamE]` will float or ignore all windows with class or resource names such: 'myname1', 'Myname2', 'Notmyname555' etc...

### Choose layout for screen by default

1. Open Krohnkite options: ![options](img/conf.png)
2. Tab `Rules->Screen default layout`. Layout configuration has format `OutputName:ActivityId:VirtualDesktopName:layoutName`.

Multi monitor example:

`HDMI-A-1:99a12h44-e9a6-1142-55eedaa7-3a922a15ab08::columns,DP-2:spread,DP-3:Desktop 3:tile,:threecolumn`

The result will be:

- set `columns` layout as default on monitor `HDMI-A-1`, only on activity with id:`99a12h44-e9a6-1142-55eedaa7-3a922a15ab08`, every virtual desktop on this activity. If you specify `activity id`, you have to specify the virtual desktop name or leave it blank;
- set `spreadlayout` layout as default on monitor `DP-2`, on every Activity, on every virtual desktop;
- set `tilelayout` layout as default on monitor `DP-3`, on every activity, only on virtual desktop with name `Desktop 3`;
- set `threecolumnlayout` layout as default on all monitors, all activities, and all virtual desktops not covered by the previous rules.

2. How to find `outputName`, `activityId`, `VirtualDesktopName`, `layoutName`: Right after system boot, run `KSystemLog`

   - Push ignore button
   - Type in filter string: `krohnkite`
   - Right after `KROHNKITE: starting the script` string you will see one if you have one monitor or multiple lines: Screen(output):`Screen Name`,Desktop(name):`Virtual Desktop Name`,Activity:`Activity Id`,layouts: `numbered layouts` (the case doesn't matter,`layout` ending can be omitted): `tilelayout`, `monoclelayout`, `columns`, `threecolumnlayout,` `spreadlayout`, `stairlayout`, `spirallayout`, `stackedlayout`, `floatinglayout`, `btreelayout`

3. Press `Apply`, then run
   `qdbus6 org.kde.KWin /KWin org.kde.KWin.reconfigure`.

### Search a window parameters to filter, float etc.

1. Krohnkite options: ![options](img/conf.png)
2. Options->Debug new Windows
3. Press `Apply`, then run `qdbus6 org.kde.KWin /KWin org.kde.KWin.reconfigure`
4. Run KSystemLog
5. Push `Ignore` button
6. Type in filter string: `krohnkite`
7. All created windows krohnkite working with will be there.
8. Every debug entry contains parameters except those that are false and empty.

## Icons

Kröhnkite ships its artwork as shared SVGs: layout pictograms in `res/layouts/`
and the application icon in `res/appicon/`. Install registers
`krohnkite-layout-*` under `$XDG_DATA_HOME/icons/hicolor/scalable/actions` and
`krohnkite.svg` under `$XDG_DATA_HOME/icons/hicolor/scalable/apps` (normally
`~/.local/share/icons`). `res/metadata.json` refers to the application icon by
its theme name, so KWin, System Settings and the KDE Store entry all use the
same artwork without any raster copy. Python 3 is required. `xdg-icon-resource`
refreshes the icon cache; if it is unavailable, the icons are still installed
and the refresh is retried on the next start.

Direct `.kwinscript` installs register the icons at KWin startup when the
optional `org.kde.plasma.plasma5support` QML module is available (some Plasma 6
systems ship it separately). Without that module the script still runs, KWin
logs a warning, and the icons are not installed automatically; run the
package's `contents/code/install-icons.py` manually, for example:

```
python3 ~/.local/share/kwin/scripts/krohnkite-hyprlite/contents/code/install-icons.py
```

Repository installs (`go-task install`) are not affected. Reopen settings after
installation. `go-task uninstall` removes only these icons.

The application icon is resolved by its theme name only: if it was never
installed, KWin shows a blank icon for the script instead of falling back to
another one. Running the installer once is enough to fix that.

## Useful Development Resources

- [KWin Scripting Tutorial](https://develop.kde.org/docs/plasma/kwin/)
- [KWin Scripting API](https://develop.kde.org/docs/plasma/kwin/api/)
- Adding configuration dialog
  - [Development/Tutorials/Plasma/JavaScript/ConfigDialog](https://techbase.kde.org/Development/Tutorials/Plasma/JavaScript/ConfigDialog)
  - [Development/Tutorials/Using KConfig XT](https://techbase.kde.org/Development/Tutorials/Using_KConfig_XT)
- `*.ui` files can be edited with [Qt Designer](http://doc.qt.io/qt-5/qtdesigner-manual.html).
  It's very straight-forward if you're used to UI programming.
