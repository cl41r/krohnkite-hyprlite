/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/* binaryTreeMoveSwaps: moves that trade places, on one screen (the Binary
 * Tree layout) and across screens (ScreenSwap), with the fit guard on. The
 * layouts and the guard are real; screens, windows and the engine are
 * stand-ins for a 2048px and a 1920px monitor side by side. */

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
  'src/engine/screenswap.ts',
];

const ACTIONS = ['MoveLeft', 'MoveRight', 'MoveUp', 'MoveDown'];
const GAP = 10;

function buildScene(config = {}) {
  const context = vm.createContext({ print: () => {} });
  vm.runInContext(
    `
    var WindowState = { Tiled: 'Tiled', Floating: 'Floating' };
    var KrohnkiteAction = {
      ${ACTIONS.map((action) => `${action}: '${action}'`).join(',\n      ')}
    };
    var CONFIG = {
      newWindowPosition: 'last',
      binaryTreeMoveSwaps: true,
      fitGuardEnabled: true,
      fitGuardMinWidth: 400,
      fitGuardMinHeight: 300,
      soleWindowOutputOverride: {},
      soleWindowDefaultProps: { noBorders: false },
    };
    class EngineContext {
      constructor(drvctx, engine) { this.drvctx = drvctx; this.engine = engine; }
      get currentWindow() { return this.drvctx.currentWindow; }
      getWindowById(id) { return this.engine.windows.getWindowById(id); }
      showNotification(text) { this.drvctx.showNotification(text); }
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
    `this.__api = { BinaryTreeLayout, FitGuard, ScreenSwap, Rect, CONFIG,
      KrohnkiteAction, moveActionDirection, EngineContext };`,
    context,
  );
  const api = context.__api;
  Object.assign(api.CONFIG, config);

  const windows = [];
  const screen = (name, x, width) => ({
    id: name,
    output: { name },
    isOvercapacityCandidate: true,
    workingArea: new api.Rect(x, 0, width, 1120),
    layout: new api.BinaryTreeLayout(null),
  });
  const dp1 = screen('DP-1', 0, 2048);
  const dp2 = screen('DP-2', 2048, 1920);
  const screens = [dp1, dp2];

  const toOutputs = new Map();
  const relocationWindows = {
    isSending: false,
    activeWindow: null,
    toOutputs: {
      add: (output) => {
        if (!toOutputs.has(output)) toOutputs.set(output, []);
        return toOutputs.get(output);
      },
    },
    clear: () => toOutputs.clear(),
  };
  const engine = {
    getGaps: () => ({ left: GAP, right: GAP, top: GAP, bottom: GAP, between: GAP }),
    tilingArea: (srf, workingArea) => workingArea.gap(GAP, GAP, GAP, GAP),
    limitTileWidth: () => {},
    layouts: { getCurrentLayout: (srf) => srf.layout },
    windows: {
      getVisibleTileables: (srf) =>
        windows.filter((w) => w.surface === srf && w.isTiled),
      getWindowById: (id) => windows.find((w) => w.id === id) ?? null,
    },
    relocationWindows,
    _isCheckCapacity: () => true,
  };
  engine.fitGuard = new api.FitGuard(engine);
  const swap = new api.ScreenSwap(engine);

  const notes = [];
  const committed = [];
  const ctx = {
    currentWindow: null,
    showNotification: (text) => notes.push(text),
    getNeighborOutput: (dir, output) =>
      output === dp1.output && dir === 'right'
        ? dp2.output
        : output === dp2.output && dir === 'left'
          ? dp1.output
          : null,
    getSurface: (output) => screens.find((s) => s.output === output) ?? null,
    /* What the driver does: move each window, then arrange. */
    relocateWindows: () => {
      for (const [output, list] of toOutputs)
        for (const w of list) {
          w.surface = screens.find((s) => s.output === output);
          if (w.relocationTargetGeometry) w.shown = w.relocationTargetGeometry;
        }
      return true;
    },
  };

  let clock = 0;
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
      relocationTargetGeometry: null,
      get actualGeometry() {
        return this.shown;
      },
      commit() {
        committed.push(this.id);
        this.shown = this.geometry;
      },
    };
    windows.push(w);
    return w;
  }

  function arrange(srf) {
    const tiles = engine.windows.getVisibleTileables(srf);
    srf.layout.apply(
      new api.EngineContext(ctx, engine),
      tiles,
      srf.workingArea.gap(GAP, GAP, GAP, GAP),
      GAP,
    );
    tiles.forEach((t) => (t.shown = t.geometry));
    engine.fitGuard.remember({ srf, tileables: tiles });
  }

  /* A layout shortcut, like the engine runs it (guard included). */
  function layoutMove(window, action) {
    const srf = window.surface;
    ctx.currentWindow = window;
    const snapshot = engine.fitGuard.snapshot(srf.layout);
    const handled = srf.layout.handleShortcut(
      new api.EngineContext(ctx, engine),
      action,
    );
    if (
      handled &&
      snapshot !== null &&
      !engine.fitGuard.surfaceFits(ctx, srf, srf.layout)
    ) {
      engine.fitGuard.restore(srf.layout, snapshot);
      return 'refused';
    }
    if (handled) arrange(srf);
    return handled;
  }

  return {
    api, ctx, engine, swap, dp1, dp2, open, arrange, layoutMove, notes,
    committed, toOutputs,
  };
}

const rect = (w) => {
  const g = w.geometry;
  return [g.x, g.y, g.width, g.height];
};

/* browser | (top / bottom) on DP-1. */
function browserAndTwoTerminals(s) {
  const browser = s.open('browser', s.dp1);
  s.arrange(s.dp1);
  const top = s.open('top', s.dp1);
  s.arrange(s.dp1);
  const bottom = s.open('bottom', s.dp1);
  s.arrange(s.dp1);
  return { browser, top, bottom };
}

test('moving a window swaps it with the window in that direction', () => {
  const s = buildScene();
  const { browser, top, bottom } = browserAndTwoTerminals(s);
  const [browserRect, topRect, bottomRect] = [browser, top, bottom].map(rect);
  assert.equal(browserRect[3], 1100, 'the browser is the full-height column');

  assert.equal(s.layoutMove(top, 'MoveLeft'), true);

  assert.deepEqual(rect(top), browserRect);
  assert.deepEqual(rect(browser), topRect);
  assert.deepEqual(rect(bottom), bottomRect);
});

test('without binaryTreeMoveSwaps the neighbor tile is split as before', () => {
  const s = buildScene({ binaryTreeMoveSwaps: false });
  const { browser, top, bottom } = browserAndTwoTerminals(s);

  assert.equal(s.layoutMove(top, 'MoveLeft'), true);

  assert.equal(bottom.geometry.height, 1100, 'bottom takes the right column');
  assert.ok(browser.geometry.height < 1100, 'the browser is split');
  assert.equal(top.geometry.x, browser.geometry.x);
});

test('a swap that would squish a window is refused', () => {
  const s = buildScene();
  /* browser | (steam / (term1 | term2)) */
  const browser = s.open('browser', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1, 1010, 600);
  s.arrange(s.dp1);
  const term1 = s.open('term1', s.dp1);
  s.arrange(s.dp1);
  const term2 = s.open('term2', s.dp1);
  s.arrange(s.dp1);
  assert.ok(term2.geometry.y > steam.geometry.y, 'term2 is below Steam');
  const before = [browser, steam, term1, term2].map(rect);

  /* Steam would take term2's ~500px slot and crush term1. */
  assert.equal(s.layoutMove(term2, 'MoveUp'), 'refused');
  s.arrange(s.dp1);
  assert.deepEqual([browser, steam, term1, term2].map(rect), before);
});

test('an outermost window with a stray slot beside it falls through to the next screen', () => {
  const s = buildScene();
  const gone = s.open('gone', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp1);
  s.arrange(s.dp1);
  const term = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  /* "gone" left for the other screen; its slot stays in DP-1's tree. */
  gone.surface = s.dp2;
  s.arrange(s.dp1);
  s.arrange(s.dp2);
  const before = [steam, term].map(rect);
  assert.equal(steam.geometry.x, 10, 'Steam is outermost on screen');

  assert.equal(s.layoutMove(steam, 'MoveLeft'), false);
  s.arrange(s.dp1);
  assert.deepEqual([steam, term].map(rect), before);
});

/* DP-1: terminal | zen, DP-2: terminal2 | steam. */
function twoScreens(s) {
  const t1 = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const zen = s.open('zen', s.dp1);
  s.arrange(s.dp1);
  const t2 = s.open('terminal2', s.dp2);
  s.arrange(s.dp2);
  const steam = s.open('steam', s.dp2, 1010, 600);
  s.arrange(s.dp2);
  return { t1, zen, t2, steam };
}

test('moving past the screen edge swaps with the facing window there', () => {
  const s = buildScene();
  const { t1, zen, t2, steam } = twoScreens(s);
  const zenRect = rect(zen);
  const t2Rect = rect(t2);

  assert.equal(s.swap.tryMove(s.ctx, zen, 'right'), true);

  assert.equal(zen.surface, s.dp2);
  assert.equal(t2.surface, s.dp1);
  /* Both went straight to their final tiles, in one step. */
  assert.deepEqual(zen.relocationTargetGeometry && rect({ geometry: zen.relocationTargetGeometry }), t2Rect);
  assert.deepEqual(t2.relocationTargetGeometry && rect({ geometry: t2.relocationTargetGeometry }), zenRect);
  s.arrange(s.dp1);
  s.arrange(s.dp2);
  assert.deepEqual(rect(zen), t2Rect);
  assert.deepEqual(rect(t2), zenRect);
  assert.equal(t1.surface, s.dp1);
  assert.equal(steam.surface, s.dp2);
  assert.deepEqual(s.notes, []);
});

test('a lone window on the other screen is joined instead', () => {
  const s = buildScene();
  const t1 = s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const zen = s.open('zen', s.dp1);
  s.arrange(s.dp1);
  const steam = s.open('steam', s.dp2, 1010, 600);
  s.arrange(s.dp2);

  assert.equal(s.swap.tryMove(s.ctx, zen, 'right'), true);
  assert.equal(zen.surface, s.dp2);
  assert.deepEqual([...s.toOutputs.keys()].map((o) => o.name), ['DP-2']);
  assert.ok(s.committed.includes(steam.id), 'Steam shrinks right away');
  assert.ok(s.committed.includes(t1.id), 'the terminal left behind widens right away');

  s.arrange(s.dp1);
  s.arrange(s.dp2);
  /* Zen comes in from the left, so it takes the left half. */
  assert.ok(zen.geometry.x < steam.geometry.x);
  assert.ok(steam.geometry.width >= 1010);
  assert.equal(rect(t1)[2], 2028);
});

test('a move across screens where nothing fits is refused', () => {
  const s = buildScene();
  s.open('terminal', s.dp1);
  s.arrange(s.dp1);
  const zen = s.open('zen', s.dp1);
  s.arrange(s.dp1);
  /* A window that fills DP-2: nothing fits beside it, and it can't take
   * Zen's half of DP-1 either. */
  const big = s.open('big', s.dp2, 1890, 1000);
  s.arrange(s.dp2);
  const before = [zen, big].map(rect);

  assert.equal(s.swap.tryMove(s.ctx, zen, 'right'), true);
  assert.deepEqual(s.notes, ['Not enough room there']);
  assert.equal(zen.surface, s.dp1);
  assert.equal(s.toOutputs.size, 0);
  s.arrange(s.dp1);
  s.arrange(s.dp2);
  assert.deepEqual([zen, big].map(rect), before);
  assert.equal(s.dp2.layout.hasWindow(zen.id), false);
});

test('the normal move runs when the option is off or the other screen is empty', () => {
  const off = buildScene({ binaryTreeMoveSwaps: false });
  const a = twoScreens(off);
  assert.equal(off.swap.tryMove(off.ctx, a.zen, 'right'), false);

  const empty = buildScene();
  const zen = empty.open('zen', empty.dp1);
  empty.arrange(empty.dp1);
  assert.equal(empty.swap.tryMove(empty.ctx, zen, 'right'), false);
});

test('move actions map to directions', () => {
  const s = buildScene();
  assert.equal(s.api.moveActionDirection('MoveLeft'), 'left');
  assert.equal(s.api.moveActionDirection('MoveDown'), 'down');
  assert.equal(s.api.moveActionDirection('SetMaster'), null);
});
