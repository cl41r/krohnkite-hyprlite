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

function transpile(relativePath) {
  return ts.transpileModule(
    fs.readFileSync(path.join(ROOT, relativePath), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2015 } },
  ).outputText;
}

/* A KWinDriver with only what the pointer path touches. Timers are queued
 * instead of run so a test can flush them explicitly, and no layout pass is
 * active until the test opens one. */
function setup(config = {}) {
  const env = {
    now: 10000,
    toWindow: 0,
    toScreen: 0,
    timers: [],
    overviewActive: false,
  };
  const context = vm.createContext({
    CONFIG: {
      movePointerOnFocus: true,
      movePointerOnFocusShortcutsOnly: false,
      movePointerOnResize: false,
      movePointerOnWindowOpenClose: false,
      ...config,
    },
    DBUS: {
      moveMouseToFocus: () => env.toWindow++,
      moveMouseToCenter: () => env.toScreen++,
    },
    DriverWindow: { generateID: (client) => String(client.internalId) },
    LOG: undefined,
    getTime: () => env.now,
  });
  const driver = vm.runInContext(`${transpile('src/driver/kwindriver.ts')}\n(() => {
    const driver = Object.create(KWinDriver.prototype);
    driver._lastInteractiveMoveResize = 0;
    driver._pointerRequest = null;
    driver._freshWindows = new Map();
    driver._arrangingNewWindow = false;
    driver._pointerCenterPending = false;
    driver._layoutPassActive = false;
    return driver;
  })()`, context);
  driver.workspace = {
    isEffectActive: (effect) => effect === 'overview' && env.overviewActive,
  };
  driver.setTimeout = (func) => env.timers.push(func);
  env.flush = () => {
    for (const func of env.timers.splice(0)) func();
  };
  return { driver, env };
}

/* A window whose tiled geometry may or may not have landed yet. */
function windowClass(applied = () => true) {
  return { window: { isGeometryApplied: applied } };
}

function newWindowRevealTimeout(driver) {
  return driver.constructor.NEW_WINDOW_REVEAL_TIMEOUT_MS;
}

test('a focus change moves the pointer once the layout settles', () => {
  const { driver, env } = setup();
  driver.onLayoutStart();
  driver.requestPointerOnFocus("window");
  assert.equal(env.toWindow, 0);
  driver.onLayoutSettled();
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('a focus change without a layout pass takes effect on its own', () => {
  const { driver, env } = setup();
  assert.equal(driver._layoutPassActive, false);
  driver.requestPointerOnFocus("window");
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('a screen focus request centers on the screen, not the window', () => {
  const { driver, env } = setup();
  driver.onLayoutStart();
  driver.requestPointerOnFocus("screen");
  driver.onLayoutSettled();
  env.flush();
  assert.equal(env.toScreen, 1);
  assert.equal(env.toWindow, 0);
});

test('focus and resize requests from one pass produce one move', () => {
  const resize = setup({ movePointerOnResize: true });
  resize.driver.onLayoutStart();
  resize.driver.onWindowSizeCommitted({
    active: true,
    move: false,
    resize: false,
  });
  resize.driver.requestPointerOnFocus("window");
  resize.driver.onLayoutSettled();
  resize.env.flush();
  assert.equal(resize.env.toWindow, 1);
});

test('a focus request wins over a resize request from the same pass', () => {
  const { driver, env } = setup({ movePointerOnResize: true });
  driver.onLayoutStart();
  driver.requestPointerOnFocus("screen");
  driver.onWindowSizeCommitted({
    active: true,
    move: false,
    resize: false,
  });
  driver.onLayoutSettled();
  env.flush();
  assert.equal(env.toScreen, 1);
  assert.equal(env.toWindow, 0);
});

test('the latest focus request in the pending window wins', () => {
  const { driver, env } = setup();
  driver.requestPointerOnFocus("window"); // settled immediately
  driver.requestPointerOnFocus("screen"); // replaces it while queued
  env.flush();
  assert.equal(env.toScreen, 1);
  assert.equal(env.toWindow, 0);
});

test('a new window moves the pointer to its center', () => {
  const { driver, env } = setup();
  driver.requestPointerOnNewWindow(windowClass());
  env.flush();
  assert.equal(env.toWindow, 1);
  assert.equal(env.toScreen, 0);
});

test('closing a window moves the pointer to the next focus', () => {
  const { driver, env } = setup({
    movePointerOnFocusShortcutsOnly: true,
    movePointerOnWindowOpenClose: true,
  });
  driver.requestPointerOnWindowClosed();
  env.flush();
  assert.equal(env.toWindow, 1);
  assert.equal(env.toScreen, 0);
});

test('closing a window leaves the pointer alone by default', () => {
  const { driver, env } = setup({ movePointerOnFocusShortcutsOnly: true });
  driver.requestPointerOnWindowClosed();
  env.flush();
  assert.equal(env.toWindow + env.toScreen, 0);
});

test('without shortcuts-only a close moves the pointer too', () => {
  const { driver, env } = setup({ movePointerOnFocusShortcutsOnly: false });
  driver.requestPointerOnWindowClosed();
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('shortcuts-only drops the automatic window-list warp', () => {
  const shortcuts = { movePointerOnFocusShortcutsOnly: true };
  const external = setup(shortcuts);
  external.driver.requestPointerOnNewWindow(windowClass());
  external.driver.requestPointerOnWindowClosed();
  external.env.flush();
  assert.equal(external.env.toScreen + external.env.toWindow, 0);

  /* A Krohnkite shortcut still moves the pointer. */
  const shortcut = setup(shortcuts);
  shortcut.driver.requestPointerOnFocus("screen");
  shortcut.env.flush();
  assert.equal(shortcut.env.toScreen, 1);
});

test('the open/close option allows the warp under shortcuts-only', () => {
  const { driver, env } = setup({
    movePointerOnFocusShortcutsOnly: true,
    movePointerOnWindowOpenClose: true,
  });
  driver.requestPointerOnNewWindow(windowClass());
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('a new window waits for the applied geometry', () => {
  let applied = false;
  const { driver, env } = setup();
  driver.requestPointerOnNewWindow(windowClass(() => applied));
  env.flush();
  assert.equal(env.toWindow, 0);
  assert.equal(env.timers.length, 1);

  applied = true;
  env.now += 60;
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('a new window gives up when the geometry never lands', () => {
  let applied = false;
  const { driver, env } = setup();
  driver.requestPointerOnNewWindow(windowClass(() => applied));
  env.flush();
  env.now += newWindowRevealTimeout(driver) + 100;
  env.flush();
  assert.equal(env.toWindow, 0);

  /* The dropped request is not resurrected by a late commit. */
  applied = true;
  env.now += 60;
  env.flush();
  assert.equal(env.toWindow, 0);
});

test('a focus request replaces a pending new-window move', () => {
  const { driver, env } = setup();
  driver.requestPointerOnNewWindow(windowClass(() => false));
  driver.requestPointerOnFocus("screen");
  env.flush();
  assert.equal(env.toScreen, 1);
  assert.equal(env.toWindow, 0);
});

test('Overview suppresses every automatic pointer move', () => {
  const { driver, env } = setup({
    movePointerOnResize: true,
    movePointerOnWindowOpenClose: true,
  });
  env.overviewActive = true;

  driver.requestPointerOnFocus('window');
  env.flush();
  driver.requestPointerOnFocus('screen');
  env.flush();
  driver.requestPointerOnNewWindow(windowClass());
  env.flush();
  driver.requestPointerOnWindowClosed();
  env.flush();
  driver.onWindowSizeCommitted({ active: true, move: false, resize: false });
  env.flush();

  assert.equal(env.toWindow + env.toScreen, 0);

  env.overviewActive = false;
  driver.requestPointerOnFocus('window');
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('a pointer request queued before Overview opens is dropped', () => {
  const { driver, env } = setup();
  driver.requestPointerOnFocus('screen');
  env.overviewActive = true;

  env.flush();

  assert.equal(env.toScreen, 0);
  assert.equal(env.toWindow, 0);
});

test('the pointer stays put when the focus option is off', () => {
  const { driver, env } = setup({ movePointerOnFocus: false });
  driver.requestPointerOnNewWindow(windowClass());
  env.flush();
  assert.equal(env.toWindow + env.toScreen, 0);
});

test('the pointer stays put when movePointerOnFocus is off', () => {
  const { driver, env } = setup({ movePointerOnFocus: false });
  driver.onLayoutStart();
  driver.requestPointerOnFocus("window");
  driver.onLayoutSettled();
  env.flush();
  assert.equal(env.toWindow + env.toScreen, 0);
});

test('a move queued by one pass uses the request of the next', () => {
  const { driver, env } = setup();
  driver.requestPointerOnFocus("window"); // settled immediately
  env.now += 10;
  driver.onLayoutStart();
  driver.requestPointerOnFocus("screen");
  driver.onLayoutSettled();
  env.flush();
  /* The queued move ran once and landed on the newer request. */
  assert.equal(env.toScreen, 1);
  assert.equal(env.toWindow, 0);
});

test('a focus shortcut still moves the pointer right after a mouse resize', () => {
  const { driver, env } = setup();
  driver._lastInteractiveMoveResize = env.now;
  driver.requestPointerOnFocus("window");
  env.flush();
  assert.equal(env.toWindow, 1);
});

test('only the driver consults the focus pointer option', () => {
  const allowed = new Set([
    'src/_types.ts',
    'src/common.ts',
    'src/driver/kwinconfig.ts',
    'src/driver/kwindriver.ts',
  ]);
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts')) {
        const relative = path.relative(ROOT, full);
        if (allowed.has(relative)) continue;
        if (/CONFIG\.movePointerOnFocus\b/.test(fs.readFileSync(full, 'utf8')))
          offenders.push(relative);
      }
    }
  };
  walk(path.join(ROOT, 'src'));

  assert.deepEqual(offenders, []);
});

test('only the driver calls the pointer-move DBus actions', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts')) {
        const source = fs.readFileSync(full, 'utf8');
        if (/DBUS\.moveMouse(ToFocus|ToCenter)\(/.test(source)) {
          offenders.push(path.relative(ROOT, full));
        }
      }
    }
  };
  walk(path.join(ROOT, 'src'));

  assert.deepEqual(offenders, [path.join('src', 'driver', 'kwindriver.ts')]);
});
