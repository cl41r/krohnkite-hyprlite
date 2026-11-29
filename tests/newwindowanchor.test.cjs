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
  'src/engine/windowstore.ts',
  'src/util/overcapacity.ts',
  'src/engine/engine.ts',
];

/* TilingEngine#getTileables touches only these module globals. */
function buildEngine() {
  const CONFIG = { newWindowPosition: 'last' };
  const context = vm.createContext({
    CONFIG,
    LOG: null,
    WindowState: {
      Tiled: 'Tiled',
      Floating: 'Floating',
      Undecided: 'Undecided',
      Minimized: 'Minimized',
    },
    LogModules: { arrangeScreen: 'arrangeScreen' },
    srfOutputKey: () => 'key',
    console: { log: () => {} },
  });
  const source = SOURCES.map((file) =>
    fs.readFileSync(path.join(ROOT, file), 'utf8'),
  ).join('\n');
  vm.runInContext(
    `${ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2015 },
    }).outputText}\nthis.TilingEngine = TilingEngine; this.WindowStore = WindowStore;`,
    context,
  );

  const surface = {
    id: 'srf-1',
    capacity: null,
    workingArea: { clone: () => ({ x: 0, y: 0, width: 1000, height: 500 }) },
    isFit: () => false,
  };

  let nextId = 0;
  const makeWindow = (committed = true, state = 'Tiled') => {
    const window = {
      id: `w${nextId++}`,
      /* `manage()` leaves a newly registered window Undecided; the first
       * arrange of the surface decides. */
      state: committed ? state : 'Undecided',
      surface: surface,
      focusTime: 0,
      shouldIgnore: false,
      isAlive: () => true,
      visible: () => true,
      isTiled: state === 'Tiled',
      isTileable: state === 'Tiled' || state === 'Floating',
      isFloating: state === 'Floating',
      isDocked: false,
      window: {
        isCommittedEver: committed,
        floatConfig: { auto: false },
        updateSrfTime: () => {},
        srfTime: 0,
      },
    };
    /* `shouldFloat` is a getter on WindowClass; a plain field keeps the
     * Undecided state from flipping the window to Floating. */
    Object.defineProperty(window, 'shouldFloat', { value: false });
    return window;
  };

  const engine = Object.create(context.TilingEngine.prototype);
  engine.windows = new context.WindowStore();
  engine._lastFocused = new Map();
  engine._overCapacityMinimized = [];
  engine.docks = {
    render: (_srf, _visibles, area) => area,
    attachWindow: () => {},
    isNewWindowHaveDocked: () => false,
  };
  engine.layouts = { getCurrentLayout: () => ({ capacity: null }) };
  engine._isMinimizeOvercapacityMode = () => false;

  const order = () =>
    engine
      .getTileables(surface)
      .tileables.map((window) => window.id);

  const openWindow = ({ focused = null, focus = true } = {}) => {
    /* A window opens and takes focus before the arrange that tiles it. The
     * driver also re-records the focus when KWin activates the new client
     * (windowActivated), so the new window is the remembered focus by the
     * time getTileables runs. A null focus means nobody was focused. */
    if (focused !== null) engine.rememberFocused(focused);
    const window = makeWindow(false);
    engine.manage(window);
    if (focus) engine.rememberFocused(window);
    const tiles = order();
    window.window.isCommittedEver = true;
    return { window, tiles };
  };

  return { CONFIG, engine, makeWindow, openWindow, order, surface };
}

test('"after_focus" places the new window right after the focused one', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const telegram = makeWindow();
  const other = makeWindow();
  engine.windows.list = [telegram, other];

  const { window, tiles } = openWindow({ focused: telegram });

  assert.deepEqual(tiles, [telegram.id, window.id, other.id]);
});

test('"before_focus" places the new window right before the focused one', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'before_focus';
  const telegram = makeWindow();
  const other = makeWindow();
  engine.windows.list = [telegram, other];

  const { window, tiles } = openWindow({ focused: other });

  assert.deepEqual(tiles, [telegram.id, window.id, other.id]);
});

test('"after_focus" keeps following the focused window across several opens', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const telegram = makeWindow();
  const other = makeWindow();
  engine.windows.list = [telegram, other];

  /* Every new window is placed next to Telegram, never next to the previous
   * new window, as long as Telegram is the remembered focus. */
  const first = openWindow({ focused: telegram });
  const second = openWindow({ focused: telegram });

  assert.deepEqual(second.tiles, [
    telegram.id,
    second.window.id,
    first.window.id,
    other.id,
  ]);
});

test('"second" still anchors on the first committed window, not the focus', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'second';
  const telegram = makeWindow();
  const other = makeWindow();
  engine.windows.list = [telegram, other];

  const { window, tiles } = openWindow({ focused: other });

  assert.deepEqual(tiles, [telegram.id, window.id, other.id]);
});

test('"after_focus" falls back to the first window without a remembered focus', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const first = makeWindow();
  const other = makeWindow();
  engine.windows.list = [first, other];

  const { window, tiles } = openWindow({ focus: false });

  assert.deepEqual(tiles, [first.id, window.id, other.id]);
});

test('"after_focus" ignores a remembered window that moved to another surface', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const first = makeWindow();
  const other = makeWindow();
  /* The remembered window is no longer on this surface at all: the engine
   * sees only the windows the store returns for it. */
  engine.windows.list = [first, other];
  const moved = makeWindow();
  engine.rememberFocused(moved);

  const { window, tiles } = openWindow({ focus: false });

  assert.deepEqual(tiles, [first.id, window.id, other.id]);
  assert.equal(engine._lastFocused.size, 0);
});

test('"after_focus" ignores a remembered window that started floating', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const first = makeWindow();
  const other = makeWindow();
  engine.windows.list = [first, other];
  engine.rememberFocused(first);
  /* Same window, no longer tiled: it has no slot to anchor on. */
  first.isTiled = false;
  first.state = 'Floating';

  const { window, tiles } = openWindow({ focus: false });

  assert.deepEqual(tiles, [first.id, window.id, other.id]);
  assert.equal(engine._lastFocused.size, 0);
});

test('"after_focus" ignores a remembered window that was closed', () => {
  const { CONFIG, engine, makeWindow, openWindow } = buildEngine();
  CONFIG.newWindowPosition = 'after_focus';
  const first = makeWindow();
  const closing = makeWindow();
  engine.windows.list = [first, closing];
  engine.rememberFocused(closing);
  engine.unmanage(closing);

  const { window, tiles } = openWindow({ focus: false });

  assert.deepEqual(tiles, [first.id, window.id]);
  assert.equal(engine._lastFocused.size, 0);
});

test('rememberFocused only records committed tiled windows', () => {
  const { engine, makeWindow, surface } = buildEngine();
  const fresh = makeWindow(false);
  const floating = makeWindow(true, 'Floating');
  const tiled = makeWindow();

  engine.rememberFocused(fresh);
  engine.rememberFocused(floating);
  assert.equal(engine._lastFocused.size, 0);

  engine.rememberFocused(tiled);
  assert.equal(engine._lastFocused.get(surface.id), tiled);
});
