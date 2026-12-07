import { DEFAULT_VIEWER_PORT } from "../../src/shared/constants.ts";

const MAX_PORT = 65_535;

function parsePort(raw: string, name: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${name} must be an integer from 0 to 65535.`);
  }
  const port = Number(raw);
  if (!Number.isSafeInteger(port) || port > MAX_PORT) {
    throw new Error(`${name} must be an integer from 0 to 65535.`);
  }
  return port;
}

/** Port for the contract e2e server. An unset override is the product default. */
export function resolveE2eViewerPort(raw: string | undefined = process.env.RVW_E2E_PORT): number {
  if (raw === undefined) return DEFAULT_VIEWER_PORT;
  return parsePort(raw, "RVW_E2E_PORT");
}

/** Port for the realistic e2e server. Unset means the contract port plus one. */
export function resolveRealisticE2ePort(
  raw: string | undefined = process.env.RVW_REALISTIC_E2E_PORT,
  base = resolveE2eViewerPort(),
): number {
  if (raw === undefined) {
    if (base >= MAX_PORT) {
      throw new Error("RVW_REALISTIC_E2E_PORT is required when the contract port is 65535.");
    }
    return base + 1;
  }
  return parsePort(raw, "RVW_REALISTIC_E2E_PORT");
}
