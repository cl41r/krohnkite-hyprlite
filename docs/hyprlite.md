# Krohnkite Hyprlite

Hyprlite is a fork of Krohnkite that makes the Binary Tree layout behave more
like Hyprland's dwindle layout. It adds three things, each with a setting that
is on by default:

| Feature | Setting (`[Script-krohnkite-hyprlite]` in `kwinrc`) | Settings dialog |
|---|---|---|
| Fit guard: a window is only tiled where it and its neighbors fit | `fitGuardEnabled`, `fitGuardMinWidth` (400), `fitGuardMinHeight` (300) | Options → Unfitted Windows |
| Swap moves: moving a window trades places with its neighbor, on one screen and across screens | `binaryTreeMoveSwaps` | Layouts → Binary Tree |
| Monocle focus: switching to Monocle brings the focused window to the front | `monocleRaiseFocused` | Layouts → Monocle |

With all three settings off, the fork behaves exactly like upstream.

## Fit guard

Upstream Krohnkite tiles every window and lets the layout's minimum-size rules
decide how much room each one gets. When one window can't shrink (Steam:
1010×600, System Settings: 930×650), the window it is paired with gets whatever
is left, down to a 20px sliver, and a window whose minimum is larger than its
tile is drawn on top of its neighbors. `unfitGreater` reacts to the second case
only, and floats the *oldest* window instead of the new one.

The fit guard (`src/engine/fitguard.ts`) runs in `TilingEngine._arrangeOnce`
before the capacity check. On every surface it finds the *newcomers*: windows
tiled there now that weren't at the last arrangement, or whose minimum size
grew since. It lays the surface out on trial and accepts the result only if:

1. every tile is at least its window's minimum size (with 1px leeway for
   fractional scaling) and stays inside the tiling area, and
2. no tile is smaller than `fitGuardMinWidth` × `fitGuardMinHeight` (or the
   window's maximum size, if smaller). Windows that were already tiled only
   mustn't shrink below that or below their tile at the last arrangement,
   whichever is smaller, so a window that was already narrower stays as it is.

If a newcomer doesn't fit next to the focused window, the guard tries every
other spot in the Binary Tree (next to each tile, side by side or stacked, on
either side). If no spot works, newcomers are removed newest first; each one
goes to the next screen if it fits there (`srfExceededToScreen`), or floats.
A notification says "Not enough room: moved to DP-2" or "Not enough room:
floating".

The same check guards moves:

- Keyboard moves, swaps and rotations in the Binary Tree
  (`TilingEngine.handleLayoutShortcut`) are tried and undone if something
  wouldn't fit ("Not enough room there"). A refused move toward a screen edge
  with another screen beyond it goes on to that screen.
- Dragging (`TilingController.onWindowDragging`) skips drop spots where something
  wouldn't fit.
- Resizing by hand (`BinaryTreeLayout.resizeMetrics`) stops at the smallest
  tile size.

Other hooks:

- `TilingController.onWindowGeometryChanged`: when a tiled window raises its
  minimum size above its tile (Steam does this right after it appears), the
  screen is arranged again so the guard can move or float it. Once per new
  minimum size, so it can't loop.
- Arrangements caused by resizing a tile by hand are not checked
  (`FitGuard.duringUserResize`).
- A dragged window is checked when it is dropped, against the screen as it was
  before the drag.

## Swap moves

- **On one screen** (`BinaryTreeLayout.moveToNeighbor`): the window trades
  places with the window in that direction (`DwindleTree.swapContents`), so the
  layout's shape stays the same. Moving toward the screen edge with no window
  there still makes the window a full-height/width tile. If that would change
  nothing on screen (the tree still holds the slot of a window that went to
  another screen), the move goes on to the next screen instead of using up the
  key press.
- **Across screens** (`src/engine/screenswap.ts`, from
  `TilingEngine._moveTiled`): when both screens use the Binary Tree, the window
  swaps with the window on the other screen that faces the edge and overlaps
  the moving window's middle, or joins it (splits its tile). Join comes first
  when that window is alone there, swap otherwise; each falls back to the
  other. Every window goes straight into its final tile in one step: the
  windows that stay are committed right away and the moving ones are placed
  at their tile on the other output by the driver
  (`WindowClass.relocationTargetGeometry`). `TilingEngine.enforceSize` leaves
  windows alone while their relocation is still in progress, so the faster of
  two swapped windows isn't sent back.

## Monocle focus

Monocle stacks every tiled window in the same spot, and whichever window was
on top stays visible. With focus follows mouse, the focused window is often
not the top one. When a shortcut switches the screen to Monocle,
`TilingController.raiseFocusedInMonocle` raises the focused window right away
and again 60 ms later, after KWin has applied the new sizes. Picking Monocle
from the layout chooser popup is not covered.

## Tests

| File | What |
|---|---|
| `tests/fitguard.test.cjs` | The guard with the real Binary Tree: moving/floating, other spots, grown minimum, hand resizes, drags, resize floor |
| `tests/screenswap.test.cjs` | Swap moves on one screen and across screens, refusals |
| `tests/hyprlitecontrol.test.cjs` | Settings wiring, controller hooks, monocle focus |

```bash
npm run check
```
