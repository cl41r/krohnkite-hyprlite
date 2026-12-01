/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/**
 * The smallest tile the fit guard accepts for a window: `fitGuardMinWidth` x
 * `fitGuardMinHeight`, or the window's maximum size where that is smaller.
 */
function fitGuardFloor(window: WindowClass): ISize {
  const max = window.maxSize;
  const width = CONFIG.fitGuardMinWidth;
  const height = CONFIG.fitGuardMinHeight;
  return {
    width: max.width > 0 ? Math.min(width, max.width) : width,
    height: max.height > 0 ? Math.min(height, max.height) : height,
  };
}

/**
 * Keeps windows out of tiles they don't fit in (`fitGuardEnabled`).
 *
 * A window that becomes tiled on a surface (a "newcomer": not tiled there in
 * the previous arrangement, or its minimum size grew since then) only stays
 * tiled if, after laying the surface out with it:
 *
 * - every tile is at least its window's minimum size and stays inside the
 *   tiling area. Otherwise a window that can't shrink (e.g. System Settings)
 *   is drawn on top of its neighbors, and
 * - no tile is smaller than `fitGuardFloor`: neither the newcomer's own tile
 *   (otherwise it gets squished next to a window that can't shrink), nor the
 *   tiles of the windows already there (otherwise e.g. Steam squishes the
 *   terminal next to it). A window that is already smaller than that, because
 *   it was resized by hand, may keep its size but not get any smaller.
 *
 * With the Binary Tree layout, a newcomer that doesn't fit next to the focused
 * window is tried next to every other tile first. Newcomers that still don't
 * fit are taken out, newest first, until the rest fits; each one moves to the
 * next surface (`srfExceededToScreen`) if it fits there, and floats otherwise.
 *
 * Moves (keyboard, dragging, cross-screen swaps) use `snapshot`/`fits`/
 * `restore` to try a change and undo it when something wouldn't fit.
 */
/** What the fit guard remembers about a window tiled on a surface. */
type FitGuardTile = {
  /** Its minimum size at the last arrangement. */
  min: ISize;
  /** Its tile at the last arrangement. */
  size: ISize;
};

class FitGuard {
  /** Per surface id: window id -> the window at the last arrangement. */
  private tiledBySurface: Map<string, Map<string, FitGuardTile>>;
  /** Newcomers of the current check that were tiled before; their minimum grew. */
  private grown: Set<string>;
  /** Last minimum size seen per window, see `minSizeGrew`. */
  private minSizeSeen: WeakMap<WindowClass, string>;
  private isUserResize: boolean;
  private lastFailure: string;

  constructor(private engine: TilingEngine) {
    this.tiledBySurface = new Map();
    this.grown = new Set();
    this.minSizeSeen = new WeakMap();
    this.isUserResize = false;
    this.lastFailure = "";
  }

  /**
   * Run an arrangement caused by the user resizing a tile. Its neighbors may
   * get small on purpose, so the guard leaves that arrangement alone. (The
   * arrange reason is the name of the KWin callback, so it can't tell.)
   */
  public duringUserResize(arrange: () => void): void {
    this.isUserResize = true;
    try {
      arrange();
    } finally {
      this.isUserResize = false;
    }
  }

  /**
   * Whether a tiled window has just raised its minimum size above its tile.
   * Steam's window appears without a minimum and sets 1010x600 a moment
   * later; normally the engine would only force the window back to its tile.
   * True once per new minimum size, so a layout that can never satisfy it
   * doesn't loop.
   */
  public minSizeGrew(window: WindowClass): boolean {
    if (!CONFIG.fitGuardEnabled || window.state !== WindowState.Tiled)
      return false;
    const min = window.minSize;
    const key = `${min.width}x${min.height}`;
    if (this.minSizeSeen.get(window) === key) return false;
    if (
      min.width <= window.geometry.width + 1 &&
      min.height <= window.geometry.height + 1
    )
      return false;
    this.minSizeSeen.set(window, key);
    return true;
  }

  /**
   * Record which windows are tiled on the surface after an arrangement, and
   * their tiles. Not while a window is dragged over the surface: it is
   * checked when it's dropped, against the surface as it was before the drag
   * (the arrangements during the drag already shrink its neighbors).
   */
  public remember(screenData: ScreenData): void {
    if (screenData.tileables.some((t) => t.isDragging)) return;
    const tiled = new Map<string, FitGuardTile>();
    screenData.tileables
      .filter((t) => t.state === WindowState.Tiled)
      .forEach((t) =>
        tiled.set(t.id, {
          min: { width: t.minSize.width, height: t.minSize.height },
          size: { width: t.geometry.width, height: t.geometry.height },
        }),
      );
    this.tiledBySurface.set(screenData.srf.id, tiled);
  }

  /**
   * Check the newcomers of a surface before it's arranged. Windows that don't
   * fit are removed from `screenData.tileables` and either added to
   * `screenData.overCapacity` (the engine then moves them to another
   * surface) or floated.
   */
  public check(
    ctx: IDriverContext,
    screenData: ScreenData,
    reason: keyof typeof ArrangeReason,
  ): void {
    if (
      !CONFIG.fitGuardEnabled ||
      this.isUserResize ||
      screenData.tileables.length < 2
    )
      return;
    const before =
      this.tiledBySurface.get(screenData.srf.id) ??
      new Map<string, FitGuardTile>();
    const newcomers = screenData.tileables.filter((t) => {
      /* A dragged window changes surface under the pointer; sending it away
       * mid-drag fights KWin's move. It's checked when it's dropped. */
      if (t.isDragging) return false;
      const known = before.get(t.id);
      return (
        known === undefined ||
        t.minSize.width > known.min.width + 1 ||
        t.minSize.height > known.min.height + 1
      );
    });
    this.grown = new Set(
      newcomers.filter((t) => before.has(t.id)).map((t) => t.id),
    );
    try {
      this.evict(ctx, screenData, reason, newcomers);
    } finally {
      this.grown = new Set();
    }
  }

  /**
   * Lay `tileables` out on trial and check every tile (see the class
   * comment). Each tile's planned geometry is put back afterwards.
   *
   * @param newcomers windows held to the full `fitGuardFloor`; the others
   *                  only mustn't shrink below `fitGuardFloor` or their
   *                  tile at the last arrangement (their current size if
   *                  they weren't tiled on this surface), whichever is
   *                  smaller.
   */
  public fits(
    ctx: IDriverContext,
    srf: ISurface,
    layout: ILayout,
    tileables: WindowClass[],
    workingArea: Rect,
    newcomers: WindowClass[],
  ): boolean {
    if (tileables.length < 2) return true;
    const gaps = this.engine.getGaps(srf);
    const area = this.engine.tilingArea(
      srf,
      workingArea,
      tileables.length,
      layout,
    );
    const planned = tileables.map((t) => t.geometry);
    layout.apply(
      new EngineContext(ctx, this.engine),
      tileables,
      area,
      gaps.between,
    );
    const known = this.tiledBySurface.get(srf.id);
    const fits = tileables.every((t) => {
      const isNew = newcomers.indexOf(t) >= 0 && !this.grown.has(t.id);
      const before = isNew ? null : (known?.get(t.id)?.size ?? t.actualGeometry);
      return this.tileFits(t, area, before);
    });
    tileables.forEach((t, i) => (t.geometry = planned[i]));
    return fits;
  }

  /** `fits` for every tiled window of the surface as it is now. */
  public surfaceFits(
    ctx: IDriverContext,
    srf: ISurface,
    layout: ILayout,
  ): boolean {
    const ok = this.fits(
      ctx,
      srf,
      layout,
      this.engine.windows.getVisibleTileables(srf),
      srf.workingArea.clone(),
      [],
    );
    if (!ok) info(`fit guard: move undone, ${this.lastFailure}`);
    return ok;
  }

  /**
   * Save the layout's state so a change can be undone. Null when the guard
   * is off or the layout's state can't be saved (only the Binary Tree's can).
   */
  public snapshot(layout: ILayout): BinaryTreeSnapshot | null {
    if (!CONFIG.fitGuardEnabled || !(layout instanceof BinaryTreeLayout))
      return null;
    return layout.snapshot();
  }

  public restore(layout: ILayout, snapshot: BinaryTreeSnapshot): void {
    if (layout instanceof BinaryTreeLayout) layout.restore(snapshot);
  }

  /** @param before the size it mustn't shrink below, null for a newcomer */
  private tileFits(t: WindowClass, area: Rect, before: ISize | null): boolean {
    const g = t.geometry;
    const min = t.minSize;
    /* 1px leeway: with fractional scaling minimum sizes are fractions
     * (Steam: 1010.4), while the layout hands out whole pixels (1010). */
    if (g.width + 1 < min.width || g.height + 1 < min.height)
      return this.fail(
        t,
        `${g.width}x${g.height} < its minimum ${min.width}x${min.height}`,
      );
    if (g.maxX > area.maxX + 1 || g.maxY > area.maxY + 1)
      return this.fail(t, `${g} runs off the tiling area ${area}`);
    const floor = fitGuardFloor(t);
    let needW = floor.width;
    let needH = floor.height;
    if (before !== null) {
      needW = Math.min(needW, before.width);
      needH = Math.min(needH, before.height);
    }
    if (g.width >= needW && g.height >= needH) return true;
    return this.fail(
      t,
      `${g.width}x${g.height} < needed ${needW}x${needH}` +
        (before === null
          ? " (new)"
          : ` (was ${before.width}x${before.height})`),
    );
  }

  private fail(t: WindowClass, why: string): false {
    this.lastFailure = `${t.window.windowClassName}: ${why}`;
    return false;
  }

  /**
   * `fits`, but if `window` doesn't fit where the layout put it (next to the
   * most recently focused tile), try the other spots of the Binary Tree: next
   * to each tile (most recently focused first), side by side or stacked, on
   * either side. The first spot where everything fits stays in the tree.
   */
  private place(
    ctx: IDriverContext,
    srf: ISurface,
    layout: ILayout,
    tileables: WindowClass[],
    workingArea: Rect,
    window: WindowClass,
    newcomers: WindowClass[],
  ): boolean {
    if (this.fits(ctx, srf, layout, tileables, workingArea, newcomers))
      return true;
    const firstFailure = this.lastFailure;
    if (!(layout instanceof BinaryTreeLayout)) return false;
    const snapshot = layout.snapshot();
    const anchors = tileables
      .filter((t) => t !== window && layout.hasWindow(t.id))
      .sort((a, b) => b.focusTime - a.focusTime);
    for (const anchor of anchors) {
      for (const dir of ["h", "v"] as DwindleDir[]) {
        for (const before of [false, true]) {
          layout.placeNextTo(window.id, anchor.id, before, dir);
          if (this.fits(ctx, srf, layout, tileables, workingArea, newcomers))
            return true;
          layout.restore(snapshot);
        }
      }
    }
    this.lastFailure = firstFailure;
    return false;
  }

  /**
   * The output the window would fit on, or null. Only the first neighbor
   * counts: that's where the engine sends windows over capacity.
   */
  private otherOutputFor(
    ctx: IDriverContext,
    window: WindowClass,
    sourceSrf: ISurface,
  ): Output | null {
    if (!CONFIG.srfExceededToScreen) return null;
    for (const direction of CONFIG.srfToScreenOrder) {
      const output = ctx.getNeighborOutput(direction, sourceSrf.output);
      if (!output) continue;
      const srf = ctx.getSurface(output, undefined);
      if (srf == null || !srf.isOvercapacityCandidate) continue;
      const layout = this.engine.layouts.getCurrentLayout(srf);
      const others = this.engine.windows
        .getVisibleTileables(srf)
        .filter((t) => t !== window);
      /* The trial puts the window in that surface's tree; take it out again
       * unless it's really going there, or a stray slot would stay behind. */
      const snapshot =
        layout instanceof BinaryTreeLayout ? layout.snapshot() : null;
      const ok = this.place(
        ctx,
        srf,
        layout,
        others.concat([window]),
        srf.workingArea.clone(),
        window,
        [window],
      );
      if (!ok && snapshot !== null) this.restore(layout, snapshot);
      return ok ? output : null;
    }
    return null;
  }

  private evict(
    ctx: IDriverContext,
    screenData: ScreenData,
    reason: keyof typeof ArrangeReason,
    newcomers: WindowClass[],
  ): void {
    const evicted: Array<{ window: WindowClass; why: string }> = [];
    while (newcomers.length > 0) {
      newcomers.sort(
        (a, b) =>
          a.window.srfTime - b.window.srfTime || a.focusTime - b.focusTime,
      );
      const newest = newcomers[newcomers.length - 1];
      if (
        this.place(
          ctx,
          screenData.srf,
          screenData.layout,
          screenData.tileables,
          screenData.workingArea,
          newest,
          newcomers,
        )
      )
        break;
      newcomers.pop();
      screenData.tileables.splice(screenData.tileables.indexOf(newest), 1);
      evicted.push({ window: newest, why: this.lastFailure });
    }
    /* On another surface an evicted window is new, whatever it was here. */
    this.grown = new Set();
    for (const { window, why } of evicted) {
      /* The engine only moves windows between surfaces for some arrange
       * reasons; for the others the window floats here. */
      const target = this.engine._isCheckCapacity(reason)
        ? this.otherOutputFor(ctx, window, screenData.srf)
        : null;
      if (target !== null) screenData.overCapacity.push(window);
      else window.floatInPlace();
      const outcome = target !== null ? `moved to ${target.name}` : "floating";
      ctx.showNotification(`Not enough room: ${outcome}`);
      info(
        `fit guard: ${window.window.windowClassName} (minimum ` +
          `${window.minSize.width}x${window.minSize.height}) doesn't fit on ` +
          `${screenData.srf.output.name} (${reason}): ${outcome}. ${why}`,
      );
    }
  }
}
