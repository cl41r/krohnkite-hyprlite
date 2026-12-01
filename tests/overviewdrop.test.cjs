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

function setup(options = {}) {
  const env = {
    now: 0,
    timers: [],
    arranges: [],
    geometryWrites: [],
    overviewActive: options.overviewActive !== false,
    cursorOnSource: options.cursorOnSource === true,
  };
  const source = {
    name: 'DP-2',
    geometry: { x: 0, y: 0, width: 1920, height: 1080 },
  };
  const target = {
    name: 'HDMI-A-1',
    geometry: { x: 1920, y: 0, width: 1920, height: 1080 },
  };
  const desktops = {
    vd4: { id: 'vd4', name: 'Desktop 4' },
    vd5: { id: 'vd5', name: 'Desktop 5' },
    vd6: { id: 'vd6', name: 'Desktop 6' },
  };
  let frame = { x: 100, y: 100, width: 800, height: 600 };
  const client = new Proxy(
    {
      deleted: false,
      activities: [],
      caption: 'konsole',
      internalId: 'w1',
      resourceClass: 'konsole',
      output: source,
      desktops: [desktops.vd5],
    },
    {
      get: (object, property) =>
        property in object
          ? object[property]
          : (object[property] = { name: property }),
    },
  );
  Object.defineProperty(client, 'frameGeometry', {
    get: () => frame,
    set: (value) => {
      frame = { ...value };
      client.output = frame.x >= target.geometry.x ? target : source;
      env.geometryWrites.push({ ...frame });
    },
  });

  const workspace = {
    currentDesktop: desktops.vd5,
    cursorPos: { x: 2500, y: 500 },
    isEffectActive: (effect) => effect === 'overview' && env.overviewActive,
    screenAt: () => (env.cursorOnSource ? source : target),
    currentDesktopForScreen: (output) =>
      output === source ? desktops.vd5 : desktops.vd4,
  };
  const context = vm.createContext({
    CONFIG: { floatSkipPager: false },
    KWINCONFIG: {},
    LOG: undefined,
    Qt: {
      rect: (x, y, width, height) => ({ x, y, width, height }),
    },
    TilingEngine: { SENDING_WINDOWS_MAX_WAIT_TIME: 100 },
  });
  const KWinDriver = vm.runInContext(
    `${transpile(
      'src/util/rect.ts',
      'src/_types.ts',
      'src/util/kwinutil.ts',
      'src/driver/kwindriver.ts',
    )}\nKWinDriver`,
    context,
  );
  const driver = Object.create(KWinDriver.prototype);
  driver.workspace = workspace;
  driver.control = {
    onWindowChanged: (_ctx, window, reason, _comment, extraSurfaces) => {
      env.arranges.push({
        reason,
        pending: window.isRelocationPending,
        surface: window.surface.id,
        extraSurfaces: extraSurfaces.map((surface) => surface.id),
      });
    },
  };
  driver.setTimeout = (func, delay = 0) => {
    env.timers.push({ func, due: env.now + delay });
  };

  const signals = new Map();
  driver._connect = (signal, callback) => signals.set(signal, callback);
  const window = {
    isSendingToOutput: false,
    isRelocationPending: false,
    isOverviewOutputChangePending: false,
    relocationTargetOutput: null,
    surfaceArrangeToken: 0,
    window: { window: client },
    isAlive: () => !client.deleted,
    get actualGeometry() {
      return client.frameGeometry;
    },
    get surface() {
      const desktop = client.desktops[0];
      return {
        id: `${client.output.name}:${desktop.id}`,
        output: client.output,
        vDesktop: desktop,
      };
    },
  };
  driver._bindWindowEvents(window, client);

  env.flush = () => {
    for (;;) {
      env.timers.sort((a, b) => a.due - b.due);
      const index = env.timers.findIndex((timer) => timer.due <= env.now);
      if (index < 0) return;
      const [timer] = env.timers.splice(index, 1);
      timer.func();
    }
  };
  env.advance = (milliseconds) => {
    env.now += milliseconds;
    env.flush();
  };
  env.changeDesktop = (desktop) => {
    client.desktops = [desktop];
    signals.get(client.desktopsChanged)();
    env.flush();
  };
  env.changeOutput = (output) => {
    client.output = output;
    signals.get(client.outputChanged)();
    env.flush();
  };

  return { client, driver, env, source, target, desktops, window };
}

test('an Overview drop waits for outputChanged through every intermediate desktop', () => {
  const { env, target, desktops, window } = setup();

  env.changeDesktop(desktops.vd5);
  assert.equal(window.isRelocationPending, true);
  assert.equal(env.arranges.length, 0);
  assert.equal(env.geometryWrites.length, 0);

  env.changeDesktop(desktops.vd4);
  assert.equal(window.isRelocationPending, true);
  assert.equal(env.arranges.length, 0);
  assert.equal(env.geometryWrites.length, 0);

  env.changeDesktop(desktops.vd6);
  assert.equal(window.isRelocationPending, true);
  assert.equal(env.arranges.length, 0);
  assert.equal(env.geometryWrites.length, 0);

  env.changeOutput(target);
  assert.equal(window.isRelocationPending, false);
  assert.deepEqual(
    env.arranges.map((arrange) => arrange.reason),
    ['outputChangedCB'],
  );
  assert.equal(env.arranges[0].surface, 'HDMI-A-1:vd6');
  assert.equal(env.arranges[0].extraSurfaces.length, 1);
  assert.equal(env.arranges[0].extraSurfaces[0], 'HDMI-A-1:vd6');

  env.advance(101);
  assert.equal(env.arranges.length, 1, 'late desktop timers must be inert');
});

test('an Overview drop keeps its wait when the effect closes and the cursor returns', () => {
  const { env, target, desktops, window } = setup();

  env.changeDesktop(desktops.vd5);
  assert.equal(window.isRelocationPending, true);
  assert.equal(window.isOverviewOutputChangePending, true);

  env.overviewActive = false;
  env.cursorOnSource = true;
  env.changeDesktop(desktops.vd4);

  assert.equal(window.isRelocationPending, true);
  assert.equal(window.isOverviewOutputChangePending, true);
  assert.equal(env.arranges.length, 0);
  assert.equal(env.geometryWrites.length, 0);

  env.changeOutput(target);
  assert.equal(window.isRelocationPending, false);
  assert.equal(window.isOverviewOutputChangePending, false);
  assert.deepEqual(
    env.arranges.map((arrange) => arrange.reason),
    ['outputChangedCB'],
  );
  assert.equal(env.arranges[0].surface, 'HDMI-A-1:vd4');
});

test('an Overview drop without outputChanged finishes through the fallback', () => {
  const { env, desktops, window } = setup();

  env.changeDesktop(desktops.vd4);
  assert.equal(window.isRelocationPending, true);
  assert.equal(env.arranges.length, 0);

  env.overviewActive = false;
  env.advance(100);
  assert.equal(window.isRelocationPending, false);
  assert.equal(window.isOverviewOutputChangePending, false);
  assert.equal(env.geometryWrites.length, 1);
  assert.equal(env.geometryWrites[0].x, 2480);
  assert.deepEqual(
    env.arranges.map((arrange) => arrange.reason),
    ['windowDesktopsChangedCB'],
  );
  assert.equal(env.arranges[0].surface, 'HDMI-A-1:vd4');
  assert.equal(env.arranges[0].extraSurfaces.length, 1);
  assert.equal(env.arranges[0].extraSurfaces[0], 'HDMI-A-1:vd4');
});

test('a same-output Overview desktop change keeps the immediate deferred arrange', () => {
  const { env, desktops, window } = setup({ cursorOnSource: true });

  env.changeDesktop(desktops.vd6);

  assert.equal(window.isRelocationPending, false);
  assert.deepEqual(
    env.arranges.map((arrange) => arrange.reason),
    ['windowDesktopsChangedCB'],
  );
  assert.equal(env.geometryWrites.length, 0);
});

test('a desktop change outside Overview keeps the immediate deferred arrange', () => {
  const { env, desktops, window } = setup({ overviewActive: false });

  env.changeDesktop(desktops.vd6);

  assert.equal(window.isRelocationPending, false);
  assert.deepEqual(
    env.arranges.map((arrange) => arrange.reason),
    ['windowDesktopsChangedCB'],
  );
});

test('deleting a window releases its pending Overview relocation', () => {
  const { client, env, desktops, window } = setup();

  env.changeDesktop(desktops.vd4);
  assert.equal(window.isRelocationPending, true);

  client.deleted = true;
  env.advance(100);

  assert.equal(window.isRelocationPending, false);
  assert.equal(window.isOverviewOutputChangePending, false);
  assert.equal(env.arranges.length, 0);
  assert.equal(env.geometryWrites.length, 0);
});
