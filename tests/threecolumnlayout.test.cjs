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
  'src/layouts/listlayoutdrag.ts',
  'src/layouts/threecolumnlayout.ts',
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

function buildScene(ids) {
  const context = vm.createContext({ print: () => {} });
  vm.runInContext(
    `
    var RectParts = { Top: 0, Bottom: 1, Left: 2, Right: 3, Whole: 4 };
    var WindowState = { Tiled: 'Tiled' };
    var KrohnkiteAction = {
      Increase: 'Increase',
      Decrease: 'Decrease',
      DWMLeft: 'DWMLeft',
      DWMRight: 'DWMRight'
    };
    var CONFIG = {};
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
  vm.runInContext(`this.__api = { ThreeColumnLayout, Rect };`, context);

  const api = context.__api;
  const scene = {
    api,
    windows: new Map(),
    order: ids.slice(),
    layout: new api.ThreeColumnLayout(null),
    area: new api.Rect(0, 0, 1600, 900),
    gap: 10,
  };

  scene.ctx = {
    getWindowById: (id) => scene.windows.get(id) ?? null,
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
 * Run one drag tick. Pass an existing `action` to continue the same drag, as
 * the engine does while the button is held. Once the layout asks for a
 * reflow, the test plays the engine: the windows are laid out again in the
 * order the drag produced.
 */
function drag(scene, id, x, y, action = null) {
  const pointer = { x, y };
  if (action === null) {
    action = {
      result: { isProcessed: false, isArrangeNeeded: false },
      actionTime: 0,
      srf: {},
      initialSrfId: '',
      workingArea: scene.area,
      tilesArea: null,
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
  } else {
    action.result = { isProcessed: false, isArrangeNeeded: false };
    action.mousePointer = pointer;
    action.middlePointer = pointer;
  }
  scene.layout.drag(scene.ctx, action);
  if (action.result.isArrangeNeeded) applyLayout(scene);
  return action;
}

test('the default layout puts the master between the two stacks', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  assert.deepEqual(geometryOf(scene.windows.get('a')), [461, 0, 677, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [1148, 0, 452, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 0, 451, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 455, 451, 445]);
});

test('dragging over the upper half of a stack window inserts before it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'd', 200, 100);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'd', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 0, 451, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 455, 451, 445]);
});

test('dragging the top-right window onto the top-left swaps their slots', () => {
  const scene = buildScene(['a', 'b', 'c', 'd', 'e']);

  /* b is the upper window of the right stack, d the upper one of the left
   * stack. The dragged window must take d's slot and leave the lower window
   * of the right stack alone. */
  const action = drag(scene, 'b', 200, 100);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'd', 'c', 'b', 'e']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [0, 0, 451, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [1148, 0, 452, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [1148, 455, 452, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('e')), [0, 455, 451, 445]);
});

test('a later drop replaces the previous drag step instead of stacking it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd', 'e']);

  let action = drag(scene, 'd', 200, 200);
  assert.equal(action.result.isArrangeNeeded, false);

  /* Swap d with the master. */
  action = drag(scene, 'd', 800, 450, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['d', 'b', 'c', 'a', 'e']);

  /* Point at the right-top slot: the master swap is undone first, so b takes
   * d's starting slot and the original master returns to its place. */
  action = drag(scene, 'd', 1200, 200, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'd', 'c', 'b', 'e']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [461, 0, 677, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [0, 0, 451, 445]);
});

test('a drag is reversible while the button is held', () => {
  const scene = buildScene(['a', 'b', 'c', 'd', 'e']);

  /* Pick the upper window of the left stack, drop it lower without
   * releasing, then bring it back: the windows must swap back too. */
  let action = drag(scene, 'd', 200, 200);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'd', 200, 700, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'e', 'd']);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 455, 451, 445]);

  action = drag(scene, 'd', 200, 200, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 0, 451, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('e')), [0, 455, 451, 445]);
});

test('hovering the no-op half of an adjacent window swaps the windows', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  /* b already follows the master, so the right half of a swaps them. */
  const action = drag(scene, 'b', 1100, 450);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'a', 'c', 'd']);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [461, 0, 677, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [1148, 0, 452, 900]);
});

test('dragging a left-stack window to the left edge keeps it in the stack', () => {
  const scene = buildScene(['a', 'b', 'c', 'd', 'e']);

  /* The master is in the centre: the left screen edge belongs to the left
   * stack, so moving a left column window there must not make it master. */
  const top = drag(scene, 'd', 2, 200);
  assert.equal(top.result.isArrangeNeeded, false);

  const bottom = drag(scene, 'e', 2, 700);
  assert.equal(bottom.result.isArrangeNeeded, false);

  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd', 'e']);
});

test('crossing a gap between stack slots keeps the preview', () => {
  const scene = buildScene(['a', 'b', 'c', 'd', 'e']);

  let action = drag(scene, 'b', 1200, 200);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'b', 1200, 700, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b', 'd', 'e']);

  /* The gap between b and c must not undo the preview. */
  action = drag(scene, 'b', 1200, 450, action);
  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'c', 'b', 'd', 'e']);
});

test('dragging to the trailing edge moves the window to the end', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'a', 200, 898);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'c', 'd', 'a']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [0, 455, 451, 445]);
});

test('moving inside the outer edge of a stack tile does not reorder it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'b', 1590, 450);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd']);
});

test('dragging over its own tile changes nothing', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'a', 800, 450);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd']);
});

test('dragging the only window changes nothing', () => {
  const scene = buildScene(['a']);

  const action = drag(scene, 'a', 800, 450);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a']);
});
