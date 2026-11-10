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

const source = fs.readFileSync(
  path.join(__dirname, '../src/engine/window.ts'), 'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2015 },
}).outputText;

// Instantiate the real WindowClass with a minimal driver stub.
const WindowClass = vm.runInNewContext(`${compiled}\nWindowClass;`, {
  Dock: class { constructor() {} },
  DefaultDockCfg: { instance: {} },
  WindowState: { Unmanaged: 'unmanaged' },
});

function createWindow() {
  const hints = {
    minSize: { width: 637, height: 492 },
    maxSize: { width: 1920, height: 1036 },
  };
  const driver = {
    id: 'window-1',
    geometry: { x: 0, y: 0, width: 900, height: 700 },
    shouldFloat: false,
    get minSize() { return hints.minSize; },
    get maxSize() { return hints.maxSize; },
  };
  return { window: new WindowClass(driver), hints };
}

test('minimum size follows changes reported by the driver', () => {
  const { window, hints } = createWindow();
  assert.equal(window.minSize.width, 637);
  assert.equal(window.minSize.height, 492);

  hints.minSize = { width: 695, height: 500 };
  assert.equal(window.minSize.width, 695);
  assert.equal(window.minSize.height, 500);
});

test('maximum size follows changes reported by the driver', () => {
  const { window, hints } = createWindow();
  assert.equal(window.maxSize.width, 1920);
  assert.equal(window.maxSize.height, 1036);

  hints.maxSize = { width: 1600, height: 900 };
  assert.equal(window.maxSize.width, 1600);
  assert.equal(window.maxSize.height, 900);
});
