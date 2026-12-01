/*
    SPDX-FileCopyrightText: 2018 Eon S. Jeon <esjeon@hyunmu.am>
    SPDX-FileCopyrightText: 2024 Vjatcheslav V. Kolchkov <akl334@protonmail.ch>

    SPDX-License-Identifier: MIT
*/
const enum WinTypes {
  tiled = 1,
  docked = 2,
  float = 4,
  surfaces = 8,
  special = 16,
}
const winTypesCfg = [
  WinTypes.docked | WinTypes.float | WinTypes.tiled,
  WinTypes.surfaces,
  WinTypes.tiled,
  WinTypes.float,
  WinTypes.docked,
  WinTypes.tiled | WinTypes.float,
  WinTypes.tiled | WinTypes.docked,
  WinTypes.float | WinTypes.docked,
  WinTypes.special,
];
interface ISortedLayouts {
  order: number;
  layoutClass: ILayoutClass;
  isCapacity: boolean;
}
interface ISoleWindowProps {
  width: number;
  height: number;
  noGaps: boolean;
  noBorders: boolean;
}
interface IFloatWindowsConfig {
  isNativeSizeOverride: boolean;
  floatWidth: number;
  floatHeight: number;
  randomize: boolean;
  randomWidth: number;
  randomHeight: number;
  sizeStepWidth: number;
  sizeStepHeight: number;
  config: IFloatWindow[];
}
type IndentValue = {
  value: number;
  unit: "px" | "%";
};
interface IFloatWindow {
  class: string;
  title: string;
  shouldFloat: boolean;
  auto: boolean;
  width: number | null;
  height: number | null;
  leftIndent: IndentValue | null;
  topIndent: IndentValue | null;
  stepWidth: number | null;
  stepHeight: number | null;
}

interface IShortcutConfEntry {
  shortcuts: ShortcutName[];
  /** undefined: flag not specified; null: explicitly cleared with "null". */
  mainAction: KrohnkiteAction | null | undefined;
  /** undefined: flag not specified; null: explicitly cleared with "null". */
  registerAction: KrohnkiteAction | null | undefined;
  sequenceTime: number | null;
}

/* Window classes that are always ignored, regardless of the user config.
 * They are matched against both the class and the resource name, so the
 * Rules -> By Class field can stay empty by default without tiling KDE
 * system windows. */
const hardcodedIgnoreClasses: string[] = [
  "krunner",
  "yakuake",
  "spectacle",
  "kded5",
  "xwaylandvideobridge",
  "plasmashell",
  "ksplashqml",
  "org.kde.plasmashell",
  "org.kde.polkit-kde-authentication-agent-1",
  "org.kde.kruler",
  "kruler",
  "kwin_wayland",
  "ksmserver-logout-greeter",
  "org.krohnkite.configurator",
];

/* System Settings hosts the Krohnkite configuration form in a separate
 * "Configure — System Settings" dialog. Match that dialog's exact localized
 * caption, not just the app name: brackets would also match the main System
 * Settings window, which must stay tiled. */
const hardcodedFloatConfig: string[] = [
  "systemsettings:Configure — System Settings:auto=1",
  "systemsettings:Настройка — Параметры системы:auto=1",
  "systemsettings:配置 — 系统设置:auto=1",
];

function isValidConfigKey(key: string): key is keyof typeof ConfigVariables {
  return key in ConfigVariables;
}

function toCssColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const str = value.trim();
  if (str.length === 0) return fallback;
  if (str.charAt(0) === "#") return str;
  if (str.indexOf(",") !== -1) {
    const parts = str.split(",").map((part) => parseInt(part.trim(), 10));
    if (
      (parts.length === 3 || parts.length === 4) &&
      parts.every((part) => !isNaN(part))
    ) {
      const clamp = (n: number) => Math.max(0, Math.min(255, n));
      const r = clamp(parts[0]);
      const g = clamp(parts[1]);
      const b = clamp(parts[2]);
      const a = clamp(parts.length === 4 ? parts[3] : 255);
      const hex = (n: number) => (n < 16 ? "0" : "") + n.toString(16);
      return "#" + hex(a) + hex(r) + hex(g) + hex(b);
    }
  }
  return fallback;
}

class KWinConfig implements IConfig {
  /*
   * Layouts
   * */
  public tileLayoutInitialAngle: string;
  public monocleMaximize: boolean;
  public monocleMinimizeRest: boolean;
  public monocleRaiseFocused: boolean;
  public binaryTreeMoveSwaps: boolean;
  public quarterLayoutReset: boolean;
  public columnsLayoutInitialAngle: string;
  public columnsBalanced: boolean;
  public columnsLayerConf: string[];
  public columnsApplyConfOnNewColumns: boolean;
  public columnsLimitColumns: boolean;
  public stairReverse: boolean;
  public spreadLayoutSpace: number;
  public layoutOrder: string[];
  public layoutFactories: { [key: string]: () => ILayout };
  private layoutFactoryCapacities: { [key: string]: number | null };
  private loggingConfig: {
    enabled: boolean;
    parts: [LogPartition, string[]][];
    filters: string[];
  };
  /*
   * Surfaces
   * */
  public srfExceededToScreen: boolean;
  public srfToScreenOrder: Direction[];
  public srfExceededToVDesktop: boolean;
  public srfToVDesktopOrder: Direction[];
  public srfOvercapacityEviction: OvercapacityEvictionPolicy;
  public srfOvercapacityMode: OvercapacityMode;
  public srfAllowShortcutMoveToFullSurface: boolean;
  public srfDefineCfg: string[];
  public srfDefaultConfig: string[];
  /*
   * Shortcuts
   * */
  public altRegisterTimeout: number;
  public altRegisterIsToggle: boolean;
  public altRegisterIsPushedTwice: boolean;
  public shortcutSequenceTime: number;
  public shortcutConf: IShortcutConfEntry[];
  /*
   * Geometry
   * */
  public screenGapTop: number;
  public screenGapLeft: number;
  public screenGapBetween: number;
  public screenGapRight: number;
  public screenGapBottom: number;
  public gapsOverrideConfig: string[];
  public limitTileWidthRatio: number;
  /*
   * Behavior
   * */
  public adjustLayout: boolean;
  public adjustLayoutLive: boolean;
  public focusNormalCfg: WinTypes;
  public focusMetaCfg: WinTypes;
  public focusMoveScreensNormal: boolean;
  public focusMoveVDesktopsNormal: boolean;
  public focusMoveScreensMeta: boolean;
  public focusMoveVDesktopsMeta: boolean;
  public movePointerOnFocus: boolean;
  public movePointerOnFocusShortcutsOnly: boolean;
  public movePointerOnResize: boolean;
  public movePointerOnWindowOpenClose: boolean;
  public newWindowPosition:
    | "last"
    | "first"
    | "second"
    | "before_focus"
    | "after_focus";
  /*
   * Rules
   * */
  public ignoreClass: string[];
  public hardcodedIgnoreClass: string[];
  public matchResourceName: boolean;
  public ignoreTitle: string[];
  public ignoreRole: string[];
  public ignoreActivity: string[];
  public ignoreScreen: string[];
  public ignoreVDesktop: string[];
  public tileNothing: boolean;
  public tilingClass: string[];
  public screenDefaultLayout: string[];
  /*
   * Float
   * */
  public floatAsDefault: boolean;
  public floatUtility: boolean;
  public floatConfig: IFloatWindowsConfig;

  /*
   * Dock
   * */
  public dockOrder: [number, number, number, number];
  public dockHHeight: number;
  public dockHWide: number;
  public dockHGap: number;
  public dockHEdgeGap: number;
  public dockHAlignment: number;
  public dockHEdgeAlignment: number;
  public dockVHeight: number;
  public dockVWide: number;
  public dockVGap: number;
  public dockVEdgeGap: number;
  public dockVAlignment: number;
  public dockVEdgeAlignment: number;
  public dockSurfacesConfig: string[];
  public dockWindowClassConfig: string[];
  public dockFrameColor: string;
  public dockBorderColor: string;
  public dockTopDragZone: number;
  public dockBottomDragZone: number;
  public dockLeftDragZone: number;
  public dockRightDragZone: number;
  /*
   * Options
   * */
  public tiledWindowsLayer: number;
  public floatedWindowsLayer: number;

  public soleWindowDefaultProps: ISoleWindowProps;
  public soleWindowOutputOverride: { [outputName: string]: ISoleWindowProps };

  public unfitLess: boolean;
  public unfitGreater: boolean;
  public fitGuardEnabled: boolean;
  public fitGuardMinWidth: number;
  public fitGuardMinHeight: number;

  public notificationDuration: number;

  public layoutPerActivity: boolean;
  public layoutPerDesktop: boolean;
  public noTileBorder: boolean;
  public optVKeyboardSupport: boolean;
  public keepTilingOnDrag: boolean;
  public hideNewWindowsUntilTiled: boolean;
  public dragPreview: boolean;
  public preventMinimize: boolean;
  public preventProtrusion: boolean;
  public floatSkipPager: boolean;
  /*
   * Log
   * */

  constructor() {
    /***************************
     ****************** Layouts
     **************************/
    this.tileLayoutInitialAngle = readConfig(
      "tileLayoutInitialRotationAngle",
      "0",
    );
    this.monocleMaximize = readConfig("monocleMaximize", true);
    this.monocleMinimizeRest = readConfig("monocleMinimizeRest", false);
    this.monocleRaiseFocused = readConfig("monocleRaiseFocused", true);
    this.binaryTreeMoveSwaps = readConfig("binaryTreeMoveSwaps", true);
    this.quarterLayoutReset = readConfig("quarterLayoutReset", false);
    this.columnsLayoutInitialAngle = readConfig(
      "columnsLayoutInitialRotationAngle",
      "0",
    );
    this.columnsBalanced = readConfig("columnsBalanced", false);
    this.columnsLayerConf = separate(
      readConfig("columnsLayerConf", ""),
      ",",
    );
    this.columnsApplyConfOnNewColumns = readConfig(
      "columnsApplyConfOnNewColumns",
      false,
    );
    this.columnsLimitColumns = readConfig("columnsLimitColumns", false);
    this.stairReverse = readConfig("stairReverse", false);
    this.spreadLayoutSpace = validateNumberWithDefault(
      readConfig("spreadLayoutSpace", 4),
      4,
      "spreadLayoutSpace",
      0,
      15,
    );

    const layoutsList = [
      [TileLayout, true],
      [MonocleLayout, false],
      [ThreeColumnLayout, true],
      [SpiralLayout, true],
      [QuarterLayout, false],
      [StackedLayout, true],
      [ColumnsLayout, true],
      [SpreadLayout, true],
      [FloatingLayout, false],
      [StairLayout, true],
      [BinaryTreeLayout, true],
      [CascadeLayout, true],
    ] as Array<[ILayoutClass, boolean]>;
    const sortedLayouts: ISortedLayouts[] =
      KWinConfig.getSortedLayouts(layoutsList);
    this.layoutOrder = KWinConfig.getLayoutOrder(sortedLayouts);
    const layoutConfig = KWinConfig.getLayoutFactories(sortedLayouts);
    this.layoutFactories = layoutConfig.factories;
    this.layoutFactoryCapacities = layoutConfig.capacities;

    //***************************
    //****************** Surfaces
    //***************************
    this.srfExceededToScreen = readConfig("srfExceededToScreen", false);
    // Define the config mapping (cleaner and easier to maintain)
    const directionConfigs: {
      direction: Direction;
      screenKey: keyof typeof ConfigVariables;
      vDesktopKey: keyof typeof ConfigVariables;
      defaultOrder: number;
    }[] = [
      {
        direction: "left",
        screenKey: "srfToScreenOrderLeft",
        vDesktopKey: "srfToVDesktopOrderLeft",
        defaultOrder: 1,
      },
      {
        direction: "up",
        screenKey: "srfToScreenOrderTop",
        vDesktopKey: "srfToVDesktopOrderTop",
        defaultOrder: 2,
      },
      {
        direction: "right",
        screenKey: "srfToScreenOrderRight",
        vDesktopKey: "srfToVDesktopOrderRight",
        defaultOrder: 3,
      },
      {
        direction: "down",
        screenKey: "srfToScreenOrderBottom",
        vDesktopKey: "srfToVDesktopOrderBottom",
        defaultOrder: 4,
      },
    ];
    // Build the sorted array of directions
    this.srfToScreenOrder = directionConfigs
      .map(({ direction, screenKey: key, defaultOrder }) => ({
        direction,
        order: Number(readConfig(key, defaultOrder)), // ensure number
      }))
      .filter((el) => el.order !== 0) // exclude if order is 0
      .sort((a, b) => a.order - b.order) // ascending order
      .map((el) => el.direction); // extract direction strings

    this.srfExceededToVDesktop = readConfig(
      "srfExceededToVDesktop",
      false,
    );
    this.srfToVDesktopOrder = directionConfigs
      .map(({ direction, vDesktopKey: key, defaultOrder }) => ({
        direction,
        order: Number(readConfig(key, defaultOrder)), // ensure number
      }))
      .filter((el) => el.order !== 0) // exclude if order is 0
      .sort((a, b) => a.order - b.order) // ascending order
      .map((el) => el.direction); // extract direction strings
    this.srfOvercapacityEviction =
      Number(readConfig("srfOvercapacityEviction", 1)) === 1
        ? "oldest"
        : "lastFocused";
    this.srfOvercapacityMode =
      Number(readConfig("srfOvercapacityMode", 1)) === 0
        ? "float"
        : "minimize";
    this.srfAllowShortcutMoveToFullSurface = readConfig(
      "srfAllowShortcutMoveToFullSurface",
      false,
    );
    this.srfDefineCfg = separate(readConfig("srfDefineCfg", ""), "\n");
    this.srfDefaultConfig = separate(
      readConfig("srfDefaultConfig", ""),
      "\n",
    );

    //***************************
    //****************** Geometry
    //***************************
    this.screenGapTop = readConfig("screenGapTop", 0);
    this.screenGapLeft = readConfig("screenGapLeft", 0);
    this.screenGapBetween = readConfig("screenGapBetween", 0);
    this.screenGapRight = readConfig("screenGapRight", 0);
    this.screenGapBottom = readConfig("screenGapBottom", 0);
    this.gapsOverrideConfig = separate(
      readConfig("gapsOverrideConfig", ""),
      "\n",
    );
    this.limitTileWidthRatio = 0;
    if (readConfig("limitTileWidth", false))
      this.limitTileWidthRatio = readConfig("limitTileWidthRatio", 1.6);

    //***************************
    //***************** Shortcuts
    //***************************
    this.altRegisterTimeout = validateNumberWithDefault(
      readConfig("altRegisterTimeout", 3000),
      3000,
      "altRegisterTimeout",
      100,
      9999,
    );
    this.altRegisterIsToggle = readConfig("altRegisterIsToggle", false);
    this.altRegisterIsPushedTwice = readConfig(
      "altRegisterIsPushedTwice",
      false,
    );
    this.shortcutSequenceTime = validateNumberWithDefault(
      readConfig("shortcutSequenceTime", 400),
      400,
      "shortcutSequenceTime",
      0,
      9999,
    );
    this.shortcutConf = parseShortcutConf(
      separate(readConfig("shortcutConf", ""), "\n"),
    );

    //***************************
    //****************** Behavior
    //***************************
    this.adjustLayout = readConfig("adjustLayout", true);
    this.adjustLayoutLive = readConfig("adjustLayoutLive", true);

    this.focusNormalCfg =
      winTypesCfg[
        validateNumberWithDefault(
          readConfig("focusNormal", 0),
          0,
          "focusNormal",
          0,
          winTypesCfg.length,
        )
      ];
    this.focusMetaCfg =
      winTypesCfg[
        validateNumberWithDefault(
          readConfig("focusMeta", 1),
          1,
          "focusMeta",
          0,
          winTypesCfg.length,
        )
      ];

    this.focusMoveScreensNormal = readConfig(
      "focusMoveScreensNormal",
      true,
    );
    this.focusMoveVDesktopsNormal = readConfig(
      "focusMoveVDesktopsNormal",
      true,
    );
    this.focusMoveScreensMeta = readConfig("focusMoveScreensMeta", false);
    this.focusMoveVDesktopsMeta = readConfig(
      "focusMoveVDesktopsMeta",
      true,
    );
    this.movePointerOnFocus = readConfig("movePointerOnFocus", false);
    this.movePointerOnFocusShortcutsOnly = readConfig(
      "movePointerOnFocusShortcutsOnly",
      true,
    );
    this.movePointerOnResize = readConfig("movePointerOnResize", true);
    this.movePointerOnWindowOpenClose = readConfig("movePointerOnWindowOpenClose", false);
    this.newWindowPosition =
      (["last", "first", "second", "before_focus", "after_focus"] as const)[
        validateNumberWithDefault(
          readConfig("newWindowPosition", 0),
          0,
          "newWindowPosition",
          0,
          4,
        )
      ] ?? "last";

    //***************************
    //****************** Rules
    //***************************
    this.ignoreClass = separate(readConfig("ignoreClass", ""), ",");
    this.hardcodedIgnoreClass = hardcodedIgnoreClasses;
    this.matchResourceName = readConfig("matchResourceName", false);
    this.ignoreTitle = separate(readConfig("ignoreTitle", ""), ",");
    this.ignoreRole = separate(readConfig("ignoreRole", "quake"), ",");
    this.ignoreActivity = separate(readConfig("ignoreActivity", ""), ",");
    this.ignoreScreen = separate(readConfig("ignoreScreen", ""), ",");
    this.ignoreVDesktop = separate(readConfig("ignoreVDesktop", ""), ",");
    this.tileNothing = readConfig("tileNothing", false);
    this.tilingClass = separate(readConfig("tilingClass", ""), ",");

    this.screenDefaultLayout = separate(
      readConfig("screenDefaultLayout", ""),
      ",",
    );
    //***************************
    //****************** Float
    //***************************
    this.floatConfig = {
      isNativeSizeOverride: readConfig("floatDefaultSizeEnable", false),
      floatWidth: validateNumberWithDefault(
        readConfig("floatDefaultWidth", 50),
        50,
        "floatDefaultWidth",
        1,
        100,
      ),
      floatHeight: validateNumberWithDefault(
        readConfig("floatDefaultHeight", 50),
        50,
        "floatDefaultHeight",
        1,
        100,
      ),
      randomize: readConfig("floatRandomEnable", true),
      randomWidth: validateNumberWithDefault(
        readConfig("floatRandomWidth", 15),
        15,
        "floatRandomWidth",
        1,
        100,
      ),
      randomHeight: validateNumberWithDefault(
        readConfig("floatRandomHeight", 15),
        15,
        "floatRandomHeight",
        1,
        100,
      ),
      sizeStepWidth: validateNumberWithDefault(
        readConfig("floatSizeStepWidth", 6),
        6,
        "floatSizeStepWidth",
        0,
        100,
      ),
      sizeStepHeight: validateNumberWithDefault(
        readConfig("floatSizeStepHeight", 4),
        4,
        "floatSizeStepHeight",
        0,
        100,
      ),
      config: parseFloatConfig(
        hardcodedFloatConfig.concat(
          separate(readConfig("floatConfig", ""), "\n"),
        ),
      ),
    };
    this.floatAsDefault = readConfig("floatAsDefault", false);
    this.floatUtility = readConfig("floatUtility", true);
    //***************************
    //****************** Dock
    //***************************
    this.dockOrder = [
      readConfig("dockOrderLeft", 1),
      readConfig("dockOrderTop", 2),
      readConfig("dockOrderRight", 3),
      readConfig("dockOrderBottom", 4),
    ];
    this.dockHHeight = readConfig("dockHHeight", 15);
    this.dockHWide = readConfig("dockHWide", 100);
    this.dockHGap = readConfig("dockHGap", 0);
    this.dockHEdgeGap = readConfig("dockHEdgeGap", 0);
    this.dockHAlignment = readConfig("dockHAlignment", 0);
    this.dockHEdgeAlignment = readConfig("dockHEdgeAlignment", 0);
    this.dockVHeight = readConfig("dockVHeight", 100);
    this.dockVWide = readConfig("dockVWide", 15);
    this.dockVEdgeGap = readConfig("dockVEdgeGap", 0);
    this.dockVGap = readConfig("dockVGap", 0);
    this.dockVAlignment = readConfig("dockVAlignment", 0);
    this.dockVEdgeAlignment = readConfig("dockVEdgeAlignment", 0);
    this.dockSurfacesConfig = separate(
      readConfig("dockSurfacesConfig", ""),
      "\n",
    );
    this.dockWindowClassConfig = separate(
      readConfig("dockWindowClassConfig", ""),
      "\n",
    );
    this.dockFrameColor = toCssColor(
      readConfig("dockFrameColor", "61,135,240,77"),
      "#4d3d87f0",
    );
    this.dockBorderColor = toCssColor(
      readConfig("dockBorderColor", "61,135,240,230"),
      "#e63d87f0",
    );
    this.dockTopDragZone = validateNumberWithDefault(
      readConfig("dockTopDragZone", 15),
      15,
      "dockTopDragZone",
      0,
      999,
    );
    this.dockBottomDragZone = validateNumberWithDefault(
      readConfig("dockBottomDragZone", 15),
      15,
      "dockBottomDragZone",
      0,
      999,
    );
    this.dockLeftDragZone = validateNumberWithDefault(
      readConfig("dockLeftDragZone", 15),
      15,
      "dockLeftDragZone",
      0,
      999,
    );
    this.dockRightDragZone = validateNumberWithDefault(
      readConfig("dockRightDragZone", 15),
      15,
      "dockRightDragZone",
      0,
      999,
    );

    //***************************
    //****************** Options
    //***************************
    this.tiledWindowsLayer = getWindowLayer(
      readConfig("tiledWindowsLayer", 0),
    );
    this.floatedWindowsLayer = getWindowLayer(
      readConfig("floatedWindowsLayer", 1),
    );

    this.soleWindowDefaultProps = {
      width: validateNumberWithDefault(
        readConfig("soleWindowWidth", 100),
        100,
        "soleWindowDefault.Width",
        1,
        100,
        true,
      ),
      height: validateNumberWithDefault(
        readConfig("soleWindowHeight", 100),
        100,
        "soleWindowDefault.Height",
        1,
        100,
        true,
      ),

      noBorders: Boolean(readConfig("soleWindowNoBorders", false)),
      noGaps: Boolean(readConfig("soleWindowNoGaps", false)),
    };

    this.soleWindowOutputOverride = KWinConfig.getSoleWindowsOverriddenProps(
      readConfig("soleWindowOutputOverride", ""),
      this.soleWindowDefaultProps,
    );

    this.unfitLess = readConfig("unfitLess", true);
    this.unfitGreater = readConfig("unfitGreater", false);
    this.fitGuardEnabled = readConfig("fitGuardEnabled", true);
    this.fitGuardMinWidth = validateNumberWithDefault(
      readConfig("fitGuardMinWidth", 400),
      400,
      "fitGuardMinWidth",
      0,
      10000,
    );
    this.fitGuardMinHeight = validateNumberWithDefault(
      readConfig("fitGuardMinHeight", 300),
      300,
      "fitGuardMinHeight",
      0,
      10000,
    );

    this.notificationDuration = readConfig("notificationDuration", 1000);

    this.layoutPerActivity = readConfig("layoutPerActivity", true);
    this.layoutPerDesktop = readConfig("layoutPerDesktop", true);
    this.noTileBorder = readConfig("noTileBorder", false);

    this.optVKeyboardSupport = readConfig("optVKeyboardSupport", false);

    this.keepTilingOnDrag = readConfig("keepTilingOnDrag", true);
    this.hideNewWindowsUntilTiled = readConfig(
      "hideNewWindowsUntilTiled",
      false,
    );
    this.dragPreview = readConfig("dragPreview", true);
    this.preventMinimize = readConfig("preventMinimize", false);
    if (this.preventMinimize && this.monocleMinimizeRest) {
      this.preventMinimize = false;
    }
    this.preventProtrusion = readConfig("preventProtrusion", true);
    this.floatSkipPager = readConfig("floatSkipPagerWindows", false);

    //***************************
    //****************** Log
    //***************************
    const loggingEnabled = readConfig("logging", false);
    if (loggingEnabled) {
      let logParts: [LogPartition, string[]][] = [];
      let newWindowSubmodules: string[] = [];
      if (readConfig("logNewWindows", false))
        newWindowSubmodules.push("1");
      if (readConfig("logFilteredWindows", false))
        newWindowSubmodules.push("2");
      if (readConfig("logUnmanagedWindows", false))
        newWindowSubmodules.push("3");
      if (newWindowSubmodules.length > 0)
        logParts.push([LogPartitions.newWindow, newWindowSubmodules]);

      if (readConfig("logWorkspaceSignals", false)) {
        let workspaceSignalsSubmodules = separate(
          readConfig("logWorkspaceSignalsSubmodules", ""),
          ",",
        );
        logParts.push([
          LogPartitions.workspaceSignals,
          workspaceSignalsSubmodules,
        ]);
      }
      if (readConfig("logWindowSignals", false)) {
        let windowSignalsSubmodules = separate(
          readConfig("logWindowSignalsSubmodules", ""),
          ",",
        );
        logParts.push([LogPartitions.windowSignals, windowSignalsSubmodules]);
      }
      if (readConfig("logOther", false)) {
        let otherSubmodules = separate(
          readConfig("logOtherSubmodules", ""),
          ",",
        );
        logParts.push([LogPartitions.other, otherSubmodules]);
      }
      const logFilters = readConfig("logFilter", false)
        ? separate(readConfig("logFilterStr", ""), ",")
        : [];
      this.loggingConfig = {
        enabled: true,
        parts: logParts,
        filters: logFilters,
      };
    } else {
      this.loggingConfig = { enabled: false, parts: [], filters: [] };
    }
    //***************************
    //***************************
    //***************************
  }

  private static getSoleWindowsOverriddenProps(
    props: string,
    defaultProps: ISoleWindowProps,
  ): {
    [outputName: string]: ISoleWindowProps;
  } {
    let outputProps: { [outputName: string]: ISoleWindowProps } = {};
    if (props.trim() === "") {
      return outputProps;
    }
    const warn_mess = "The sole window properties cannot be overridden.";
    separate(props, ",").forEach((userOutputStr) => {
      const outputRawProps = separate(userOutputStr, ":");
      if (outputRawProps.length < 2 || outputRawProps.length > 5) {
        warning(
          `${warn_mess} Number of parts separated by colon:${outputRawProps.length} in ${outputRawProps} but have to be 2-5`,
        );
        return;
      }
      let outputParams = { ...defaultProps } as ISoleWindowProps;
      let validatedResult: number | Err;
      for (let i = 1; i < outputRawProps.length; i++) {
        if (i < 3) {
          validatedResult = validateNumber(outputRawProps[i], 1, 100, true);
        } else {
          validatedResult = validateNumber(outputRawProps[i], 0, 1);
        }
        if (validatedResult instanceof Err) {
          warning(`${warn_mess} in ${outputRawProps}. ${validatedResult}`);
          return;
        }
        switch (i) {
          case 1:
            outputParams.width = validatedResult;
            break;
          case 2: {
            outputParams.height = validatedResult;
            break;
          }
          case 3:
            outputParams.noBorders = Boolean(validatedResult);
            break;
          case 4:
            outputParams.noGaps = Boolean(validatedResult);
            break;
        }
      }
      outputProps[outputRawProps[0].trim()] = outputParams;
    });
    return outputProps;
  }

  private static getSortedLayouts(
    layoutsList: [ILayoutClass, boolean][],
  ): ISortedLayouts[] {
    let sortedLayouts: ISortedLayouts[] = [];
    for (const [idx, [layoutClass, isCapacity]] of layoutsList.entries()) {
      const enabledConfigKey = `${unCapitalize(layoutClass.id)}Enabled`;
      if (!isValidConfigKey(enabledConfigKey)) {
        warning(
          `kwinconfig: unrecognized config key "${enabledConfigKey}" for layout ${layoutClass.id}, treating layout as enabled`,
        );
      } else if (!readConfig(enabledConfigKey, true)) {
        continue;
      }

      const orderConfigKey = `${unCapitalize(layoutClass.id)}Order`;
      if (!isValidConfigKey(orderConfigKey)) {
        warning(
          `kwinconfig: unrecognized config key "${orderConfigKey}" for layout ${layoutClass.id}, skipping layout order`,
        );
        continue;
      }
      let validatedOrder = validateNumber(
        readConfig(orderConfigKey, idx + 1),
        1,
        12,
      );
      if (validatedOrder instanceof Err) {
        validatedOrder = idx + 1;
        warning(
          `kwinconfig: layout order for ${layoutClass.id} is invalid, using default value ${validatedOrder}`,
        );
      }
      sortedLayouts.push({
        order: validatedOrder as number,
        layoutClass: layoutClass,
        isCapacity: isCapacity,
      });
    }
    sortedLayouts.sort((a, b) => a.order - b.order);
    if (sortedLayouts.length === 0) {
      sortedLayouts.push({
        order: 1,
        layoutClass: TileLayout,
        isCapacity: false,
      });
    }
    return sortedLayouts;
  }
  private static getLayoutOrder(sortedLayouts: ISortedLayouts[]): string[] {
    let layoutOrder: string[] = [];
    sortedLayouts.forEach(({ layoutClass }) => {
      layoutOrder.push(layoutClass.id);
    });
    return layoutOrder;
  }

  private static getLayoutFactories(sortedLayouts: ISortedLayouts[]): {
    factories: { [key: string]: () => ILayout };
    capacities: { [key: string]: number | null };
  } {
    let layoutFactories: { [key: string]: () => ILayout } = {};
    let layoutFactoryCapacities: { [key: string]: number | null } = {};
    for (const { layoutClass, isCapacity } of sortedLayouts) {
      if (isCapacity) {
        const capacityConfigKey = `${unCapitalize(layoutClass.id)}Capacity`;
        if (!isValidConfigKey(capacityConfigKey)) {
          warning(
            `kwinconfig: unrecognized config key "${capacityConfigKey}" for layout ${layoutClass.id}, skipping capacity config`,
          );
          layoutFactories[layoutClass.id] = () => new layoutClass(null);
          layoutFactoryCapacities[layoutClass.id] = null;
          continue;
        }
        let capacity = validateNumber(
          readConfig(capacityConfigKey, 99),
          0,
          99,
        );
        if (capacity instanceof Err) {
          warning(
            `kwinconfig: layout capacity for ${layoutClass.id} is invalid: ${capacity}`,
          );
          layoutFactories[layoutClass.id] = () => new layoutClass(null);
          layoutFactoryCapacities[layoutClass.id] = null;
        } else if (capacity === 0 || capacity > 98) {
          layoutFactories[layoutClass.id] = () => new layoutClass(null);
          layoutFactoryCapacities[layoutClass.id] = null;
        } else {
          layoutFactories[layoutClass.id] = () => new layoutClass(capacity);
          layoutFactoryCapacities[layoutClass.id] = capacity;
        }
      } else {
        layoutFactories[layoutClass.id] = () => new layoutClass();
        layoutFactoryCapacities[layoutClass.id] = null;
      }
    }
    return { factories: layoutFactories, capacities: layoutFactoryCapacities };
  }

  /** Stable representation of every effective value used by Krohnkite. */
  public signature(): string {
    const serializable: { [key: string]: any } = {};
    for (const key of Object.keys(this).sort()) {
      if (key !== "layoutFactories") serializable[key] = (this as any)[key];
    }
    return JSON.stringify(serializable);
  }

  public equals(other: KWinConfig): boolean {
    return this.signature() === other.signature();
  }

  /** Build the logger only when this configuration becomes active. */
  public createLogger(): ILogModules | undefined {
    if (!this.loggingConfig.enabled) return undefined;

    // Logging normalizes exclusion markers in-place, so keep the immutable
    // configuration snapshot used by equals() isolated from those mutations.
    const parts: [LogPartition, string[]][] = this.loggingConfig.parts.map(
      ([partition, modules]) => [partition, [...modules]],
    );
    return new Logging(parts, [...this.loggingConfig.filters]);
  }

  public toString(): string {
    return "Config(" + JSON.stringify(this, undefined, 2) + ")";
  }
}

// /* HACK: save casting */
var KWINCONFIG: KWinConfig;
