CREATE UNIQUE INDEX pull_requests_github_identity
  ON pull_requests(host, lower(owner), lower(repository), number);
