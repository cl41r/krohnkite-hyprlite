/*
    SPDX-FileCopyrightText: 2018 Eon S. Jeon <esjeon@hyunmu.am>
    SPDX-FileCopyrightText: 2024 Vjatcheslav V. Kolchkov <akl334@protonmail.ch>

    SPDX-License-Identifier: MIT
*/
type DriverFloatConfig = NonNullableProps<
  PartialWithRequired<
    IFloatWindow,
    | "shouldFloat"
    | "auto"
    | "width"
    | "height"
    | "leftIndent"
    | "topIndent"
    | "stepWidth"
    | "stepHeight"
  >
>;

class DriverWindow implements IDriverWindow {
  public static generateID(w: KwinWindow) {
    return w.internalId.toString();
  }

  public get isActive(): boolean {
    return this.window.active;
  }
  public get fullScreen(): boolean {
    return this.window.fullScreen;
  }
  public get floatGeometry(): Rect {
    if (this._floatGeometry === null) {
      this._floatGeometry = this._getInitFloatGeometry();
    }
    return this._floatGeometry;
  }
  public set floatGeometry(value: Rect) {
    this._floatGeometry = value;
  }
  public get geometry(): Rect {
    return toRect(this.window.frameGeometry);
  }
  public get windowClassName(): string {
    return this.window.resourceClass;
  }
  public get windowCaption(): string {
    return this.window.caption;
  }
  public get stackingOrder(): number {
    return this.window.stackingOrder;
  }
  public get shouldIgnore(): boolean {
    if (this.window.deleted) return true;
    return (
      this.window.specialWindow ||
      this.window.resourceClass === "plasmashell" ||
      this.isIgnoredByConfig
    );
  }
  public get shouldFloat(): boolean {
    return (
      this.floatConfig.shouldFloat ||
      (CONFIG.floatSkipPager && this.window.skipPager) ||
      this.window.modal ||
      this.window.transient ||
      !this.window.resizeable ||
      (KWINCONFIG.floatUtility &&
        (this.window.dialog || this.window.splash || this.window.utility))
    );
  }
  public maximized: boolean;
  public get minimized(): boolean {
    return this.window.minimized;
  }
  public get nativeFloatGeometry(): Rect {
    return this._nativeFloatGeometry;
  }
  public get surface(): ISurface {
    let activity;
    let vDesktop;
    if (this.window.activities.length === 0)
      activity = this.workspace.currentActivity;
    else if (
      this.window.activities.indexOf(this.workspace.currentActivity) >= 0
    )
      activity = this.workspace.currentActivity;
    else activity = this.window.activities[0];

    if (this.window.desktops.length === 1) {
      vDesktop = this.window.desktops[0];
    } else if (this.window.desktops.length === 0) {
      vDesktop = this.workspace.currentDesktop;
    } else {
      if (this.window.desktops.indexOf(this.workspace.currentDesktop) >= 0)
        vDesktop = this.workspace.currentDesktop;
      else vDesktop = this.window.desktops[0];
    }

    return this._surfaceStore.getSurface(
      this.resolvedOutput,
      activity,
      vDesktop,
    );
  }
  /* The window's live output, or the active screen when that output is an
   * already-destroyed wrapper. During a hotplug/resume flurry a still-alive
   * window can briefly reference a destroyed output before KWin reassigns
   * it to a live one; surface ids derive from output.name, so resolving
   * against the dead wrapper would throw mid-arrange. surface(), visible()
   * and commit() all go through this so a window whose output just died is
   * tiled on the fallback screen instead of vanishing from arrange. */
  private get resolvedOutput(): Output {
    return resolveWindowOutput(this.workspace, this.window);
  }
  public set surface(srf: ISurface) {
    const ksrf = srf as KWinSurface;

    // TODO: setting activity?
    // TODO: setting screen = move to the screen
    if (this.window.desktops[0] !== ksrf.vDesktop)
      this.window.desktops = [ksrf.vDesktop];
    if (this.window.activities[0] !== ksrf.activity)
      this.window.activities = [ksrf.activity];
  }
  public get minSize(): ISize {
    const size = this.window.minSize;
    return { width: size.width, height: size.height };
  }
  public get maxSize(): ISize {
    const size = this.window.maxSize;
    return { width: size.width, height: size.height };
  }
  public get srfTime() {
    if (this._srfTime.time === null) this._srfTime.time = getTime();
    return this._srfTime.time;
  }

  public readonly window: KwinWindow;
  public readonly id: string;
  public isCommittedEver: boolean;
  public floatConfig: DriverFloatConfig;
  private _srfTime: { time: number | null; srfId: string | null };
  private readonly workspace: Workspace;
  private readonly isIgnoredByConfig: boolean;
  private readonly _surfaceStore: KWinSurfaceStore;
  private _floatGeometry: Rect | null;
  private _nativeFloatGeometry: Rect;
  /* A runtime reload replaces DriverWindow instances but keeps the native
   * KWin windows alive. Remember properties Krohnkite overrides so dispose()
   * can remove this runtime's effects before the replacement snapshots them. */
  private noBorderManaged: boolean;
  private noBorderOriginal: boolean;
  private layerManaged: boolean;
  private keepAboveOriginal: boolean;
  private keepBelowOriginal: boolean;
  private minimizedManaged: boolean;
  private minimizedOriginal: boolean;
  /* A new window stays invisible until KWin has applied the tiled position;
   * see hideUntilGeometryApplied(). */
  private revealPending: boolean;
  private opacityOriginal: number;
  /* The geometry last requested from KWin. Null before the first request, and
   * empty while KWin owns the size, so the next request counts as a resize. */
  private lastRequestedGeometry: Rect | null;

  constructor(
    window: KwinWindow,
    workspace: Workspace,
    surfaceStore: KWinSurfaceStore,
  ) {
    this.workspace = workspace;
    this._surfaceStore = surfaceStore;
    this._srfTime = { time: null, srfId: null };
    this.window = window;
    this.isCommittedEver = false;
    this._nativeFloatGeometry = toRect(window.frameGeometry);
    this._floatGeometry = null;
    this.id = DriverWindow.generateID(window);
    this.maximized = false;
    this.noBorderManaged = false;
    this.noBorderOriginal = window.noBorder;
    this.layerManaged = false;
    this.keepAboveOriginal = window.keepAbove;
    this.keepBelowOriginal = window.keepBelow;
    this.minimizedManaged = false;
    this.minimizedOriginal = window.minimized;
    this.revealPending = false;
    this.opacityOriginal = 1;
    this.lastRequestedGeometry = null;
    this.floatConfig = this._getFloatConfig(window);
    this.isIgnoredByConfig =
      DriverWindow.isIgnoredByClass(
        KWINCONFIG.ignoreClass,
        KWINCONFIG.hardcodedIgnoreClass,
        window.resourceClass,
        window.resourceName,
        KWINCONFIG.matchResourceName,
      ) ||
      matchWords(this.window.caption, KWINCONFIG.ignoreTitle) >= 0 ||
      DriverWindow.isContain(KWINCONFIG.ignoreRole, window.windowRole) ||
      (KWINCONFIG.tileNothing &&
        !DriverWindow.isContain(KWINCONFIG.tilingClass, window.resourceClass));
  }
  /* A destroyed KwinWindow wrapper reads its properties as undefined or throws
   * instead of exposing deleted === true, so `!deleted` would wrongly report a
   * dead window as alive. Only a valid wrapper reporting deleted === false is
   * alive; a missing/undefined/erroring read means dead. Mirrors outputIsAlive. */
  public isAlive(): boolean {
    try {
      return !!this.window && this.window.deleted === false;
    } catch (_) {
      return false;
    }
  }
  public commit(
    ctx: IDriverContext,
    geometry?: Rect,
    noBorder?: boolean,
    windowLayer?: WindowLayer,
  ) {
    if (!this.window || this.window.deleted) return;
    LOG?.send(
      LogModules.window,
      "KwinWindow#commit",
      `geometry:${geometry}, noBorder:${noBorder}, windowLayer:${windowLayer}`,
    );
    if (this.window.resize) return;

    if (noBorder !== undefined) {
      if (!this.noBorderManaged && noBorder)
        /* Backup border state when transitioning from unmanaged to managed */
        this.noBorderOriginal = this.window.noBorder;
      else if (this.noBorderManaged && !this.window.noBorder)
        /* If border is enabled while in managed mode, remember it.
         * Note that there's no way to know if border is re-disabled in managed mode. */
        this.noBorderOriginal = false;

      if (noBorder)
        /* (Re)entering managed mode: remove border. */
        this.window.noBorder = true;
      else if (this.noBorderManaged)
        /* Exiting managed mode: restore original value. */
        this.window.noBorder = this.noBorderOriginal;

      /* update mode */
      this.noBorderManaged = noBorder;
    }

    if (windowLayer !== undefined) {
      this.layerManaged = true;
      if (windowLayer === WindowLayer.Above) this.window.keepAbove = true;
      else if (windowLayer === WindowLayer.Below) this.window.keepBelow = true;
      else if (windowLayer === WindowLayer.Normal) {
        this.window.keepAbove = false;
        this.window.keepBelow = false;
      }
    }

    if (geometry !== undefined) {
      geometry = this.adjustGeometry(geometry);
      if (KWINCONFIG.preventProtrusion) {
        /* Resolve to a live output first: on the hotplug/resume path the
         * window can still point at a destroyed output, and handing that
         * to workspace.clientArea()/getNeighborOutput() can crash KWin --
         * the very path this fallback exists to avoid. */
        const winOutput = this.resolvedOutput;
        const area = toRect(
          this.workspace.clientArea(
            ClientAreaOption.PlacementArea,
            winOutput,
            this.workspace.currentDesktop,
          ),
        );
        if (
          geometry.x < area.x &&
          ctx.getNeighborOutput("left", winOutput) === null
        ) {
          geometry.x = area.x;
        }
        if (
          geometry.y < area.y &&
          ctx.getNeighborOutput("up", winOutput) === null
        ) {
          geometry.y = area.y;
        }
        if (
          geometry.maxX > area.maxX &&
          ctx.getNeighborOutput("right", winOutput) === null
        ) {
          if (geometry.width > area.width) {
            geometry.x = area.x;
            geometry.width = area.width;
          } else {
            geometry.x = area.maxX - geometry.width;
          }
        }
        if (
          geometry.maxY > area.maxY &&
          ctx.getNeighborOutput("down", winOutput) === null
        ) {
          if (geometry.height > area.height) {
            geometry.y = area.y;
            geometry.height = area.height;
          } else {
            geometry.y = area.maxY - geometry.height;
          }
        }
        geometry = this.adjustGeometry(geometry);
      }
      if (this.window.deleted) return;
      /* Compare with the last request, not with the frame the window settled
       * on: a client can answer with another size for as long as it lives, such
       * as 1075.625 for a request of 1075 at 160% scale, and an arrange that
       * changes nothing is no resize. Without a request to compare with, a
       * difference below one pixel is only that rounding. */
      const baseline = this.lastRequestedGeometry ?? this.window.frameGeometry;
      if (
        Math.abs(geometry.width - baseline.width) >= 1 ||
        Math.abs(geometry.height - baseline.height) >= 1
      )
        ctx.onWindowSizeCommitted(this.window);
      this.lastRequestedGeometry = geometry;
      this.window.frameGeometry = toQRect(geometry);
    } else {
      /* Natively maximized or fullscreen: no size of ours is in effect, so the
       * next request is a resize even if KWin already restored the frame. */
      this.lastRequestedGeometry = new Rect(0, 0, 0, 0);
    }
  }
  /**
   * Put the window straight at `geometry`, which may be on another output:
   * KWin then moves the window to that output. Used to move a window to
   * another output and into its tile in one step.
   */
  public moveTo(geometry: Rect): void {
    if (this.window.deleted) return;
    geometry = this.adjustGeometry(geometry);
    this.lastRequestedGeometry = geometry;
    this.window.frameGeometry = toQRect(geometry);
  }
  /* The window's size is no longer ours to compare against -- it floats, so the
   * user owns it, or the window left the layout. The next request has to be
   * compared with the frame, with the rounding tolerance, instead of with a
   * request that no longer describes the window. */
  public forgetRequestedGeometry(): void {
    this.lastRequestedGeometry = null;
  }
  public toString(): string {
    return `${debugWin(this.window)}`;
  }
  public setMinimizedByScript(minimized: boolean): void {
    if (this.window.deleted) return;
    if (!this.minimizedManaged) {
      // Capture on first write, not construction: the user or application may
      // have changed this state before Monocle first takes control of it.
      this.minimizedOriginal = this.window.minimized;
      this.minimizedManaged = true;
    }
    this.window.minimized = minimized;
  }

  /**
   * Hide a new window until KWin has applied the tiled geometry.
   *
   * A Wayland window is already mapped at the compositor's placement position
   * when windowAdded arrives, while a size-changing geometry request takes
   * effect only on the client's next commit. Keeping opacity at zero until
   * then avoids showing the window at the placement position first, which is
   * noticeable on slower systems.
   */
  public hideUntilGeometryApplied(): void {
    if (this.revealPending || !this.isAlive()) return;
    this.opacityOriginal = this.window.opacity;
    this.revealPending = true;
    this.window.opacity = 0;
  }

  public get isRevealPending(): boolean {
    return this.revealPending;
  }

  /** Undo hideUntilGeometryApplied(); safe to call at any time. */
  public reveal(): void {
    if (!this.revealPending) return;
    this.revealPending = false;
    if (!this.isAlive()) return;
    this.window.opacity = this.opacityOriginal;
  }

  /**
   * Whether KWin has already applied the last geometry request.
   *
   * A pure move is applied immediately, but a move that comes with a size
   * change waits until the client acknowledges the xdg configure and commits
   * a new buffer. The client may legitimately settle on another size (it
   * snaps to its own steps), so only the position has to match.
   */
  public isGeometryApplied(): boolean {
    const requested = this.lastRequestedGeometry;
    if (
      requested === null ||
      (requested.width === 0 && requested.height === 0)
    )
      return true;
    try {
      const frame = this.window.frameGeometry;
      const applied =
        Math.abs(frame.x - requested.x) < 1 &&
        Math.abs(frame.y - requested.y) < 1;
      LOG?.send(
        LogModules.window,
        "isGeometryApplied",
        `id:${this.id}, requested:${requested}, frame:${frame.x},${frame.y} ${frame.width}x${frame.height}, applied:${applied}`,
      );
      return applied;
    } catch (_) {
      /* A destroyed wrapper must not keep a window hidden forever. */
      LOG?.send(
        LogModules.window,
        "isGeometryApplied",
        `id:${this.id}, destroyed wrapper`,
      );
      return false;
    }
  }

  /** Restore only window properties that this driver instance managed. */
  public dispose(): void {
    if (!this.window || this.window.deleted) return;
    try {
      if (this.noBorderManaged) this.window.noBorder = this.noBorderOriginal;
      if (this.layerManaged) {
        this.window.keepAbove = this.keepAboveOriginal;
        this.window.keepBelow = this.keepBelowOriginal;
      }
      if (this.minimizedManaged) this.window.minimized = this.minimizedOriginal;
      if (this.revealPending) this.window.opacity = this.opacityOriginal;
    } catch (_) {
      /* The KWin window may be destroyed while the runtime is reloading. */
    }
    this.noBorderManaged = false;
    this.layerManaged = false;
    this.minimizedManaged = false;
    this.revealPending = false;
  }
  /* A destroyed KwinWindow wrapper reads its properties as undefined or throws
   * instead of exposing deleted === true, so `!deleted` alone would let it
   * through and the next read would abort the whole arrange. Treat such a
   * window as gone, the same way isAlive() does. */
  public visible(srf: ISurface): boolean {
    if (!this.isAlive()) return false;
    try {
      const ksrf = srf as KWinSurface;
      return (
        !this.window.deleted &&
        !this.window.minimized &&
        (this.window.onAllDesktops ||
          this.window.desktops.indexOf(ksrf.vDesktop) !== -1) &&
        (this.window.activities.length === 0 /* on all activities */ ||
          this.window.activities.indexOf(ksrf.activity) !== -1) &&
        this.resolvedOutput === ksrf.output
      );
    } catch (_) {
      /* Some Qt versions throw on a destroyed wrapper's reads instead of
       * returning undefined. */
      return false;
    }
  }
  public updateSrfTime(srfId: string): void {
    if (srfId !== this._srfTime.srfId) {
      this._srfTime.srfId = srfId;
      this._srfTime.time = getTime();
    }
  }
  private _getFloatConfig(window: KwinWindow): DriverFloatConfig {
    const configs = CONFIG.floatConfig.config;
    const defaults: DriverFloatConfig = {
      shouldFloat: false,
      auto: CONFIG.floatAsDefault,
      width: this._nativeFloatGeometry.width,
      height: this._nativeFloatGeometry.height,
      leftIndent: { value: this._nativeFloatGeometry.x, unit: "px" },
      topIndent: { value: this._nativeFloatGeometry.y, unit: "px" },
      stepWidth: CONFIG.floatConfig.sizeStepWidth,
      stepHeight: CONFIG.floatConfig.sizeStepHeight,
    };
    if (!configs || configs.length === 0) return defaults;

    for (const cfg of configs) {
      if (cfg.class) {
        const classes = cfg.class
          .split(",")
          .map((c) => c.trim())
          .filter((c) => c !== "");
        if (classes.length > 0) {
          if (
            !DriverWindow.isClassMatched(
              classes,
              window.resourceClass,
              window.resourceName,
              KWINCONFIG.matchResourceName,
            )
          )
            continue;
        }
      }

      if (cfg.title) {
        if (!DriverWindow.isContain([cfg.title], window.caption)) continue;
      }

      return {
        shouldFloat: cfg.shouldFloat,
        auto: cfg.auto,
        width: cfg.width ?? this._nativeFloatGeometry.width,
        height: cfg.height ?? this._nativeFloatGeometry.height,
        leftIndent: cfg.leftIndent ?? {
          value: this._nativeFloatGeometry.x,
          unit: "px",
        },
        topIndent: cfg.topIndent ?? {
          value: this._nativeFloatGeometry.y,
          unit: "px",
        },
        stepWidth: cfg.stepWidth ?? CONFIG.floatConfig.sizeStepWidth,
        stepHeight: cfg.stepHeight ?? CONFIG.floatConfig.sizeStepHeight,
      };
    }

    return defaults;
  }
  /* Hardcoded system classes are matched against both fields regardless of
   * the matchResourceName option, so they stay ignored without user
   * configuration. User "By Class" rules go through isClassMatched(). */
  public static isIgnoredByClass(
    userClasses: string[],
    hardcodedClasses: string[],
    resourceClass: string,
    resourceName: string,
    matchResourceName: boolean,
  ): boolean {
    return (
      DriverWindow.isContain(hardcodedClasses, resourceClass) ||
      DriverWindow.isContain(hardcodedClasses, resourceName) ||
      DriverWindow.isClassMatched(
        userClasses,
        resourceClass,
        resourceName,
        matchResourceName,
      )
    );
  }

  /* Class rules (ignore and float) match the class by default. The resource
   * name is matched only when the user opts in: on Wayland it is the
   * executable name, so every window of an application shares it. */
  public static isClassMatched(
    classes: string[],
    resourceClass: string,
    resourceName: string,
    matchResourceName: boolean,
  ): boolean {
    return (
      DriverWindow.isContain(classes, resourceClass) ||
      (matchResourceName && DriverWindow.isContain(classes, resourceName))
    );
  }

  public static isContain(filterList: string[], s: string): boolean {
    for (let filterWord of filterList) {
      if (
        filterWord.startsWith("[") &&
        filterWord[filterWord.length - 1] === "]"
      ) {
        if (
          s
            .toLowerCase()
            .includes(filterWord.toLowerCase().slice(1, filterWord.length - 1))
        )
          return true;
      } else if (s.toLowerCase() === filterWord.toLowerCase()) return true;
    }
    return false;
  }
  /** apply various resize hints to the given geometry */
  private adjustGeometry(geometry: Rect): Rect {
    let width = geometry.width;
    let height = geometry.height;

    /* do not resize fixed-size windows */
    if (!this.window.resizeable) {
      width = this.window.width;
      height = this.window.height;
    } else {
      width = clip(width, this.window.minSize.width, this.window.maxSize.width);
      height = clip(
        height,
        this.window.minSize.height,
        this.window.maxSize.height,
      );
    }

    return new Rect(geometry.x, geometry.y, width, height);
  }
  public _getInitFloatGeometry(): Rect {
    /* resolvedOutput, not window.output: this runs from the arrange path
     * (floatGeometry), where a fallback window may still hold a destroyed
     * output whose .geometry read would throw and abort the arrange. */
    let outputGeometry = this.resolvedOutput.geometry;
    if (CONFIG.floatConfig === null) {
      return toRect(outputGeometry);
    }

    const cfg = this.floatConfig;
    const nativeW = this._nativeFloatGeometry.width;
    const nativeH = this._nativeFloatGeometry.height;
    const nativeX = this._nativeFloatGeometry.x;
    const nativeY = this._nativeFloatGeometry.y;

    const cfgWidth = cfg.width ?? nativeW;
    const cfgHeight = cfg.height ?? nativeH;
    const defaultLeft: IndentValue = { value: nativeX, unit: "px" };
    const defaultTop: IndentValue = { value: nativeY, unit: "px" };
    const cfgLeft = cfg.leftIndent ?? defaultLeft;
    const cfgTop = cfg.topIndent ?? defaultTop;

    const hasCustomWidth = cfg.width !== null && cfg.width !== nativeW;
    const hasCustomHeight = cfg.height !== null && cfg.height !== nativeH;
    const hasCustomLeft =
      cfg.leftIndent !== null &&
      (cfg.leftIndent.value !== nativeX || cfg.leftIndent.unit !== "px");
    const hasCustomTop =
      cfg.topIndent !== null &&
      (cfg.topIndent.value !== nativeY || cfg.topIndent.unit !== "px");

    let width = hasCustomWidth
      ? cfgWidth
      : CONFIG.floatConfig.isNativeSizeOverride
        ? outputGeometry.width * (CONFIG.floatConfig.floatWidth / 100)
        : nativeW;
    let height = hasCustomHeight
      ? cfgHeight
      : CONFIG.floatConfig.isNativeSizeOverride
        ? outputGeometry.height * (CONFIG.floatConfig.floatHeight / 100)
        : nativeH;

    let x: number;
    let y: number;

    if (hasCustomLeft) {
      if (cfgLeft.unit === "%") {
        x = outputGeometry.x + outputGeometry.width * (cfgLeft.value / 100);
      } else {
        x = cfgLeft.value;
      }
    } else if (hasCustomWidth) {
      x = outputGeometry.x + outputGeometry.width / 2 - width / 2;
    } else {
      x = outputGeometry.x + outputGeometry.width / 2 - width / 2;
    }

    if (hasCustomTop) {
      if (cfgTop.unit === "%") {
        y = outputGeometry.y + outputGeometry.height * (cfgTop.value / 100);
      } else {
        y = cfgTop.value;
      }
    } else if (hasCustomHeight) {
      y = outputGeometry.y + outputGeometry.height / 2 - height / 2;
    } else {
      y = outputGeometry.y + outputGeometry.height / 2 - height / 2;
    }

    if (!this.window.resizeable) {
      if (this.window.maxSize.width < width) {
        x = x + (width - this.window.maxSize.width) / 2;
        width = this.window.maxSize.width;
      }

      if (this.window.maxSize.height < height) {
        y = y + (height - this.window.maxSize.height) / 2;
        height = this.window.maxSize.height;
      }
    } else {
      if (this.window.minSize.width > outputGeometry.width) {
        width = this.window.minSize.width;
        x = outputGeometry.x;
      }
      if (this.window.minSize.height > outputGeometry.height) {
        height = this.window.minSize.height;
        y = outputGeometry.y;
      }
      if (CONFIG.floatConfig.randomize) {
        x =
          x +
          getRandomInt(
            (x - outputGeometry.x) * (CONFIG.floatConfig.randomWidth / 100),
            true,
          );
        y =
          y +
          getRandomInt(
            (y - outputGeometry.y) * (CONFIG.floatConfig.randomHeight / 100),
            true,
          );
      }
    }

    return new Rect(x, y, width, height);
  }
}
