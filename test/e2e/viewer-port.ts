import { DEFAULT_VIEWER_PORT } from "../../src/shared/constants.ts";

const MAX_PORT = 65_535;
const CANONICAL_PORT = /^(?:0|[1-9]\d*)$/;

function parsePort(raw: string, name: string): number {
  const match = CANONICAL_PORT.exec(raw);
  // `$` can stop before one trailing line terminator, and `Number` would trim it.
  if (match?.[0] !== raw) {
    throw new Error(`${name} must be an integer from 0 to 65535.`);
  }
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port > MAX_PORT) {
    throw new Error(`${name} must be an integer from 0 to 65535.`);
  }
  return port;
}

/**
 * Port for the contract e2e server.
 * `undefined` is the product default and does not read the environment.
 */
export function resolveE2eViewerPort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_VIEWER_PORT;
  return parsePort(raw, "RVW_E2E_PORT");
}

/**
 * Port for the realistic e2e server.
 * An unset override is the contract port plus one and does not read the environment.
 */
export function resolveRealisticE2ePort(raw: string | undefined, base: number): number {
  if (raw === undefined) {
    if (base >= MAX_PORT) {
      throw new Error("RVW_REALISTIC_E2E_PORT is required when the contract port is 65535.");
    }
    return base + 1;
  }
  return parsePort(raw, "RVW_REALISTIC_E2E_PORT");
}
