import { RvwDatabase, type DatabaseOptions } from "../infrastructure/db/database.js";
import { GitClient } from "../infrastructure/git/git-client.js";
import { GitHubClient, type GitHubPort } from "../infrastructure/github/github-client.js";
import { runProcess } from "../infrastructure/process/run-process.js";
import { RvwService } from "./rvw-service.js";

export interface Runtime {
  database: RvwDatabase;
  git: GitClient;
  github: GitHubPort;
  service: RvwService;
  close(): void;
}

export function createRuntime(
  options: {
    database?: DatabaseOptions;
    github?: GitHubPort;
    git?: GitClient;
    /** Aborts in-flight git and gh when the runtime is asked to stop. */
    signal?: AbortSignal;
  } = {},
): Runtime {
  const database = new RvwDatabase(options.database);
  const git = options.git ?? new GitClient(options.signal);
  const github = options.github ?? new GitHubClient(runProcess, options.signal);
  const service = new RvwService(database, git, github);
  return {
    database,
    git,
    github,
    service,
    close: () => {
      service.close();
      database.close();
    },
  };
}
