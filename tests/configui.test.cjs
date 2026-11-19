/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.resolve(__dirname, '..');

/* The pointer master checkbox owns every option in this list: each one is a
 * dependent checkbox in the UI and is read with the same default as the XML. */
const SUBOPTIONS = [
  { key: 'movePointerOnFocusShortcutsOnly', def: 'true' },
  { key: 'movePointerOnResize', def: 'true' },
  { key: 'movePointerOnWindowOpenClose', def: 'false' },
];

for (const { key, def } of SUBOPTIONS) {
  test(`${key} is wired through xml, ui, ConfigVariables and kwinconfig`, () => {
    const xml = fs.readFileSync(path.join(ROOT, 'res/config.xml'), 'utf8');
    const ui = fs.readFileSync(path.join(ROOT, 'res/config.ui'), 'utf8');
    const types = fs.readFileSync(path.join(ROOT, 'src/_types.ts'), 'utf8');
    const common = fs.readFileSync(path.join(ROOT, 'src/common.ts'), 'utf8');
    const kwinconfig = fs.readFileSync(
      path.join(ROOT, 'src/driver/kwinconfig.ts'),
      'utf8',
    );

    assert.match(
      xml,
      new RegExp(
        `<entry name="${key}" type="Bool">\\s*` +
          `<label>[^<]+</label>\\s*<default>${def}</default>\\s*</entry>`,
      ),
      key,
    );

    const checkboxBlock = ui.match(
      new RegExp(`<widget class="QCheckBox" name="kcfg_${key}">[\\s\\S]*?</widget>`),
    );
    assert.ok(checkboxBlock, `kcfg_${key} checkbox missing`);
    assert.match(
      checkboxBlock[0],
      /<property name="enabled">\s*<bool>false<\/bool>\s*<\/property>/,
      'dependent option must start disabled',
    );
    assert.match(
      checkboxBlock[0],
      /<property name="text">\s*<string>[^<]+<\/string>\s*<\/property>/,
      'checkbox text missing',
    );

    assert.match(
      ui,
      new RegExp(
        `<connection>\\s*<sender>kcfg_movePointerOnFocus</sender>\\s*` +
          `<signal>toggled\\(bool\\)</signal>\\s*` +
          `<receiver>kcfg_${key}</receiver>\\s*` +
          `<slot>setEnabled\\(bool\\)</slot>\\s*</connection>`,
      ),
      'dependent option must follow its parent checkbox',
    );

    assert.match(types, new RegExp(`\\b${key}: "${key}"`));
    assert.match(common, new RegExp(`\\b${key}: boolean;`));
    assert.match(
      kwinconfig,
      new RegExp(`readConfig\\(\\s*"${key}",\\s*${def},?\\s*\\)`),
      'config entry must be read with the same default as config.xml',
    );
  });
}

test('the pointer master option gates every kind of move', () => {
  const driver = fs.readFileSync(
    path.join(ROOT, 'src/driver/kwindriver.ts'),
    'utf8',
  );

  /* Presence checks only: the shared gate must drop every request when the
   * master checkbox is off, otherwise the sub-options would act on their own. */
  assert.match(driver, /if \(!CONFIG\.movePointerOnFocus\) return false;/);
  assert.match(driver, /if \(!CONFIG\.movePointerOnResize\) return false;/);
  assert.match(
    driver,
    /!CONFIG\.movePointerOnFocusShortcutsOnly \|\|\s*CONFIG\.movePointerOnWindowOpenClose/,
  );
});
