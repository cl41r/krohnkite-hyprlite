/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

const SOURCES = [
  'src/util/func.ts',
  'src/util/rect.ts',
  'src/util/rectdelta.ts',
  'src/layouts/layoututils.ts',
  'src/layouts/layoutpart.ts',
  'src/layouts/listlayoutdrag.ts',
  'src/layouts/tilelayout.ts',
];

function addWindow(scene, id) {
  const window = {
    id,
    focusTime: 0,
    minSize: { width: 1, height: 1 },
    weight: 1,
    state: 'Undecided',
    geometry: null,
    isTiled: true,
    isAlive: () => true,
  };
  scene.windows.set(id, window);
  return window;
}

function buildScene(ids, options = {}) {
  const context = vm.createContext({ print: () => {} });
  vm.runInContext(
    `
    var RectParts = { Top: 0, Bottom: 1, Left: 2, Right: 3, Whole: 4 };
    var WindowState = { Tiled: 'Tiled' };
    var KrohnkiteAction = {
      Increase: 'Increase',
      Decrease: 'Decrease',
      Rotate: 'Rotate',
      RotatePart: 'RotatePart',
      DWMLeft: 'DWMLeft',
      DWMRight: 'DWMRight'
    };
    var CONFIG = { tileLayoutInitialAngle: '0' };
    `,
    context,
  );

  const source = SOURCES.map((file) =>
    fs.readFileSync(path.join(ROOT, file), 'utf8'),
  ).join('\n');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2015,
      removeComments: true,
    },
  }).outputText;
  vm.runInContext(transpiled, context);
  vm.runInContext(`this.__api = { TileLayout, Rect };`, context);

  const api = context.__api;
  const scene = {
    api,
    windows: new Map(),
    order: ids.slice(),
    layout: new api.TileLayout(null),
    area: new api.Rect(0, 0, 1600, 900),
    gap: 10,
  };
  if (options.angle !== undefined) scene.layout.parts.rotate(options.angle);
  if (options.masters !== undefined) {
    scene.layout.parts.inner.primarySize = options.masters;
  }

  const prevMaster = new Map();
  scene.ctx = {
    getWindowById: (id) => scene.windows.get(id) ?? null,
    setPrevMaster: (window, prev) => prevMaster.set('srf', prev),
    getPrevMaster: () => prevMaster.get('srf') ?? null,
    swapWindows: (first, second) => {
      const firstIdx = scene.order.indexOf(first.id);
      const secondIdx = scene.order.indexOf(second.id);
      if (firstIdx === -1 || secondIdx === -1) return;
      scene.order[firstIdx] = second.id;
      scene.order[secondIdx] = first.id;
    },
    reorderWindows: (order) => {
      if (order.length !== scene.order.length) return false;
      const wanted = new Set(order);
      if (!scene.order.every((id) => wanted.has(id))) return false;
      order.forEach((id, i) => (scene.order[i] = id));
      return true;
    },
    moveWindowByWinId: (window, targetId, after) => {
      const srcIdx = scene.order.indexOf(window.id);
      const destIdx = scene.order.indexOf(targetId);
      if (srcIdx === -1 || destIdx === -1) return;
      if (srcIdx > destIdx) {
        scene.order.splice(srcIdx, 1);
        scene.order.splice(after ? destIdx + 1 : destIdx, 0, window.id);
      } else if (destIdx > srcIdx) {
        scene.order.splice(srcIdx, 1);
        scene.order.splice(after ? destIdx : destIdx - 1, 0, window.id);
      }
    },
  };

  ids.forEach((id) => addWindow(scene, id));
  applyLayout(scene);
  return scene;
}

function applyLayout(scene, area, gap) {
  const tiles = scene.order.map((id) => {
    const window = scene.windows.get(id);
    assert.ok(window, `window ${id} is not registered`);
    return window;
  });
  scene.layout.apply(
    scene.ctx,
    tiles,
    area ?? scene.area,
    gap ?? scene.gap,
  );
  return tiles;
}

function geometryOf(window) {
  assert.ok(window.geometry, `window ${window.id} has no geometry`);
  return [
    window.geometry.x,
    window.geometry.y,
    window.geometry.width,
    window.geometry.height,
  ];
}

/**
 * Run one drag tick. Once the layout asks for a reflow, the test plays the
 * engine: the windows are laid out again in the order the drag produced.
 */
function drag(scene, id, x, y, options = {}) {
  const pointer = { x, y };
  const action =
    options.action ??
    {
      result: { isProcessed: false, isArrangeNeeded: false },
      actionTime: 0,
      srf: {},
      initialSrfId: '',
      workingArea: options.workingArea ?? scene.area,
      tilesArea: options.tilesArea ?? null,
      window: scene.windows.get(id),
      dockTarget: null,
      mousePointer: pointer,
      middlePointer: pointer,
      neighbors: { left: false, right: false, up: false, down: false },
      neighborsSrfId: null,
      dockSnapshots: {},
      initialState: 'Tiled',
      isLayoutHasDragStep: true,
    };
  if (options.action !== undefined) {
    action.result = { isProcessed: false, isArrangeNeeded: false };
    action.mousePointer = pointer;
    action.middlePointer = pointer;
  }
  scene.layout.drag(scene.ctx, action);
  if (action.result.isArrangeNeeded) {
    applyLayout(scene, options.tilesArea ?? scene.area);
  }
  return action;
}

test('the default layout puts the master on the left and the stack on the right', () => {
  const scene = buildScene(['a', 'b', 'c']);

  assert.deepEqual(geometryOf(scene.windows.get('a')), [0, 0, 795, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 455, 795, 445]);
});

test('dragging over the upper half of a stack window inserts before it', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'c', 1200, 100);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b']);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 455, 795, 445]);
});

test('dragging over the lower half of a stack window inserts after it', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'b', 1200, 700);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 455, 795, 445]);
});

test('dragging onto the master makes the window master', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'c', 400, 500);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'b', 'a']);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 0, 795, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 455, 795, 445]);
});

test('dragging a lower stack window onto the master swaps it in place', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  /* A middle stack window must take the master slot, not jump to the top of
   * the stack. */
  const middle = drag(scene, 'c', 400, 500);
  assert.equal(middle.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'b', 'a', 'd']);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 0, 795, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 293]);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 303, 795, 293]);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [805, 606, 795, 294]);
});

test('a later drop replaces the previous drag step instead of stacking it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  let action = drag(scene, 'd', 1200, 800);
  assert.equal(action.result.isArrangeNeeded, false);

  /* Swap d with the master. */
  action = drag(scene, 'd', 400, 500, { action });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['d', 'b', 'c', 'a']);

  /* Point at the middle slot: the master swap is undone first, so c takes
   * d's starting slot and the original master returns to its place. */
  action = drag(scene, 'd', 1200, 450, { action });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'd', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 606, 795, 294]);
});

test('crossing a gap between stack slots keeps the preview', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  let action = drag(scene, 'b', 1200, 150);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'b', 1200, 500, { action });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b', 'd']);

  /* The gap between the starting slots of b and c must not undo the preview
   * and send b back to the top. */
  action = drag(scene, 'b', 1200, 298, { action });
  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'c', 'b', 'd']);
});

test('dragging to the leading edge moves the window to the master slot', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'c', 2, 500);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'a', 'b']);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 0, 795, 900]);
});

test('dragging to the trailing edge moves the window to the end', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'a', 1200, 898);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'c', 'a']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 455, 795, 445]);
});

test('a rotated layout maps the edges to its own axes', () => {
  const scene = buildScene(['a', 'b', 'c', 'd'], { angle: 90, masters: 2 });

  const leading = drag(scene, 'd', 2, 300);
  assert.equal(leading.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['d', 'a', 'b', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 0, 795, 445]);

  const trailingScene = buildScene(['a', 'b', 'c', 'd'], {
    angle: 90,
    masters: 2,
  });
  const trailing = drag(trailingScene, 'a', 1598, 700);
  assert.equal(trailing.result.isArrangeNeeded, true);
  assert.deepEqual(trailingScene.order, ['b', 'c', 'd', 'a']);
  assert.deepEqual(
    geometryOf(trailingScene.windows.get('a')),
    [805, 455, 795, 445],
  );
});

test('moving inside the outer edge of a stack tile does not reorder it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  /* The right edge runs through every stack tile; moving the top-right
   * window inside its own tile must not send it to the bottom of the stack. */
  const top = drag(scene, 'b', 1500, 100);
  assert.equal(top.result.isArrangeNeeded, false);

  const middle = drag(scene, 'c', 1500, 500);
  assert.equal(middle.result.isArrangeNeeded, false);

  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd']);
});

test('dragging down to the bottom edge moves the window to the end', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'b', 1200, 898);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'd', 'b']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 606, 795, 294]);
});

test('edge zones follow the tiles area when a dock shrinks it', () => {
  const scene = buildScene(['a', 'b', 'c']);
  const tilesArea = new scene.api.Rect(600, 0, 1000, 900);

  const action = drag(scene, 'c', 620, 500, { tilesArea });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'a', 'b']);
});

test('dragging over its own tile changes nothing', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'a', 400, 500);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'b', 'c']);
});

test('hovering the no-op half of an adjacent window swaps the windows', () => {
  const scene = buildScene(['a', 'b', 'c']);

  /* b already follows the master, so its right half has no free position;
   * the windows swap instead of the drag doing nothing. */
  const overMaster = drag(scene, 'b', 700, 500);
  assert.equal(overMaster.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'a', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [0, 0, 795, 900]);

  /* Same below the stack: b already precedes c, so the upper half of c
   * swaps them instead of being ignored. */
  const other = buildScene(['a', 'b', 'c']);
  const overStack = drag(other, 'b', 1200, 500);
  assert.equal(overStack.result.isArrangeNeeded, true);
  assert.deepEqual(other.order, ['a', 'c', 'b']);
  assert.deepEqual(geometryOf(other.windows.get('b')), [805, 455, 795, 445]);
});

test('a drag is reversible while the button is held', () => {
  const scene = buildScene(['a', 'b', 'c']);

  let action = drag(scene, 'b', 1200, 100);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'b', 1200, 700, { action });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b']);

  action = drag(scene, 'b', 1200, 100, { action });
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 455, 795, 445]);
});

test('dragging the only window changes nothing', () => {
  const scene = buildScene(['a']);

  const action = drag(scene, 'a', 1598, 500);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a']);
});
