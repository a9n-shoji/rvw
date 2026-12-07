import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";
import { RvwError } from "../../src/shared/errors.js";

describe("database migration failures", () => {
  it("keeps the SQL failure when a migration does not apply", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-migration-sql-"));
    const migrationsDirectory = path.join(directory, "migrations");
    mkdirSync(migrationsDirectory);
    writeFileSync(path.join(migrationsDirectory, "001_broken.sql"), "NOT VALID SQL;");

    let thrown: unknown;
    try {
      new RvwDatabase({ filePath: ":memory:", migrationsDirectory });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(RvwError);
    if (!(thrown instanceof RvwError)) return;
    expect(thrown.code).toBe("DATABASE_ERROR");
    expect(thrown.message).toBe("DB migration 001_broken.sql に失敗しました。");
    const details = thrown.details as { database?: { message?: unknown } };
    expect(details.database?.message).toBe('near "NOT": syntax error');
  });
});
