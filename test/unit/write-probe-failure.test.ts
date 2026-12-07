import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";

describe("database write probe", () => {
  it("keeps the SQLite failure when the probe cannot write", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-write-probe-"));
    const database = new RvwDatabase({
      filePath: path.join(directory, "rvw.db"),
      migrationsDirectory: "./migrations",
    });
    database.close();

    const probe = database.writeProbe();

    expect(probe.ok).toBe(false);
    if (probe.ok) return;
    expect(probe.error).toMatchObject({
      code: "DATABASE_ERROR",
      message: "databaseへの実書き込み試験に失敗しました。",
    });
    const details = probe.error.details as {
      databasePath?: unknown;
      database?: { message?: unknown };
    };
    expect(details.databasePath).toBe(database.filePath);
    expect(details.database?.message).toBe("database is not open");
  });
});
