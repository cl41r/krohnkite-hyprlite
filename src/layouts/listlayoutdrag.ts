/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/**
 * Drag-and-drop state shared by the list-based layouts (Tile, Three Column).
 *
 * Such a layout lays windows out in window-store order: `apply` receives the
 * tiled windows sorted by that list. A drag therefore rearranges the list and
 * the next arrange renders the new order, which is what shows the possible
 * drop position while the dragged window stays under the pointer.
 *
 * Every drop is computed from the arrangement captured when the drag started,
 * not from the previous preview: moving the pointer to another slot first
 * undoes the old drag step, so unrelated windows return to their places and a
 * second drop never stacks swaps. The pointer is matched against the slots of
 * that original arrangement, which also makes moving back to the starting
 * slot undo the drag.
 */
class ListLayoutDrag {
  /** Order and geometry of the preview the layout applied last. */
  private rendered: Map<string, Rect>;
  private order: string[];
  /** Order and geometry at the moment this drag started. */
  private initialOrder: string[];
  private initialRendered: Map<string, Rect>;
  private session: DragAction | null;
  private key: string | null;
  /** True while the store holds a preview instead of the initial order. */
  private previewActive: boolean;

  /**
   * `swapTarget` exchanges the dragged window with the target instead of
   * inserting between list neighbours. Layouts whose list order is not
   * spatial need it: Three Column stores the left stack after the right one,
   * so inserting before a left-stack tile would land in the right stack.
   *
   * `sameGroup`, when given, tells whether two list positions belong to one
   * layout group. Inserting is then limited to that group and windows are
   * exchanged across its boundary: Tile uses it so a stack window dropped on
   * the master takes the master slot instead of jumping to the top of the
   * stack.
   */
  constructor(
    private readonly swapTarget: boolean = false,
    private readonly sameGroup:
      | ((index: number, targetIndex: number) => boolean)
      | null = null,
  ) {
    this.rendered = new Map();
    this.order = [];
    this.initialOrder = [];
    this.initialRendered = new Map();
    this.session = null;
    this.key = null;
    this.previewActive = false;
  }

  /** Remember the order and geometry of the pass the layout just applied. */
  public record(tiles: WindowClass[]): void {
    this.rendered = new Map();
    this.order = [];
    for (const tile of tiles) {
      this.rendered.set(tile.id, tile.geometry);
      this.order.push(tile.id);
    }
  }

  public drag(ctx: EngineContext, dragAction: DragAction): void {
    if (!dragAction.window.isTiled) return;
    if (this.session !== dragAction) {
      this.session = dragAction;
      this.initialOrder = this.order.slice();
      this.initialRendered = new Map(this.rendered);
      this.key = null;
      this.previewActive = false;
    }
    if (this.initialOrder.length < 2) return;

    const windowId = dragAction.window.id;
    const initialIndex = this.initialOrder.indexOf(windowId);
    if (initialIndex < 0) return;
    const pointer = dragAction.mousePointer;

    const area = dragAction.tilesArea ?? dragAction.workingArea;
    const edge = this.edgeAt(area, pointer);
    if (edge !== null) {
      const key = `edge:${edge}`;
      if (key === this.key) return;
      this.key = key;
      const targetId =
        edge === "first"
          ? this.initialOrder[0]
          : this.initialOrder[this.initialOrder.length - 1];
      if (targetId === windowId) {
        this.undoPreview(ctx, dragAction);
        return;
      }
      if (!this.beginOperation(ctx)) return;
      ctx.moveWindowByWinId(dragAction.window, targetId, edge === "last");
      dragAction.result.isArrangeNeeded = true;
      return;
    }

    const targetId = this.targetAt(pointer);
    if (targetId === null) {
      /* A gap between the starting slots or the area outside them: keep the
       * current preview. Undoing here would make the dragged window flash
       * back to its starting slot while the pointer crosses a gap. */
      return;
    }
    if (targetId === windowId) {
      /* Back over the slot the drag started from: show the original
       * arrangement again. */
      this.key = null;
      this.undoPreview(ctx, dragAction);
      return;
    }
    const targetIndex = this.initialOrder.indexOf(targetId);
    if (targetIndex < 0) return;

    const acrossGroups =
      this.sameGroup !== null && !this.sameGroup(initialIndex, targetIndex);
    if (this.swapTarget || acrossGroups) {
      const swapKey = `target:${targetId}:${targetIndex}`;
      if (swapKey === this.key) return;
      const target = ctx.getWindowById(targetId);
      if (target === null) return;
      if (!this.beginOperation(ctx)) return;
      this.key = swapKey;
      ctx.swapWindows(dragAction.window, target);
      dragAction.result.isArrangeNeeded = true;
      return;
    }

    const before = this.isBefore(targetId, pointer);
    const side = before ? "before" : "after";
    const key = `target:${targetId}:${targetIndex}:${side}`;
    if (key === this.key) return;
    if (!this.beginOperation(ctx)) return;
    this.key = key;

    /* A window that already sits on the requested side has no room to move
     * there, so that half would do nothing. Exchange it with the target
     * instead: hovering any half of another window reorders the layout, like
     * the plain drop-swap it replaces. */
    const adjacent = before
      ? initialIndex === targetIndex - 1
      : initialIndex === targetIndex + 1;

    ctx.moveWindowByWinId(
      dragAction.window,
      targetId,
      adjacent ? before : !before,
    );
    dragAction.result.isArrangeNeeded = true;
  }

  /** Return the store to the arrangement this drag started from. */
  private beginOperation(ctx: EngineContext): boolean {
    if (!ctx.reorderWindows(this.initialOrder)) return false;
    this.previewActive = true;
    return true;
  }

  /** Undo the current preview, if one is shown, and arrange again. */
  private undoPreview(ctx: EngineContext, dragAction: DragAction): void {
    if (!this.previewActive) return;
    if (!ctx.reorderWindows(this.initialOrder)) return;
    this.previewActive = false;
    dragAction.result.isArrangeNeeded = true;
  }

  /**
   * The end of the list the pointer is near, if any.
   *
   * An area edge only counts next to the tile that actually ends the list:
   * every window of a vertical stack sits on the right edge of the screen,
   * but moving inside the top one must not move it to the end of the stack.
   * The edge is therefore active only on the side of the first/last tile that
   * faces away from its list neighbour, and only within that tile's span.
   */
  private edgeAt(area: Rect, pointer: QPoint): "first" | "last" | null {
    if (this.initialOrder.length < 2) return null;
    const first = this.initialRendered.get(this.initialOrder[0]);
    const second = this.initialRendered.get(this.initialOrder[1]);
    if (
      first !== undefined &&
      second !== undefined &&
      this.isPastEnd(area, pointer, first, second)
    )
      return "first";

    const last = this.initialRendered.get(
      this.initialOrder[this.initialOrder.length - 1],
    );
    const beforeLast = this.initialRendered.get(
      this.initialOrder[this.initialOrder.length - 2],
    );
    if (
      last !== undefined &&
      beforeLast !== undefined &&
      this.isPastEnd(area, pointer, last, beforeLast)
    )
      return "last";
    return null;
  }

  /**
   * Whether the pointer is at the area edge behind `tile`, away from its list
   * neighbour, and within the tile's span along that edge. The edge must also
   * belong to that tile: the centremost master of the three-column layout is
   * not behind the left screen edge, even though the list starts with it.
   */
  private isPastEnd(
    area: Rect,
    pointer: QPoint,
    tile: Rect,
    neighbour: Rect,
  ): boolean {
    const dx = tile.center.x - neighbour.center.x;
    const dy = tile.center.y - neighbour.center.y;
    if (Math.abs(dx) >= Math.abs(dy)) {
      const direction: Direction = dx > 0 ? "right" : "left";
      const withinSpan = pointer.y >= tile.y && pointer.y <= tile.maxY;
      return (
        withinSpan &&
        this.isOuter(tile, direction) &&
        this.isEdgeZone(area, pointer, direction)
      );
    }
    const direction: Direction = dy > 0 ? "down" : "up";
    const withinSpan = pointer.x >= tile.x && pointer.x <= tile.maxX;
    return (
      withinSpan &&
      this.isOuter(tile, direction) &&
      this.isEdgeZone(area, pointer, direction)
    );
  }

  /** Whether no other starting tile is further out towards `direction`. */
  private isOuter(tile: Rect, direction: Direction): boolean {
    for (const id of this.initialOrder) {
      const rect = this.initialRendered.get(id);
      if (rect === undefined) continue;
      switch (direction) {
        case "left":
          if (rect.x < tile.x) return false;
          break;
        case "right":
          if (rect.maxX > tile.maxX) return false;
          break;
        case "up":
          if (rect.y < tile.y) return false;
          break;
        case "down":
          if (rect.maxY > tile.maxY) return false;
          break;
      }
    }
    return true;
  }

  private isEdgeZone(
    area: Rect,
    pointer: QPoint,
    direction: Direction,
  ): boolean {
    switch (direction) {
      case "left":
        return area.isLeftZone(pointer);
      case "right":
        return area.isRightZone(pointer);
      case "up":
        return area.isTopZone(pointer);
      case "down":
        return area.isBottomZone(pointer);
    }
  }

  /**
   * The starting slot under the pointer. Slots come from the pre-drag
   * arrangement, so the window the user sees there is only relevant as far as
   * it still occupies its original place.
   */
  private targetAt(pointer: QPoint): string | null {
    for (const id of this.initialOrder) {
      const rect = this.initialRendered.get(id);
      if (rect !== undefined && rect.includesPoint(pointer)) return id;
    }
    return null;
  }

  /**
   * Whether the pointer is on the side of the target that comes earlier in
   * the tile list. The direction towards the list neighbours defines that
   * side, so the check follows the layout without knowing its rotation: the
   * pointer is "before" when it lies closer to the previous tile than to the
   * next one.
   */
  private isBefore(targetId: string, pointer: QPoint): boolean {
    const index = this.initialOrder.indexOf(targetId);
    const rect = this.initialRendered.get(targetId);
    if (rect === undefined) return false;

    const previous =
      index > 0
        ? this.initialRendered.get(this.initialOrder[index - 1])
        : undefined;
    const next =
      index < this.initialOrder.length - 1
        ? this.initialRendered.get(this.initialOrder[index + 1])
        : undefined;
    const center = rect.center;
    const projection = (other: Rect | undefined): number | null => {
      if (other === undefined) return null;
      const dx = other.center.x - center.x;
      const dy = other.center.y - center.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length === 0) return null;
      return (
        (dx * (pointer.x - center.x) + dy * (pointer.y - center.y)) / length
      );
    };

    const toPrevious = projection(previous);
    const toNext = projection(next);
    if (toPrevious === null && toNext === null) return false;
    if (toPrevious === null) return toNext !== null && toNext < 0;
    if (toNext === null) return toPrevious > 0;
    return toPrevious > toNext;
  }
}
