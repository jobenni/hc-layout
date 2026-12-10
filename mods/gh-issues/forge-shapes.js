// Repeated verbatim in gh-issues and benni-spaces (Herdr refuses imports between mods): change both
// together, with the other forge files (forge.js, git.js, github.js, azure-devops.js, forge-shapes.js).
//
// What a PR's forge answer says about its merge and its review threads, without herdr: tested by
// node --test against payloads captured from gh and Azure DevOps.

// mergeable: MERGEABLE, CONFLICTING or UNKNOWN; mergeStateStatus: DIRTY means the merge commit
// cannot be created. GitHub answers UNKNOWN until it has computed the merge, as right after a push.
export function githubMergeState(mergeable, mergeStateStatus) {
  if (mergeable === "CONFLICTING" || mergeStateStatus === "DIRTY") return "conflicting";
  if (mergeable === "MERGEABLE") return "clean";
  return "unknown";
}

// The answer of the reviewThreads query (github.js): the unresolved threads still on current code.
export function githubThreads(graphql) {
  const nodes = graphql?.data?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
  return nodes.filter((thread) => !thread.isResolved && !thread.isOutdated).map((thread) => {
    const first = thread.comments?.nodes?.[0];
    return { id: thread.id, path: thread.path ?? null, body: first?.body ?? "", url: first?.url ?? null };
  });
}

// mergeStatus (Azure DevOps REST 7.1, PullRequestAsyncStatus): conflicts, succeeded, or queued, notSet,
// failure and rejectedByPolicy, which say nothing about conflicts.
export function adoMergeState(mergeStatus) {
  if (mergeStatus === "conflicts") return "conflicting";
  if (mergeStatus === "succeeded") return "clean";
  return "unknown";
}

const OPEN_THREAD_STATUSES = new Set(["active", "pending"]);

// The answer of <repoApi>/pullRequests/<id>/threads: system threads carry no status, a deleted
// thread keeps "active", and its payload has no web link, so each thread points at the PR page.
export function adoThreads(json, prUrl) {
  return (json?.value ?? []).filter((thread) => {
    const first = thread.comments?.[0];
    return OPEN_THREAD_STATUSES.has(thread.status) && !thread.isDeleted && first && !first.isDeleted && first.commentType !== "system";
  }).map((thread) => ({
    id: String(thread.id),
    path: thread.threadContext?.filePath?.replace(/^\//, "") || null,
    body: thread.comments[0].content ?? "",
    url: prUrl,
  }));
}
