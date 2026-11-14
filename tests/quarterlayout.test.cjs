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
  'src/layouts/quarterlayout.ts',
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
    var WindowState = { Tiled: 'Tiled', TiledAfloat: 'TiledAfloat' };
    var CONFIG = { quarterLayoutReset: false };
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
  vm.runInContext(`this.__api = { QuarterLayout, Rect };`, context);

  const api = context.__api;
  const scene = {
    api,
    windows: new Map(),
    order: ids.slice(),
    layout: new api.QuarterLayout(),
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
      if (order.length > scene.order.length) return false;
      const wanted = new Set(order);
      if (!order.every((id) => scene.order.includes(id))) return false;
      const slots = [];
      scene.order.forEach((id, i) => {
        if (wanted.has(id)) slots.push(i);
      });
      if (slots.length !== order.length) return false;
      slots.forEach((slot, i) => (scene.order[slot] = order[i]));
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
 * the engine does while the button is held.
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

test('the default layout fills the four quarters', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  assert.deepEqual(geometryOf(scene.windows.get('a')), [0, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('b')), [805, 0, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [805, 455, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('d')), [0, 455, 795, 445]);
});

test('hovering another quarter swaps the two windows', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'a', 1200, 700);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'b', 'a', 'd']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 455, 795, 445]);
  assert.deepEqual(geometryOf(scene.windows.get('c')), [0, 0, 795, 445]);
});

test('a later drop replaces the previous drag step instead of stacking it', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  let action = drag(scene, 'a', 400, 200);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'a', 1200, 700, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'b', 'a', 'd']);

  /* The first swap is undone, then a swaps with b. */
  action = drag(scene, 'a', 1200, 200, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['b', 'a', 'c', 'd']);
  assert.deepEqual(geometryOf(scene.windows.get('a')), [805, 0, 795, 445]);
});

test('crossing the gap between quarters keeps the preview', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  let action = drag(scene, 'a', 400, 200);
  assert.equal(action.result.isArrangeNeeded, false);

  action = drag(scene, 'a', 1200, 700, action);
  assert.equal(action.result.isArrangeNeeded, true);
  assert.deepEqual(scene.order, ['c', 'b', 'a', 'd']);

  action = drag(scene, 'a', 800, 200, action);
  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['c', 'b', 'a', 'd']);
});

test('dragging over its own quarter changes nothing', () => {
  const scene = buildScene(['a', 'b', 'c', 'd']);

  const action = drag(scene, 'a', 400, 200);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a', 'b', 'c', 'd']);
});

test('dragging the only window changes nothing', () => {
  const scene = buildScene(['a']);

  const action = drag(scene, 'a', 400, 200);

  assert.equal(action.result.isArrangeNeeded, false);
  assert.deepEqual(scene.order, ['a']);
});
