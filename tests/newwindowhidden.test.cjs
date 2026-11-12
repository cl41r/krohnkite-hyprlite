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

function transpile(...relativePaths) {
  return relativePaths
    .map((relativePath) =>
      ts.transpileModule(
        fs.readFileSync(path.join(ROOT, relativePath), 'utf8'),
        { compilerOptions: { target: ts.ScriptTarget.ES2015 } },
      ).outputText,
    )
    .join('\n');
}

/* Only the opacity bookkeeping is exercised here: the rest of DriverWindow
 * needs a live KWin session. The helpers are declared after the transpiled
 * code and are reached through the global scope only when a method runs. */
function loadDriverWindow() {
  const context = vm.createContext({
    CONFIG: {
      floatConfig: { config: [], sizeStepWidth: 20, sizeStepHeight: 20 },
      floatAsDefault: false,
      floatSkipPager: false,
    },
    KWINCONFIG: {
      ignoreClass: [],
      hardcodedIgnoreClass: [],
      matchResourceName: false,
      ignoreTitle: [],
      ignoreRole: [],
      tileNothing: false,
      floatUtility: false,
    },
    LOG: undefined,
    LogModules: { window: "window" },
  });
  return vm.runInContext(
    `${transpile('src/util/rect.ts', 'src/driver/kwinwindow.ts')}
    function toRect(r) {
      return new Rect(r.x, r.y, r.width, r.height);
    }
    function clip(value, min, max) {
      return Math.min(Math.max(value, min), max);
    }
    function getRandomInt() {
      return 0;
    }
    function matchWords() {
      return -1;
    }
    function resolveWindowOutput() {
      return { geometry: new Rect(0, 0, 1920, 1080) };
    }
    ({ DriverWindow, Rect });`,
    context,
  );
}

function kwinWindow(overrides = {}) {
  return {
    internalId: { toString: () => 'w1' },
    frameGeometry: { x: 100, y: 100, width: 800, height: 600 },
    opacity: 1,
    deleted: false,
    minimized: false,
    noBorder: false,
    keepAbove: false,
    keepBelow: false,
    caption: '',
    resourceClass: 'kitty',
    resourceName: 'kitty',
    windowRole: '',
    ...overrides,
  };
}

function newWindow(client = kwinWindow()) {
  const { DriverWindow } = loadDriverWindow();
  return new DriverWindow(client, {}, {});
}

function loadKWinDriver() {
  const context = vm.createContext({
    CONFIG: {},
    DBUS: {},
    LOG: undefined,
    getTime: () => 0,
  });
  return vm.runInContext(
    `${transpile('src/driver/kwindriver.ts')}\nKWinDriver`,
    context,
  );
}

test('a hidden window gets its previous opacity back on reveal', () => {
  const window = newWindow(kwinWindow({ opacity: 0.9 }));

  window.hideUntilGeometryApplied();
  assert.equal(window.isRevealPending, true);
  assert.equal(window.window.opacity, 0);

  window.reveal();
  assert.equal(window.isRevealPending, false);
  assert.equal(window.window.opacity, 0.9);
});

test('revealing twice keeps the captured opacity', () => {
  const window = newWindow(kwinWindow({ opacity: 0.75 }));

  window.hideUntilGeometryApplied();
  window.reveal();
  /* A second call must not write the value again: the user may have changed
   * the opacity in between. */
  window.window.opacity = 0.5;
  window.reveal();

  assert.equal(window.window.opacity, 0.5);
});

test('a deleted window is not hidden', () => {
  const client = kwinWindow({ deleted: true });
  const window = newWindow(client);

  window.hideUntilGeometryApplied();

  assert.equal(window.isRevealPending, false);
  assert.equal(client.opacity, 1);
});

test('dispose restores the opacity of a window that is still hidden', () => {
  const client = kwinWindow({ opacity: 0.8 });
  const window = newWindow(client);

  window.hideUntilGeometryApplied();
  window.dispose();

  assert.equal(client.opacity, 0.8);
});

test('an applied position counts as applied while the size may differ', () => {
  const { Rect } = loadDriverWindow();
  const window = newWindow();

  window.lastRequestedGeometry = null;
  assert.equal(window.isGeometryApplied(), true);

  /* Native maximized/fullscreen commits record an empty request. */
  window.lastRequestedGeometry = new Rect(0, 0, 0, 0);
  assert.equal(window.isGeometryApplied(), true);

  window.lastRequestedGeometry = new Rect(50, 60, 1000, 900);
  assert.equal(window.isGeometryApplied(), false);

  /* The client may snap the size, but the position must match. */
  window.window.frameGeometry = { x: 50, y: 60, width: 998, height: 896 };
  assert.equal(window.isGeometryApplied(), true);

  window.window.frameGeometry = { x: 60, y: 60, width: 1000, height: 900 };
  assert.equal(window.isGeometryApplied(), false);
});

test('a window whose geometry is already applied is revealed at once', () => {
  const KWinDriver = loadKWinDriver();
  const driver = Object.create(KWinDriver.prototype);
  const timers = [];
  driver.setTimeout = (func) => timers.push(func);
  let revealed = 0;
  const window = {
    window: {
      isRevealPending: true,
      isGeometryApplied: () => true,
      reveal: () => revealed++,
    },
  };

  driver._revealIfGeometryApplied(window);

  assert.equal(revealed, 1);
  assert.equal(timers.length, 0);
});

test('a pending client commit is covered by a reveal timeout', () => {
  const KWinDriver = loadKWinDriver();
  const driver = Object.create(KWinDriver.prototype);
  const timers = [];
  driver.setTimeout = (func, timeout) => timers.push({ func, timeout });
  let revealed = 0;
  const window = {
    window: {
      isRevealPending: true,
      isGeometryApplied: () => false,
      reveal: () => revealed++,
    },
  };

  driver._revealIfGeometryApplied(window);

  assert.equal(revealed, 0);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].timeout, 500);

  timers[0].func();
  assert.equal(revealed, 1);
});

test('a window that is not hidden is left alone', () => {
  const KWinDriver = loadKWinDriver();
  const driver = Object.create(KWinDriver.prototype);
  const timers = [];
  driver.setTimeout = (func) => timers.push(func);
  let revealed = 0;
  const window = {
    window: {
      isRevealPending: false,
      isGeometryApplied: () => false,
      reveal: () => revealed++,
    },
  };

  driver._revealIfGeometryApplied(window);

  assert.equal(revealed, 0);
  assert.equal(timers.length, 0);
});
