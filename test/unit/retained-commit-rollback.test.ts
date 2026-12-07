import { describe, expect, it } from "vitest";
import { retainedCommitCleanupFailure } from "../../src/application/rvw-service.js";
import { RvwError } from "../../src/shared/errors.js";

describe("retained commit rollback", () => {
  it("keeps the write failure when deleting the new commit ref also fails", () => {
    const write = new RvwError("DATABASE_ERROR", "commentを保存できません。");
    const cleanup = new RvwError("PROCESS_FAILED", "update-ref failed");
    const error = retainedCommitCleanupFailure("comment", write, cleanup);

    expect(error).toMatchObject({
      code: "LOCAL_STATE_INCONSISTENT",
      message: "commentの書き込み失敗後にGit refを復元できませんでした。",
      cause: cleanup,
    });
    expect(error.toJSON()).toMatchObject({
      details: {
        write: write.toJSON(),
        cleanup: cleanup.toJSON(),
      },
    });
  });
});
