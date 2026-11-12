/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');
const KEY = 'hideNewWindowsUntilTiled';

function read(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

test(`${KEY} is wired through xml, ui, ConfigVariables and kwinconfig`, () => {
  const xml = read('res/config.xml');
  const ui = read('res/config.ui');
  const types = read('src/_types.ts');
  const common = read('src/common.ts');
  const kwinconfig = read('src/driver/kwinconfig.ts');

  assert.match(
    xml,
    new RegExp(
      `<entry name="${KEY}" type="Bool">\\s*` +
        `<label>[^<]+</label>\\s*<default>false</default>\\s*</entry>`,
    ),
    KEY,
  );

  const checkboxBlock = ui.match(
    new RegExp(`<widget class="QCheckBox" name="kcfg_${KEY}">[\\s\\S]*?</widget>`),
  );
  assert.ok(checkboxBlock, `kcfg_${KEY} checkbox missing`);
  assert.match(
    checkboxBlock[0],
    /<property name="text">\s*<string>[^<]+<\/string>\s*<\/property>/,
    'checkbox text missing',
  );

  assert.match(types, new RegExp(`\\b${KEY}: "${KEY}"`));
  assert.match(common, new RegExp(`\\b${KEY}: boolean;`));
  assert.match(
    kwinconfig,
    new RegExp(`readConfig\\(\\s*"${KEY}",\\s*false,?\\s*\\)`),
    'config entry must be read with the same default as config.xml',
  );
});

test('a new window is hidden before the first arrange', () => {
  const driver = read('src/driver/kwindriver.ts');
  const addWindow = driver.match(/private addWindow\([\s\S]*?\n  \}\n/);
  assert.ok(addWindow, 'addWindow method missing');

  const hideIndex = addWindow[0].indexOf('hideUntilGeometryApplied(');
  const arrangeIndex = addWindow[0].indexOf(
    'this.control.onWindowAdded(this, window, "windowAdded")',
  );
  const revealIndex = addWindow[0].indexOf('_revealIfGeometryApplied(window)');

  assert.ok(hideIndex >= 0, 'addWindow must hide a new window');
  assert.ok(arrangeIndex >= 0, 'addWindow must trigger the first arrange');
  assert.ok(revealIndex >= 0, 'addWindow must try to reveal after the arrange');
  assert.ok(
    hideIndex < arrangeIndex,
    'the window must be hidden before the arrange paints its geometry',
  );
  assert.ok(
    revealIndex > arrangeIndex,
    'the reveal must run after the arrange',
  );
});

test('only the windowAdded signal asks for a hidden start', () => {
  const driver = read('src/driver/kwindriver.ts');

  assert.match(driver, /CONFIG\.hideNewWindowsUntilTiled/);
  assert.match(
    driver,
    /this\._connect\(this\.workspace\.windowAdded,[\s\S]*?this\.addWindow\(\s*client,\s*true,\s*CONFIG\.hideNewWindowsUntilTiled,?\s*\)/,
    'windowAdded must hide the new window when the option is on',
  );
  /* The startup pass enumerates windows that are already on screen and must
   * not hide them. */
  assert.match(driver, /this\.addWindow\(clients\[i\], false\)/);
});

test('the reveal follows the geometry the compositor applied', () => {
  const driver = read('src/driver/kwindriver.ts');

  assert.match(
    driver,
    /this\._connect\(client\.frameGeometryChanged,[\s\S]*?isRevealPending[\s\S]*?reveal\(\)/,
    'frameGeometryChanged must reveal a window once KWin applies a geometry',
  );
});
