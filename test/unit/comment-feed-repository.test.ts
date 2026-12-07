import { describe, expect, it } from "vitest";
import { repositoryFilterOptions } from "../../src/web/app/CommentFeedScreen.js";

describe("repository filter options", () => {
  it("keeps the first spelling of one repository and leaves other repositories", () => {
    expect(
      repositoryFilterOptions([
        { owner: "Acme", repository: "Repo" },
        { owner: "acme", repository: "repo" },
        { owner: "Other", repository: "Lib" },
      ]),
    ).toEqual(["Acme/Repo", "Other/Lib"]);
  });
});
