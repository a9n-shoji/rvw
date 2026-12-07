import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";

function openDatabase(): { database: RvwDatabase; filePath: string } {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-integer-"));
  const filePath = path.join(directory, "review.db");
  return {
    filePath,
    database: new RvwDatabase({ filePath, migrationsDirectory: "./migrations" }),
  };
}

describe("stored integers", () => {
  it("reads the revision counters the database writes", () => {
    const { database } = openDatabase();
    expect(database.getChangeSequence()).toBe(0);
    expect(database.incrementChangeSequence()).toBe(1);
    expect(database.getRevisionSnapshot().changeSequence).toBe(1);
    database.close();
  });

  it("rejects a revision counter that is not a safe integer", () => {
    const { database, filePath } = openDatabase();
    database.close();
    const raw = new DatabaseSync(filePath);
    raw.prepare("UPDATE app_meta SET value = ? WHERE key = 'change_sequence'").run("1e2");
    raw.close();
    const reopened = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(() => reopened.getChangeSequence()).toThrow(
      expect.objectContaining({ code: "DATABASE_ERROR" }),
    );
    reopened.close();
  });
});
