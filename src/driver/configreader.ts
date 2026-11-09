/*
    SPDX-FileCopyrightText: 2026 Krohnkite contributors

    SPDX-License-Identifier: MIT
*/

/**
 * Single entry point for reading Krohnkite settings from KWin's KConfig cache.
 *
 * Keeping every read behind this function lets the live configuration channel
 * substitute values without editing the call sites in `kwinconfig.ts`. The
 * function itself is intentionally behaviour-preserving: without an active
 * override it reads exactly what `KWIN.readConfig` reads.
 */
function readConfig<T>(key: keyof typeof ConfigVariables, fallback: T): T {
  return KWIN.readConfig(key, fallback);
}
