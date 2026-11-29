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
    .map(
      (relativePath) =>
        ts.transpileModule(
          fs.readFileSync(path.join(ROOT, relativePath), 'utf8'),
          { compilerOptions: { target: ts.ScriptTarget.ES2015 } },
        ).outputText,
    )
    .join('\n');
}

function load(relativePath, expression) {
  const context = vm.createContext({});
  return vm.runInContext(`${transpile(relativePath)}\n(${expression})`, context);
}

const DriverWindow = load('src/driver/kwinwindow.ts', '{ DriverWindow }')
  .DriverWindow;
const WindowStore = load('src/engine/windowstore.ts', '{ WindowStore }')
  .WindowStore;

function loadEngine() {
  const context = vm.createContext({});
  return vm.runInContext(
    `${transpile('src/engine/windowstore.ts', 'src/engine/engine.ts')}
    ({ TilingEngine, WindowStore })`,
    context,
  );
}

const OUTPUT = { name: 'DP-1' };
const DESKTOP = { id: 'desk-1' };
const SURFACE = { vDesktop: DESKTOP, activity: 'act-1', output: OUTPUT };

/* DriverWindow#visible only reads the native wrapper and the resolved output,
 * so an instance with the real prototype and a stubbed output is enough. */
function driverWindow(native, output = OUTPUT) {
  const window = Object.create(DriverWindow.prototype);
  window.window = native;
  Object.defineProperty(window, 'resolvedOutput', { value: output });
  return window;
}

function nativeWindow(props = {}) {
  return {
    deleted: false,
    minimized: false,
    onAllDesktops: false,
    desktops: [DESKTOP],
    activities: ['act-1'],
    ...props,
  };
}

test('a healthy window stays visible', () => {
  const window = driverWindow(nativeWindow());
  assert.equal(window.visible(SURFACE), true);
});

test('a destroyed wrapper is not visible when its reads return undefined', () => {
  /* KWin 6.8 returns undefined for every property of a destroyed wrapper, so
   * `!deleted` passes and the next read used to abort the arrange. */
  const dead = {
    deleted: undefined,
    minimized: undefined,
    onAllDesktops: undefined,
    get desktops() {
      return undefined;
    },
    get activities() {
      return undefined;
    },
  };
  assert.equal(
    driverWindow(dead).visible(SURFACE),
    false,
  );
});

test('a destroyed wrapper is not visible when its reads throw', () => {
  const dead = {
    get deleted() {
      throw new TypeError('Value is undefined and could not be converted to an object');
    },
  };
  assert.equal(
    driverWindow(dead).visible(SURFACE),
    false,
  );
});

test('a window whose desktop list is unreadable is not visible', () => {
  /* isAlive() accepts the wrapper (deleted === false), but the desktop read
   * still fails; visible() must not propagate that into the arrange. */
  const window = driverWindow(nativeWindow({ desktops: undefined }));
  assert.equal(window.visible(SURFACE), false);
});

function storedWindow(id, alive) {
  return {
    id,
    isAlive: () => alive,
    surface: { id: 'srf-1' },
  };
}

test('pruneDead drops dead windows and keeps the rest', () => {
  const store = new WindowStore();
  const alive = storedWindow('alive', true);
  const dead = storedWindow('dead', false);
  store.push(alive);
  store.push(dead);
  store._prevMaster.set('srf-1', dead);

  const dropped = store.pruneDead();

  assert.equal(dropped.length, 1);
  assert.equal(dropped[0], dead);
  assert.equal(store.length, 1);
  assert.equal(store.indexOf(alive), 0);
  assert.equal(store.indexOf(dead), -1);
  assert.equal(store._prevMaster.size, 0);
});

test('pruneDead leaves a list with no dead windows untouched', () => {
  const store = new WindowStore();
  const alive = storedWindow('alive', true);
  store.push(alive);

  assert.equal(store.pruneDead().length, 0);
  assert.equal(store.indexOf(alive), 0);
});

test('surfaceMaster skips a dead master instead of reading it', () => {
  const store = new WindowStore();
  const dead = {
    id: 'dead',
    isAlive: () => false,
    get surface() {
      throw new TypeError('destroyed wrapper');
    },
  };
  const alive = storedWindow('alive', true);
  store.push(dead);
  store.push(alive);

  assert.equal(store.surfaceMaster(alive), alive);
});

test('pruneDeadWindows clears a dead window from engine bookkeeping', () => {
  const { TilingEngine, WindowStore: EngineWindowStore } = loadEngine();
  const engine = Object.create(TilingEngine.prototype);
  const alive = storedWindow('alive', true);
  const dead = storedWindow('dead', false);
  engine.windows = new EngineWindowStore();
  engine.windows.push(alive);
  engine.windows.push(dead);
  const removedFromDocks = [];
  engine.docks = { remove: (window) => removedFromDocks.push(window) };
  engine._overCapacityMinimized = [dead, alive];
  engine._lastFocused = new Map([['srf-1', dead]]);

  engine.pruneDeadWindows();

  assert.equal(engine.windows.indexOf(dead), -1);
  assert.equal(engine.windows.indexOf(alive), 0);
  assert.equal(removedFromDocks.length, 1);
  assert.equal(removedFromDocks[0], dead);
  assert.equal(engine._overCapacityMinimized.length, 1);
  assert.equal(engine._overCapacityMinimized[0], alive);
  /* A dead window must not stay as the remembered focus. */
  assert.equal(engine._lastFocused.size, 0);
});
