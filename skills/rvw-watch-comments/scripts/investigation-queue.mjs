import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { runRvw, successfulJson } from "./rvw-command.mjs";
import {
  createInvestigation,
  discardInvestigation,
  investigationKey,
  readOutcome,
} from "./investigation.mjs";

// Only the driver knows which file and snapshot belong to a live lease. Never take
// routing, status-post IDs, permissions or revision checks from a worker's result.
function snapshot(batch) {
  if (batch.lane !== "investigate" || batch.operations.length !== 1 || batch.writeKey != null)
    return null;
  const [{ commentRef, thread, statusPostId, statusUpdatedAt }] = batch.operations;
  if (!statusPostId || !statusUpdatedAt || !batch.events.length) return null;
  const contextHash = thread.investigationContext;
  if (typeof contextHash !== "string" || !/^[a-f0-9]{64}$/.test(contextHash)) return null;
  const triggers = [];
  for (const event of batch.events) {
    const post = thread.comment.posts.find((post) => post.id === event.postId);
    if (event.commentRef !== commentRef || event.allowChanges || post?.allowChanges !== false)
      return null;
    triggers.push({ postId: post.id, updatedAt: post.updatedAt });
  }
  return {
    pullRequest: batch.pullRequest,
    commentRef,
    statusPostId,
    expectedInvestigation: {
      headOid: thread.latestHeadOid,
      contextHash,
      statusUpdatedAt,
      triggers,
    },
  };
}

// The previous worker saw exactly this history, followed by its own answer.
// Omit bodies and source from the in-memory routing cache.
function history(posts) {
  return createHash("sha256")
    .update(JSON.stringify(posts.map((p) => [p.id, p.updatedAt])))
    .digest("hex");
}

export function investigationQueue(state, capacity, write, finish) {
  const recent = new Map();
  const pending = new Map();
  let submittedAtStop;

  function offer(batch) {
    const original = snapshot(batch);
    if (!original) return batch;
    let handoff;
    try {
      handoff = createInvestigation(state, batch);
    } catch {
      // No worker has been dispatched. Keep the full original envelope for manual delivery.
      return { ...batch, manualReason: "handoff-unavailable" };
    }
    const [{ commentRef, statusPostId, thread }] = batch.operations;
    const posts = thread.comment.posts.filter((p) => p.id !== statusPostId);
    const previous = recent.get(handoff.key);
    recent.delete(handoff.key);
    const last = posts.at(-1);
    let continuation;
    if (
      previous &&
      batch.events.length === 1 &&
      last?.id === batch.events[0].postId &&
      posts.at(-2)?.id === previous.statusPostId &&
      posts.at(-2).updatedAt === previous.updatedAt &&
      history(posts.slice(0, -2)) === previous.history
    ) {
      continuation = {
        previousLeaseId: previous.leaseId,
        ...(Buffer.byteLength(last.body) <= 2048 ? { question: last.body } : {}),
      };
    }
    const prior = history(posts);
    pending.set(batch.leaseId, { original, handoff, prior, expected: prior, count: posts.length });
    // Don't send the entire history and source through the parent model on each turn.
    return {
      ok: true,
      leaseId: batch.leaseId,
      batchId: batch.batchId,
      lane: batch.lane,
      pullRequest: batch.pullRequest,
      commentRef,
      statusPostId,
      investigation: { ...handoff, continuation },
    };
  }

  function remove(leaseId, handoff) {
    pending.delete(leaseId);
    try {
      discardInvestigation(handoff);
    } catch {
      write({ ok: false, type: "cleanup-failed", leaseId, requestPath: handoff.requestPath });
    }
  }

  // A later worker may have seen this lease's acknowledgement. Advance only
  // that exact version after a confirmed edit. Keep the worker's original
  // history for continuation, since it never saw the completed answer.
  function recordCompletion(entry, posts, updatedAt) {
    const { statusPostId, expectedInvestigation } = entry.original;
    const ack = posts.find((p) => p.id === statusPostId);
    if (!updatedAt || ack?.updatedAt !== expectedInvestigation.statusUpdatedAt) return;
    const siblings = [...pending.values()].filter(
      (other) => other.handoff.key === entry.handoff.key,
    );
    for (const next of siblings.slice(siblings.indexOf(entry) + 1)) {
      const prefix = posts.filter((p) => p.id !== next.original.statusPostId).slice(0, next.count);
      const index = prefix.indexOf(ack);
      if (index < 0 || history(prefix) !== next.expected) continue;
      prefix[index] = { id: statusPostId, updatedAt };
      next.expected = history(prefix);
    }
  }

  async function deliver(leaseId, entry) {
    if (submittedAtStop && !submittedAtStop.has(leaseId)) return;
    const { original, handoff, prior, count, expected } = entry;
    const { pullRequest, commentRef } = original;
    let reason = "invalid-result";
    try {
      const result = readOutcome(handoff);
      if (!result) return;
      const [answer] = result.outcomes;
      if (
        result.leaseId !== leaseId ||
        result.pullRequest !== pullRequest ||
        answer.commentRef !== commentRef
      )
        throw new Error("Mismatched investigation");
      reason = "context-changed";
      const fresh = await runRvw(["comment", "get", commentRef, "--json"]);
      if (
        !successfulJson(fresh) ||
        fresh.json.comment?.resolved !== false ||
        fresh.json.comment.ref !== commentRef ||
        fresh.json.pullRequest?.url !== pullRequest ||
        investigationKey(pullRequest, commentRef, fresh.json) !== handoff.key
      )
        throw new Error("Cannot confirm current thread");
      // Later questions have their own leases. Changes to the history used for
      // this answer require another look, even when the latest question is intact.
      const posts = fresh.json.comment.posts.filter((p) => p.id !== original.statusPostId);
      const hash = history(posts.slice(0, count));
      if (hash !== expected) throw new Error("Thread history changed");
      reason = "guarded-edit-failed";
      const { body, relatedCommitOid, references } = answer;
      const { updatedAt } = await finish(leaseId, {
        ...original,
        expectedInvestigation: { ...original.expectedInvestigation, history: { count, hash } },
        body,
        relatedCommitOid,
        references,
      });
      recordCompletion(entry, fresh.json.comment.posts, updatedAt);
      recent.delete(handoff.key);
      recent.set(handoff.key, {
        leaseId,
        statusPostId: original.statusPostId,
        updatedAt,
        history: prior,
      });
      if (recent.size > capacity) recent.delete(recent.keys().next().value);
      remove(leaseId, handoff);
      write({ ok: true, type: "investigation-completed", leaseId, commentRef });
    } catch (error) {
      if (error?.domain === "authority") throw error;
      // Hand ownership back explicitly. Never blindly retry a possibly committed edit.
      remove(leaseId, handoff);
      write({
        ok: false,
        type: "investigation-needs-review",
        leaseId,
        commentRef,
        statusPostId: original.statusPostId,
        reason,
      });
    }
  }

  return {
    offer,
    // Result files appear atomically. Finish only answers submitted before shutdown.
    stopIntake() {
      if (submittedAtStop) return;
      submittedAtStop = new Set();
      for (const [id, { handoff }] of pending) {
        if (existsSync(handoff.resultPath)) submittedAtStop.add(id);
      }
    },
    async drain(activeLeases) {
      // Serialize only delivery on the same thread. A second check must not
      // observe an earlier edit before its confirmed revision is recorded.
      const ready = new Map();
      for (const [leaseId, entry] of pending) {
        if (!activeLeases.includes(leaseId)) remove(leaseId, entry.handoff);
        else {
          const { commentRef } = entry.original;
          const previous = ready.get(commentRef) ?? Promise.resolve();
          ready.set(
            commentRef,
            previous.then(() => deliver(leaseId, entry)),
          );
        }
      }
      for (const result of await Promise.allSettled(ready.values())) {
        if (result.status === "rejected") throw result.reason;
      }
    },
    close() {
      for (const [leaseId, { handoff }] of pending) remove(leaseId, handoff);
    },
  };
}
