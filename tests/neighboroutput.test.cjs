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

function setup(screens) {
  const context = vm.createContext({
    getTime: () => 0,
    warning: () => {},
  });
  vm.runInContext(transpile('src/util/rect.ts'), context);
  vm.runInContext(transpile('src/util/kwinutil.ts'), context);
  vm.runInContext(transpile('src/driver/kwindriver.ts'), context);
  const driver = vm.runInContext('Object.create(KWinDriver.prototype)', context);
  driver.workspace = { screens };
  return driver;
}

function screen(name, x, y, width, height) {
  return { name, geometry: { x, y, width, height } };
}

const DIRECTIONS = ['left', 'right', 'up', 'down'];

function neighbors(driver, output) {
  const result = {};
  for (const direction of DIRECTIONS) {
    const found = driver.getNeighborOutput(direction, output);
    result[direction] = found === null ? null : found.name;
  }
  return result;
}

/* The reported setup: a 1920x1080 output at scale 1 on the left and a
 * 2560x1440 output at scale 1.1 on the right. KWin reports both geometries
 * as rounded integers, so the 1.1 output is 1745x982 logical pixels tall and
 * the two outputs do not share an exact edge point: the left output ends at
 * x=1920, the right one starts at x=1920 but stops at y=982 while the left
 * one reaches y=1080. */
const fractionalPair = [
  screen('Virtual-1', 0, 0, 1920, 1080),
  screen('Virtual-Virtual-2', 1920, 0, 1745, 982),
];

test('adjacent outputs with different heights are neighbors', () => {
  const driver = setup(fractionalPair);
  const [left, right] = fractionalPair;

  assert.equal(driver.getNeighborOutput('right', left), right);
  assert.equal(driver.getNeighborOutput('left', right), left);
  assert.equal(driver.getNeighborOutput('left', left), null);
  assert.equal(driver.getNeighborOutput('up', left), null);
  assert.equal(driver.getNeighborOutput('down', left), null);
});

test('a one pixel gap between outputs still counts as adjacency', () => {
  const left = screen('L', 0, 0, 1920, 1080);
  const right = screen('R', 1921, 0, 1745, 982);
  const driver = setup([left, right]);

  assert.equal(driver.getNeighborOutput('right', left), right);
  assert.equal(driver.getNeighborOutput('left', right), left);
});

test('stacked outputs with different widths are neighbors', () => {
  const top = screen('T', 0, 0, 1920, 1080);
  const bottom = screen('B', 0, 1080, 1745, 982);
  const driver = setup([top, bottom]);

  assert.equal(driver.getNeighborOutput('down', top), bottom);
  assert.equal(driver.getNeighborOutput('up', bottom), top);
});

test('outputs that only touch in a corner are not neighbors', () => {
  const left = screen('L', 0, 0, 1920, 1080);
  const right = screen('R', 1920, 1080, 1920, 1080);
  const driver = setup([left, right]);

  assert.equal(driver.getNeighborOutput('right', left), null);
  assert.equal(driver.getNeighborOutput('left', right), null);
});

test('a distant output is not a neighbor', () => {
  const left = screen('L', 0, 0, 1920, 1080);
  const right = screen('R', 1950, 0, 1920, 1080);
  const driver = setup([left, right]);

  assert.equal(driver.getNeighborOutput('right', left), null);
  assert.equal(driver.getNeighborOutput('left', right), null);
});

test('the closest neighbor wins, not the first in the screen list', () => {
  const source = screen('S', 0, 0, 1920, 1080);
  const far = screen('Far', 1920, 300, 800, 600);
  const near = screen('Near', 1920, 0, 800, 1080);
  const driver = setup([source, far, near]);

  assert.equal(driver.getNeighborOutput('right', source), near);
  assert.equal(driver.getNeighborOutput('left', near), source);
});
