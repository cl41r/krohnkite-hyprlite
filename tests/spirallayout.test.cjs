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
  'src/layouts/spirallayout.ts',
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
  vm.runInContext(`this.__api = { SpiralLayout, Rect };`, context);

  const api = context.__api;
  const scene = {
    api,
    windows: new Map(),
    order: ids.slice(),
    layout: new api.SpiralLayout(null),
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

function applyLayout(scene) {
  const tiles = scene.order.map((id) => {
    const window = scene.windows.get(id);
    assert.ok(window, `window ${id} is not registered`);
    return window;
  });
  scene.layout.apply(scene.ctx, tiles, scene.area, scene.gap);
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

test('the spiral starts at the left tile and turns into the right half', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  assert.deepEqual(geometryOf(scene.windows.get('a')), [0, 0, 795, 900]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [1207, 455, 393, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [805, 455, 392, 445]);
});

test('hovering a list neighbour swaps the two windows', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  /* d already follows c, so the upper half of c swaps them instead of doing
   * nothing. */
  const action = drag(scene, 'd', 1400, 500);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'd', 'c']);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [1207, 455, 393, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 455, 392, 445]);
});

test('dragging to the trailing edge moves the window to the end', () => {
  const scene = buildScene(['a', 'b', 'c']);

  const action = drag(scene, 'a', 1200, 898);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'c', 'a']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 455, 795, 445]);
});

test('a later drop replaces the previous drag step instead of stacking it', () => {
  const scene = buildScene(['a', 'b', 'c']);

  let action = drag(scene, 'c', 1200, 700);
  assert.equal(action.result.isArrangeNeeded, false);

  /* c moves before b. */
  action = drag(scene, 'c', 1200, 200, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'c', 'b']);

  /* Back over c's starting slot: the preview is undone. */
  action = drag(scene, 'c', 1200, 700, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['a', 'b', 'c']);
});

test('dragging over its own tile changes nothing', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'a', 400, 500);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd']);
});

test('dragging the only window changes nothing', () => {
  const scene = buildScene(['a']);

  const action = drag(scene, 'a', 400, 500);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a']);
});
