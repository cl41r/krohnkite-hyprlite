/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/* The settings of the fit guard, swap moves and monocle focus, and the
 * controller hooks that use them. */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

function transpile(relativePath) {
  return ts.transpileModule(read(relativePath), {
    compilerOptions: { target: ts.ScriptTarget.ES2015 },
  }).outputText;
}

const OPTIONS = [
  { key: 'fitGuardEnabled', type: 'Bool', def: 'true', widget: 'QCheckBox', ts: 'boolean' },
  { key: 'fitGuardMinWidth', type: 'Int', def: '400', widget: 'QSpinBox', ts: 'number' },
  { key: 'fitGuardMinHeight', type: 'Int', def: '300', widget: 'QSpinBox', ts: 'number' },
  { key: 'binaryTreeMoveSwaps', type: 'Bool', def: 'true', widget: 'QCheckBox', ts: 'boolean' },
  { key: 'monocleRaiseFocused', type: 'Bool', def: 'true', widget: 'QCheckBox', ts: 'boolean' },
];

for (const { key, type, def, widget, ts: tsType } of OPTIONS) {
  test(`${key} is wired through xml, ui, ConfigVariables and kwinconfig`, () => {
    const xml = read('res/config.xml');
    const ui = read('res/config.ui');

    assert.match(
      xml,
      new RegExp(
        `<entry name="${key}" type="${type}">\\s*` +
          `<label>[^<]+</label>\\s*<default>${def}</default>\\s*</entry>`,
      ),
    );
    const block = ui.match(
      new RegExp(`<widget class="${widget}" name="kcfg_${key}">[\\s\\S]*?</widget>`),
    );
    assert.ok(block, `kcfg_${key} ${widget} missing`);
    if (widget === 'QCheckBox')
      assert.match(block[0], new RegExp(`<bool>${def}</bool>`), 'ui default');
    else assert.match(block[0], new RegExp(`<number>${def}</number>`), 'ui default');

    assert.match(read('src/_types.ts'), new RegExp(`\\b${key}: "${key}"`));
    assert.match(read('src/common.ts'), new RegExp(`\\b${key}: ${tsType};`));
    assert.match(
      read('src/driver/kwinconfig.ts'),
      new RegExp(`readConfig\\(\\s*"${key}",\\s*${def},?\\s*\\)`),
      'read with the same default as config.xml',
    );
  });
}

test('the smallest tile size follows the fit guard checkbox', () => {
  const ui = read('res/config.ui');
  for (const key of ['fitGuardMinWidth', 'fitGuardMinHeight'])
    assert.match(
      ui,
      new RegExp(
        `<connection>\\s*<sender>kcfg_fitGuardEnabled</sender>\\s*` +
          `<signal>toggled\\(bool\\)</signal>\\s*` +
          `<receiver>kcfg_${key}</receiver>\\s*` +
          `<slot>setEnabled\\(bool\\)</slot>\\s*</connection>`,
      ),
    );
});

function buildController(config) {
  const context = vm.createContext({
    CONFIG: { movePointerOnFocus: false, ...config },
    KrohnkiteAction: new Proxy({}, { get: (_target, action) => String(action) }),
    getMethodName: () => 'test',
    LOG: undefined,
    LogModules: {},
  });
  vm.runInContext(
    `${transpile('src/layouts/monoclelayout.ts')}
     ${transpile('src/engine/engine.ts')}
     ${transpile('src/engine/control.ts')}
     this.__api = { TilingEngine, TilingController, MonocleLayout };`,
    context,
  );
  return context.__api;
}

function monocleScene(config) {
  const api = buildController(config);
  const calls = [];
  const timers = [];
  let layout = { classID: 'BinaryTreeLayout' };
  const engine = Object.create(api.TilingEngine.prototype);
  engine.handleDockWinShortcut = () => false;
  engine.handleFloatWinShortcut = () => false;
  engine.handleLayoutShortcut = () => false;
  engine.handleTiledWinShortcut = () => false;
  engine.layouts = { getCurrentLayout: () => layout };
  engine.cycleLayout = () => {
    layout = Object.create(api.MonocleLayout.prototype);
  };
  engine.arrange = () => calls.push('arrange');
  const controller = Object.create(api.TilingController.prototype);
  controller.engine = engine;
  const window = { id: 'kitty', isTiled: true, isAlive: () => true };
  const ctx = {
    currentSurface: {},
    handleLayoutChooserShortcut: () => false,
    setTimeout: (fn) => timers.push(fn),
    raiseWindow: (w) => calls.push(`raise ${w.id}`),
    set currentWindow(w) {
      calls.push(`focus ${w.id}`);
    },
    get currentWindow() {
      return window;
    },
  };
  return { controller, ctx, calls, timers };
}

test('switching to monocle brings the focused window to the front, twice', () => {
  const { controller, ctx, calls, timers } = monocleScene({
    monocleRaiseFocused: true,
  });
  controller.onShortcut(ctx, 'NextLayout', 'shortcutCB');

  assert.deepEqual(calls, ['arrange', 'focus kitty', 'raise kitty']);
  assert.equal(timers.length, 1);
  timers[0]();
  assert.deepEqual(calls.slice(3), ['focus kitty', 'raise kitty']);
});

test('monocle focus can be turned off', () => {
  const { controller, ctx, calls, timers } = monocleScene({
    monocleRaiseFocused: false,
  });
  controller.onShortcut(ctx, 'NextLayout', 'shortcutCB');

  assert.deepEqual(calls, ['arrange']);
  assert.equal(timers.length, 0);
});

function geometryScene() {
  const api = buildController({ fitGuardEnabled: true });
  const calls = [];
  const engine = Object.create(api.TilingEngine.prototype);
  engine.fitGuard = { minSizeGrew: (w) => w.grew };
  engine.arrange = (_ctx, reason) => calls.push(`arrange ${reason}`);
  engine.enforceSize = () => calls.push('enforceSize');
  const controller = Object.create(api.TilingController.prototype);
  controller.engine = engine;
  const window = { id: 'steam', grew: false, window: { window: {} } };
  return { controller, calls, window };
}

test('a tiled window that raised its minimum is re-arranged, not forced back', () => {
  const { controller, calls, window } = geometryScene();
  controller.onWindowGeometryChanged({}, window);
  window.grew = true;
  controller.onWindowGeometryChanged({}, window);

  assert.deepEqual(calls, ['enforceSize', 'arrange fitGuardMinSizeGrew']);
});

test('arrangements after a resize by hand run with the guard paused', () => {
  const api = buildController({ adjustLayout: true, adjustLayoutLive: true });
  const calls = [];
  const engine = Object.create(api.TilingEngine.prototype);
  let paused = false;
  engine.fitGuard = {
    duringUserResize: (fn) => {
      paused = true;
      fn();
      paused = false;
    },
  };
  engine.adjustLayout = () => {};
  engine.arrange = () => calls.push(paused ? 'arrange (paused)' : 'arrange');
  const controller = Object.create(api.TilingController.prototype);
  controller.engine = engine;
  const window = { state: 'Tiled', isTiled: true };
  controller.onWindowResizeOver({}, window, 'onWindowResizeOver');

  assert.deepEqual(calls, ['arrange (paused)']);
});
