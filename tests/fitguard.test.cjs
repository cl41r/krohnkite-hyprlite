/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/* The fit guard with the real Binary Tree layout. Screens, windows and the
 * engine are stand-ins: two screens side by side, like a 2048px (125%) and a
 * 1920px monitor, 10px gaps everywhere. */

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
  'src/layouts/dwindletree.ts',
  'src/layouts/btreelayout.ts',
  'src/engine/fitguard.ts',
];

const GAP = 10;

function buildScene(config = {}) {
  const logs = [];
  const context = vm.createContext({ print: (s) => logs.push(s) });
  vm.runInContext(
    `
    var WindowState = { Tiled: 'Tiled', Floating: 'Floating' };
    var KrohnkiteAction = {};
    var CONFIG = {
      newWindowPosition: 'last',
      fitGuardEnabled: true,
      fitGuardMinWidth: 400,
      fitGuardMinHeight: 300,
      srfExceededToScreen: true,
      srfToScreenOrder: ['left', 'up', 'right', 'down'],
    };
    class EngineContext {
      constructor(drvctx, engine) { this.engine = engine; }
      getWindowById(id) { return this.engine.windows.getWindowById(id); }
    }
    `,
    context,
  );
  const source = SOURCES.map((file) =>
    fs.readFileSync(path.join(ROOT, file), 'utf8'),
  ).join('\n');
  vm.runInContext(
    ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2015 },
    }).outputText,
    context,
  );
  vm.runInContext(
    `this.__api = { BinaryTreeLayout, FitGuard, Rect, RectDelta, CONFIG, WindowState };`,
    context,
  );
  const api = context.__api;
  Object.assign(api.CONFIG, config);

  const windows = [];
  const screen = (name, x, width, height) => ({
    id: name,
    output: { name },
    isOvercapacityCandidate: true,
    workingArea: new api.Rect(x, 0, width, height),
    layout: new api.BinaryTreeLayout(null),
  });
  const dp1 = screen('DP-1', 0, 2048, 1120);
  const dp2 = screen('DP-2', 2048, 1920, 1080);
  const screens = [dp1, dp2];

  const engine = {
    getGaps: () => ({ left: GAP, right: GAP, top: GAP, bottom: GAP, between: GAP }),
    tilingArea: (srf, workingArea) => workingArea.gap(GAP, GAP, GAP, GAP),
    layouts: { getCurrentLayout: (srf) => srf.layout },
    windows: {
      getVisibleTileables: (srf) =>
        windows.filter((w) => w.surface === srf && w.isTiled),
      getWindowById: (id) => windows.find((w) => w.id === id) ?? null,
    },
    _isCheckCapacity: () => true,
  };
  const guard = new api.FitGuard(engine);
  const notes = [];
  const ctx = {
    showNotification: (text) => notes.push(text),
    getNeighborOutput: (dir, output) =>
      output === dp1.output && dir === 'right'
        ? dp2.output
        : output === dp2.output && dir === 'left'
          ? dp1.output
          : null,
    getSurface: (output) => screens.find((s) => s.output === output) ?? null,
  };

  let clock = 0;
  /* A window opening on (or being tiled onto) a screen. It takes focus, like
   * a new window does. */
  function open(name, srf, minWidth = 20, minHeight = 20) {
    clock += 1;
    const w = {
      id: `${name}#${clock}`,
      name,
      surface: srf,
      state: 'Tiled',
      get isTiled() {
        return this.state === 'Tiled';
      },
      isDragging: false,
      focusTime: clock,
      minSize: { width: minWidth, height: minHeight },
      maxSize: { width: 0, height: 0 },
      window: { srfTime: clock, windowClassName: name },
      geometry: new api.Rect(0, 0, 640, 400),
      shown: new api.Rect(0, 0, 640, 400),
      get actualGeometry() {
        return this.shown;
      },
      floatInPlace() {
        this.state = 'Floating';
      },
    };
    windows.push(w);
    return w;
  }

  /* One arrangement of a screen, like the engine does it: guard, then (for
   * windows the guard sends away) the move and the other screen's pass. */
  function arrange(srf, { reason = 'windowAdded', userResize = false } = {}) {
    const sd = {
      srf,
      layout: srf.layout,
      tileables: engine.windows.getVisibleTileables(srf),
      workingArea: srf.workingArea,
      overCapacity: [],
    };
    const check = () => guard.check(ctx, sd, reason);
    if (userResize) guard.duringUserResize(check);
    else check();
    sd.overCapacity.forEach((w) => {
      w.surface = screens.find((s) => s !== srf);
    });
    layoutPass(sd);
    sd.overCapacity.forEach((w) => arrange(w.surface, { reason }));
    return sd;
  }

  function layoutPass(sd) {
    const area = sd.workingArea.gap(GAP, GAP, GAP, GAP);
    sd.layout.apply(
      { getWindowById: engine.windows.getWindowById },
      sd.tileables,
      area,
      GAP,
    );
    sd.tileables.forEach((t) => (t.shown = t.geometry));
    guard.remember(sd);
  }

  return { api, guard, engine, ctx, dp1, dp2, open, arrange, notes, logs };
}

const size = (w) => [w.geometry.width, w.geometry.height];

test('a window that would squish its neighbor goes to the next screen', () => {
  const s = buildScene();
  const term = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1700, 900);
  s.arrange(s.dp1);

  assert.equal(steam.surface, s.dp2);
  assert.ok(steam.isTiled);
  assert.deepEqual(size(term), [2028, 1100]);
  assert.deepEqual(s.notes, ['Not enough room: moved to DP-2']);
});

test('it floats when the next screen has no room either', () => {
  const s = buildScene();
  s.open('terminal-dp2', s.dp2);
  s.arrange(s.dp2);
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1700, 900);
  s.arrange(s.dp1);

  assert.equal(steam.surface, s.dp1);
  assert.equal(steam.state, 'Floating');
  assert.deepEqual(s.notes, ['Not enough room: floating']);
});

test('windows that fit are tiled as usual', () => {
  const s = buildScene();
  const a = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const b = s.open('terminal-2', s.dp1);
  s.arrange(s.dp1);

  assert.deepEqual(size(a), [1009, 1100]);
  assert.deepEqual(size(b), [1009, 1100]);
  assert.deepEqual(s.notes, []);
});

test('fractional minimum sizes get 1px leeway', () => {
  const s = buildScene();
  const steam = s.open('steam', s.dp1, 1010.4, 600);
  s.arrange(s.dp1);
  const term = s.open('terminal', s.dp1);
  s.arrange(s.dp1);

  assert.ok(term.isTiled);
  assert.equal(term.surface, s.dp1);
  assert.equal(steam.geometry.width + term.geometry.width + GAP, 2028);
});

test('another spot in the tree is used when the focused one does not fit', () => {
  const s = buildScene();
  const steam = s.open('steam', s.dp1, 1010, 600);
  s.arrange(s.dp1);
  const term = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  steam.focusTime = 100; /* Steam was focused last: the new window splits it */
  const settings = s.open('systemsettings', s.dp1, 930, 650);
  settings.focusTime = 50;
  s.arrange(s.dp1);

  assert.equal(settings.surface, s.dp1);
  assert.ok(settings.isTiled);
  /* Stacked with the terminal, in the terminal's column. */
  assert.equal(settings.geometry.x, term.geometry.x);
  assert.ok(settings.geometry.height >= 650);
  assert.ok(term.geometry.height >= 300);
  assert.deepEqual(s.notes, []);
});

test('a window whose minimum grows after tiling is moved on the next pass', () => {
  const s = buildScene();
  const term = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1);
  s.arrange(s.dp1);
  assert.equal(steam.surface, s.dp1);

  steam.minSize = { width: 1900, height: 900 };
  assert.equal(s.guard.minSizeGrew(steam), true);
  assert.equal(s.guard.minSizeGrew(steam), false, 'only once per minimum');
  s.arrange(s.dp1, { reason: 'fitGuardMinSizeGrew' });

  assert.equal(steam.surface, s.dp2);
  assert.deepEqual(size(term), [2028, 1100]);
});

test('arrangements from resizing by hand are left alone', () => {
  const s = buildScene();
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1);
  s.arrange(s.dp1);
  steam.minSize = { width: 1900, height: 600 };
  s.arrange(s.dp1, { userResize: true });

  assert.equal(steam.surface, s.dp1);
  assert.ok(steam.isTiled);
  assert.deepEqual(s.notes, []);
});

test('a tile narrowed by hand may stay narrow but not get narrower', () => {
  const s = buildScene();
  const a = s.open('code', s.dp1);
  s.arrange(s.dp1);
  const kate = s.open('kate', s.dp1, 300, 20);
  s.arrange(s.dp1);
  /* Kate was narrowed to its 300px minimum while the guard was off (with it
   * on, resizing by hand stops at 400px). */
  s.api.CONFIG.fitGuardEnabled = false;
  s.dp1.layout.adjust(
    s.dp1.workingArea.gap(GAP, GAP, GAP, GAP),
    [a, kate],
    kate,
    new s.api.RectDelta(0, -709, 0, 0),
    GAP,
  );
  s.arrange(s.dp1, { userResize: true });
  s.api.CONFIG.fitGuardEnabled = true;
  assert.ok(kate.geometry.width < 400, `kate is ${kate.geometry.width}px`);
  const kateWidth = kate.geometry.width;

  /* Splitting the 1700px code window keeps Kate as it is. */
  a.focusTime = 100;
  const term = s.open('terminal', s.dp1);
  term.focusTime = 50;
  s.arrange(s.dp1);
  assert.ok(term.isTiled);
  assert.equal(kate.geometry.width, kateWidth);
  assert.deepEqual(s.notes, []);
});

test('a dragged window is only checked once it is dropped', () => {
  const s = buildScene();
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1700, 900);
  steam.isDragging = true;
  s.arrange(s.dp1);
  assert.equal(steam.surface, s.dp1);
  assert.ok(steam.isTiled);

  steam.isDragging = false;
  s.arrange(s.dp1);
  assert.equal(steam.surface, s.dp2);
});

test('nothing is checked when the guard is off', () => {
  const s = buildScene({ fitGuardEnabled: false });
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1700, 900);
  s.arrange(s.dp1);

  assert.equal(steam.surface, s.dp1);
  assert.ok(steam.isTiled);
  assert.equal(s.guard.snapshot(s.dp1.layout), null);
});

test('a refused check of another screen leaves no stray slot there', () => {
  const s = buildScene();
  s.open('terminal-dp2', s.dp2);
  s.arrange(s.dp2);
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1700, 900);
  s.arrange(s.dp1);

  assert.equal(steam.state, 'Floating');
  assert.equal(s.dp2.layout.hasWindow(steam.id), false);
});

test('a move that would squish a window is detected and can be undone', () => {
  const s = buildScene();
  const left = s.open('browser', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1010, 600);
  s.arrange(s.dp1);
  steam.focusTime = 100;
  const term = s.open('terminal', s.dp1);
  term.focusTime = 50;
  s.arrange(s.dp1);
  const layout = s.dp1.layout;
  const before = [left, steam, term].map((w) => w.geometry.toString());

  const snapshot = s.guard.snapshot(layout);
  /* The terminal next to Steam, side by side: 20px wide. */
  layout.placeNextTo(term.id, steam.id, false, 'h');
  assert.equal(s.guard.surfaceFits(s.ctx, s.dp1, layout), false);
  s.guard.restore(layout, snapshot);
  assert.equal(s.guard.surfaceFits(s.ctx, s.dp1, layout), true);
  s.arrange(s.dp1, { reason: 'shortcutCB' });
  assert.deepEqual(
    [left, steam, term].map((w) => w.geometry.toString()),
    before,
  );
});

test('resizing by hand stops at the smallest tile size', () => {
  const s = buildScene();
  const a = s.open('code', s.dp1);
  s.arrange(s.dp1);
  const b = s.open('terminal', s.dp1);
  s.arrange(s.dp1);

  s.dp1.layout.adjust(
    s.dp1.workingArea.gap(GAP, GAP, GAP, GAP),
    [a, b],
    b,
    new s.api.RectDelta(0, -900, 0, 0),
    GAP,
  );
  s.arrange(s.dp1, { userResize: true });
  assert.equal(b.geometry.width, 400);

  s.dp1.layout.adjust(
    s.dp1.workingArea.gap(GAP, GAP, GAP, GAP),
    [a, b],
    b,
    new s.api.RectDelta(0, 1600, 0, 0),
    GAP,
  );
  s.arrange(s.dp1, { userResize: true });
  assert.equal(a.geometry.width, 400);
});
