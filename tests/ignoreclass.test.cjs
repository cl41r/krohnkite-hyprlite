/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");

function transpile(relativePath) {
  return ts.transpileModule(
    fs.readFileSync(path.join(ROOT, relativePath), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2015 } },
  ).outputText;
}

function loadDriverWindow(globals = {}) {
  const context = vm.createContext(globals);
  return vm.runInContext(
    `${transpile("src/driver/kwinwindow.ts")}\n({ DriverWindow })`,
    context,
  ).DriverWindow;
}

const DriverWindow = loadDriverWindow();

test("By Class matches the class only when resource name matching is off", () => {
  assert.equal(
    DriverWindow.isIgnoredByClass(["kitty"], [], "kitty_tiled", "kitty", false),
    false,
  );
  assert.equal(
    DriverWindow.isIgnoredByClass(["kitty"], [], "kitty", "kitty", false),
    true,
  );
});

test("resource name matching is opt-in", () => {
  assert.equal(
    DriverWindow.isIgnoredByClass(["kitty"], [], "kitty_tiled", "kitty", true),
    true,
  );
});

test("hardcoded classes always match both fields", () => {
  assert.equal(
    DriverWindow.isIgnoredByClass([], ["krunner"], "krunner", "", false),
    true,
  );
  assert.equal(
    DriverWindow.isIgnoredByClass([], ["krunner"], "", "krunner", false),
    true,
  );
});

test("bracketed entries keep substring and case-insensitive matching", () => {
  assert.equal(
    DriverWindow.isIgnoredByClass(["[KITTY]"], [], "my-kitty-tiled", "", false),
    true,
  );
  assert.equal(
    DriverWindow.isIgnoredByClass(["[kitty]"], [], "", "my-kitty", false),
    false,
  );
  assert.equal(
    DriverWindow.isIgnoredByClass(["[kitty]"], [], "", "my-kitty", true),
    true,
  );
});

test("user class rules share the opt-in resource name matching", () => {
  assert.equal(
    DriverWindow.isClassMatched(["kitty"], "kitty_tiled", "kitty", false),
    false,
  );
  assert.equal(
    DriverWindow.isClassMatched(["kitty"], "kitty_tiled", "kitty", true),
    true,
  );
  assert.equal(
    DriverWindow.isClassMatched(["kitty"], "kitty", "other", false),
    true,
  );
});

function floatRule(matchResourceName, ruleClass, resourceClass, resourceName) {
  const FloatWindow = loadDriverWindow({
    CONFIG: {
      floatAsDefault: false,
      floatConfig: {
        config: [{ class: ruleClass, shouldFloat: true }],
        sizeStepWidth: 100,
        sizeStepHeight: 100,
      },
    },
    KWINCONFIG: { matchResourceName },
  });
  const driverWindow = Object.create(FloatWindow.prototype);
  driverWindow._nativeFloatGeometry = {
    x: 0,
    y: 0,
    width: 400,
    height: 300,
  };
  return driverWindow._getFloatConfig({
    resourceClass,
    resourceName,
    caption: "",
  });
}

test("float class rules follow the same resource name option", () => {
  assert.equal(
    floatRule(false, "kitty", "kitty_tiled", "kitty").shouldFloat,
    false,
  );
  assert.equal(
    floatRule(true, "kitty", "kitty_tiled", "kitty").shouldFloat,
    true,
  );
  assert.equal(floatRule(false, "kitty", "kitty", "kitty").shouldFloat, true);
});

test("matchResourceName is wired through xml, ui, types and kwinconfig", () => {
  const KEY = "matchResourceName";
  const xml = fs.readFileSync(path.join(ROOT, "res/config.xml"), "utf8");
  const ui = fs.readFileSync(path.join(ROOT, "res/config.ui"), "utf8");
  const types = fs.readFileSync(path.join(ROOT, "src/_types.ts"), "utf8");
  const common = fs.readFileSync(path.join(ROOT, "src/common.ts"), "utf8");
  const kwinconfig = fs.readFileSync(
    path.join(ROOT, "src/driver/kwinconfig.ts"),
    "utf8",
  );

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
    "checkbox text missing",
  );
  assert.match(
    checkboxBlock[0],
    /<property name="toolTip">\s*<string>[^<]+<\/string>\s*<\/property>/,
    "checkbox tooltip missing",
  );
  assert.match(
    checkboxBlock[0],
    /ignoring and for floating windows/,
    "tooltip must say the option also affects float rules",
  );

  const floatBlock = ui.match(
    /<widget class="QPlainTextEdit" name="kcfg_floatConfig">[\s\S]*?<\/widget>/,
  );
  assert.ok(floatBlock, "kcfg_floatConfig widget missing");
  assert.match(
    floatBlock[0],
    /Also match resource name/,
    "float tooltip must reference the By Class option",
  );

  assert.match(types, new RegExp(`\\b${KEY}: "${KEY}"`));
  assert.match(common, new RegExp(`\\b${KEY}: boolean;`));
  assert.match(
    kwinconfig,
    new RegExp(`readConfig\\(\\s*"${KEY}",\\s*false,?\\s*\\)`),
    "config entry must be read with the same default as config.xml",
  );
});
