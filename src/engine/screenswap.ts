/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/** The direction of a Move{Left,Right,Up,Down} action, or null. */
function moveActionDirection(action: KrohnkiteAction): Direction | null {
  switch (action) {
    case KrohnkiteAction.MoveLeft:
      return "left";
    case KrohnkiteAction.MoveRight:
      return "right";
    case KrohnkiteAction.MoveUp:
      return "up";
    case KrohnkiteAction.MoveDown:
      return "down";
    default:
      return null;
  }
}

/**
 * Moving a tiled window past the edge of its screen when both screens use the
 * Binary Tree layout (`binaryTreeMoveSwaps`), like Hyprland's swapwindow
 * across monitors.
 *
 * The window works with the "partner": the window on the other screen that
 * faces this edge and overlaps the moving window's middle.
 *
 * - Swap: the two trade places, each taking the other's slot.
 * - Join: the moving window splits the partner's tile, on the side facing
 *   where it came from (side by side first for left/right moves, stacked
 *   first for up/down).
 *
 * With a single window on the other screen join comes first, otherwise swap;
 * each falls back to the other. With the fit guard on, a result where
 * something doesn't fit is refused. Without this the engine would split the
 * other screen's most recently focused window, which can squish it.
 */
class ScreenSwap {
  constructor(private engine: TilingEngine) {}

  /**
   * Move the window across the screen edge. False when this doesn't apply
   * (option off, no window there, another layout), so the engine's normal
   * move runs. True when the windows are on their way, or when the move was
   * refused because nothing fits (a notification says so).
   */
  public tryMove(
    ctx: IDriverContext,
    window: WindowClass,
    direction: Direction,
  ): boolean {
    if (!CONFIG.binaryTreeMoveSwaps) return false;
    const engine = this.engine;
    const srcSrf = window.surface;
    const output = ctx.getNeighborOutput(direction, srcSrf.output);
    if (!output) return false;
    const dstSrf = ctx.getSurface(output, undefined);
    if (dstSrf == null) return false;
    const srcLayout = engine.layouts.getCurrentLayout(srcSrf);
    const dstLayout = engine.layouts.getCurrentLayout(dstSrf);
    if (
      !(srcLayout instanceof BinaryTreeLayout) ||
      !(dstLayout instanceof BinaryTreeLayout)
    )
      return false;
    const dstTiles = engine.windows.getVisibleTileables(dstSrf);
    if (dstTiles.length === 0 || engine.relocationWindows.isSending)
      return false;

    const partner = this.partner(window, dstTiles, direction);
    /* Drop slots a window left behind on a screen it's not on (e.g. after an
     * earlier refused move). */
    if (srcLayout.hasWindow(partner.id)) srcLayout.forgetWindow(partner.id);
    if (dstLayout.hasWindow(window.id)) dstLayout.forgetWindow(window.id);
    if (!srcLayout.hasWindow(window.id) || !dstLayout.hasWindow(partner.id))
      return false;

    const guard = engine.fitGuard;
    const srcSnapshot = srcLayout.snapshot();
    const dstSnapshot = dstLayout.snapshot();
    const undo = () => {
      srcLayout.restore(srcSnapshot);
      dstLayout.restore(dstSnapshot);
    };
    const fits = (
      srf: ISurface,
      layout: ILayout,
      tiles: WindowClass[],
      newcomers: WindowClass[],
    ) =>
      !CONFIG.fitGuardEnabled ||
      guard.fits(ctx, srf, layout, tiles, srf.workingArea.clone(), newcomers);

    const trySwap = (): boolean => {
      /* Each tree holds only its own window now (stray slots were dropped). */
      srcLayout.replaceWindow(window.id, partner.id);
      dstLayout.replaceWindow(partner.id, window.id);
      const srcTiles = engine.windows
        .getVisibleTileables(srcSrf)
        .map((t) => (t === window ? partner : t));
      const dstAfter = dstTiles.map((t) => (t === partner ? window : t));
      if (
        !fits(srcSrf, srcLayout, srcTiles, []) ||
        !fits(dstSrf, dstLayout, dstAfter, [])
      ) {
        undo();
        return false;
      }
      return this.send(ctx, window, [
        [window, output],
        [partner, srcSrf.output],
      ]);
    };

    const tryJoin = (): boolean => {
      const horizontal = direction === "left" || direction === "right";
      const before = direction === "right" || direction === "down";
      const along: DwindleDir = horizontal ? "h" : "v";
      for (const dir of [along, along === "h" ? "v" : "h"] as DwindleDir[]) {
        dstLayout.placeNextTo(window.id, partner.id, before, dir);
        if (fits(dstSrf, dstLayout, dstTiles.concat([window]), [window]))
          return this.send(ctx, window, [[window, output]]);
        dstLayout.restore(dstSnapshot);
      }
      return false;
    };

    const attempts =
      dstTiles.length === 1 ? [tryJoin, trySwap] : [trySwap, tryJoin];
    if (attempts.some((attempt) => attempt())) return true;
    ctx.showNotification("Not enough room there");
    info(
      `screen swap: moving ${window.window.windowClassName} to ${output.name} ` +
        `refused, it wouldn't fit (swap with or next to ` +
        `${partner.window.windowClassName})`,
    );
    return true;
  }

  /**
   * The window on the other screen's facing edge whose span is closest to the
   * middle of the moving window (most recently focused on a tie).
   */
  private partner(
    window: WindowClass,
    dstTiles: WindowClass[],
    direction: Direction,
  ): WindowClass {
    const horizontal = direction === "left" || direction === "right";
    const facing = (t: WindowClass): number => {
      const r = t.actualGeometry;
      switch (direction) {
        case "right":
          return r.x;
        case "left":
          return -r.maxX;
        case "down":
          return r.y;
        default:
          return -r.maxY;
      }
    };
    const edge = Math.min(...dstTiles.map(facing));
    const g = window.actualGeometry;
    const mid = horizontal ? g.y + g.height / 2 : g.x + g.width / 2;
    const offMiddle = (t: WindowClass): number => {
      const r = t.actualGeometry;
      const lo = horizontal ? r.y : r.x;
      const hi = horizontal ? r.maxY : r.maxX;
      return mid < lo ? lo - mid : mid > hi ? mid - hi : 0;
    };
    return dstTiles
      .filter((t) => facing(t) <= edge + 50)
      .sort((a, b) => offMiddle(a) - offMiddle(b) || b.focusTime - a.focusTime)[0];
  }

  private send(
    ctx: IDriverContext,
    active: WindowClass,
    pairs: Array<[WindowClass, Output]>,
  ): boolean {
    const relocation = this.engine.relocationWindows;
    relocation.clear();
    pairs.forEach(([win, out]) => relocation.toOutputs.add(out).push(win));
    relocation.activeWindow = active;
    this.preplace(ctx, pairs);
    if (!ctx.relocateWindows())
      warning(`${getMethodName()}: could not send the windows to the other screen`);
    return true;
  }

  /**
   * Put every window of the move straight into its final tile: the windows
   * that stay are committed now, the moving ones get their tile as
   * `relocationTargetGeometry` (the driver moves them there instead of to
   * KWin's spot on the other output). Otherwise a moving window jumps twice,
   * and a joined window's neighbor only shrinks once the slowest window has
   * arrived. The arrangement after the move computes the same tiles.
   */
  private preplace(
    ctx: IDriverContext,
    pairs: Array<[WindowClass, Output]>,
  ): void {
    const engine = this.engine;
    const movers = new Map(pairs);
    const surfaces: ISurface[] = [];
    pairs.forEach(([win, out]) => {
      for (const srf of [win.surface, ctx.getSurface(out, undefined)])
        if (srf && surfaces.indexOf(srf) < 0) surfaces.push(srf);
    });
    const plan = surfaces.map((srf) => {
      const tiles: WindowClass[] = [];
      surfaces.forEach((s) =>
        engine.windows.getVisibleTileables(s).forEach((t) => {
          const dest = movers.get(t);
          const outName = dest ? dest.name : t.surface.output.name;
          if (outName === srf.output.name && tiles.indexOf(t) < 0)
            tiles.push(t);
        }),
      );
      return { srf, tiles };
    });
    for (const { srf, tiles } of plan) {
      if (tiles.length === 0) continue;
      const layout = engine.layouts.getCurrentLayout(srf);
      const workingArea = srf.workingArea;
      const area = engine.tilingArea(srf, workingArea, tiles.length, layout);
      layout.apply(
        new EngineContext(ctx, engine),
        tiles,
        area,
        engine.getGaps(srf).between,
      );
      engine.limitTileWidth(tiles, workingArea, layout);
      const soleProps =
        CONFIG.soleWindowOutputOverride[srf.output.name] ||
        CONFIG.soleWindowDefaultProps;
      const noBorders = tiles.length === 1 && Boolean(soleProps.noBorders);
      tiles.forEach((t) => {
        if (movers.has(t)) t.relocationTargetGeometry = t.geometry;
        else t.commit(ctx, noBorders);
      });
    }
  }
}
