// GitHub's timeline events, in the words the timeline shows after the author's name.

import { REACTIONS, personOf, reactionsOf } from "./github.js";

const named = (subject) => personOf(subject)?.name ?? "quelqu'un";
const label = ({ label: { name } }) => name;

const EVENTS = {
  ClosedEvent: ["CLOSED_EVENT", "stateReason closable { __typename }", ({ stateReason, closable }) => (closable.__typename === "Issue" && { COMPLETED: "a fermé comme terminée", NOT_PLANNED: "a fermé comme non prévue", DUPLICATE: "a fermé comme doublon" }[stateReason]) || "a fermé"],
  ReopenedEvent: ["REOPENED_EVENT", "", () => "a rouvert"],
  LabeledEvent: ["LABELED_EVENT", "label { name }", (event) => `a ajouté l'étiquette ${label(event)}`],
  UnlabeledEvent: ["UNLABELED_EVENT", "label { name }", (event) => `a retiré l'étiquette ${label(event)}`],
  AssignedEvent: ["ASSIGNED_EVENT", "assignee { ...Actor }", ({ assignee }) => `a assigné ${named(assignee)}`],
  UnassignedEvent: ["UNASSIGNED_EVENT", "assignee { ...Actor }", ({ assignee }) => `a retiré l'assignation de ${named(assignee)}`],
  RenamedTitleEvent: ["RENAMED_TITLE_EVENT", "previousTitle currentTitle", ({ previousTitle, currentTitle }) => `a renommé « ${previousTitle} » en « ${currentTitle} »`],
  CrossReferencedEvent: ["CROSS_REFERENCED_EVENT", "source { __typename ... on PullRequest { number title } ... on Issue { number title } }", ({ source }) => `a cité depuis ${source.__typename === "Issue" ? "l'issue" : "la pull request"} #${source.number} « ${source.title} »`],
};

const PULL_REQUEST_EVENTS = {
  MergedEvent: ["MERGED_EVENT", "mergeRefName", ({ mergeRefName }) => `a fusionné dans ${mergeRefName}`],
  ReadyForReviewEvent: ["READY_FOR_REVIEW_EVENT", "", () => "a marqué la pull request prête pour la revue"],
  ConvertToDraftEvent: ["CONVERT_TO_DRAFT_EVENT", "", () => "a repassé la pull request en brouillon"],
  ReviewRequestedEvent: ["REVIEW_REQUESTED_EVENT", "requestedReviewer { ...Actor ... on Team { __typename slug name } }", ({ requestedReviewer }) => `a demandé la revue de ${named(requestedReviewer)}`],
  ReviewRequestRemovedEvent: ["REVIEW_REQUEST_REMOVED_EVENT", "requestedReviewer { ...Actor ... on Team { __typename slug name } }", ({ requestedReviewer }) => `a retiré la demande de revue à ${named(requestedReviewer)}`],
  HeadRefForcePushedEvent: ["HEAD_REF_FORCE_PUSHED_EVENT", "beforeCommit { abbreviatedOid } afterCommit { abbreviatedOid }", ({ beforeCommit, afterCommit }) => `a réécrit la branche (${beforeCommit?.abbreviatedOid ?? "?"} → ${afterCommit?.abbreviatedOid ?? "?"})`],
  HeadRefDeletedEvent: ["HEAD_REF_DELETED_EVENT", "headRefName", ({ headRefName }) => `a supprimé la branche ${headRefName}`],
  HeadRefRestoredEvent: ["HEAD_REF_RESTORED_EVENT", "", () => "a restauré la branche"],
  BaseRefChangedEvent: ["BASE_REF_CHANGED_EVENT", "previousRefName currentRefName", ({ previousRefName, currentRefName }) => `a changé la base de ${previousRefName} à ${currentRefName}`],
  AutoMergeEnabledEvent: ["AUTO_MERGE_ENABLED_EVENT", "", () => "a activé la fusion automatique"],
  AutoMergeDisabledEvent: ["AUTO_MERGE_DISABLED_EVENT", "", () => "a désactivé la fusion automatique"],
  AddedToMergeQueueEvent: ["ADDED_TO_MERGE_QUEUE_EVENT", "", () => "a ajouté la pull request à la file de fusion"],
  RemovedFromMergeQueueEvent: ["REMOVED_FROM_MERGE_QUEUE_EVENT", "", () => "a retiré la pull request de la file de fusion"],
};

const selection = (events) => Object.entries(events).map(([type, [, fields]]) => `... on ${type} { id createdAt actor { ...Actor } ${fields} }`).join("\n");
const itemTypes = (events) => Object.values(events).map(([itemType]) => itemType).join(" ");

const ALL = { ...EVENTS, ...PULL_REQUEST_EVENTS };
const COMMENT = `... on IssueComment { id databaseId body createdAt lastEditedAt url viewerCanUpdate author { ...Actor } ${REACTIONS} }`;

export const ISSUE_TIMELINE = `timelineItems(last: 100, itemTypes: [ISSUE_COMMENT ${itemTypes(EVENTS)}]) {
  pageInfo { hasPreviousPage } nodes { __typename ${COMMENT} ${selection(EVENTS)} } }`;

export const PULL_REQUEST_TIMELINE = `timelineItems(last: 100, itemTypes: [ISSUE_COMMENT PULL_REQUEST_REVIEW PULL_REQUEST_COMMIT ${itemTypes(ALL)}]) {
  pageInfo { hasPreviousPage } nodes { __typename ${COMMENT}
    ... on PullRequestReview { id body state submittedAt url viewerCanUpdate author { ...Actor } ${REACTIONS} comments(first: 100) { nodes { id } } }
    ... on PullRequestCommit { id url commit { oid messageHeadline committedDate author { name user { ...Actor } } } }
    ${selection(ALL)} } }`;

const VERDICTS = { APPROVED: "approve", CHANGES_REQUESTED: "request-changes", COMMENTED: "comment", DISMISSED: "dismissed" };

const canReactAndEdit = (node) => ({ reactions: reactionsOf(node), canEdit: node.viewerCanUpdate === true });

/** `threadOfComment`: which review thread a review comment belongs to, by comment id. */
export function timelineEntry(node, threadOfComment = new Map()) {
  const { __typename: type, id } = node;
  if (type === "IssueComment") return { id, at: node.createdAt, author: personOf(node.author), kind: "comment", body: node.body, editedAt: node.lastEditedAt, url: node.url, thread: null, ...canReactAndEdit(node) };
  if (type === "PullRequestReview") {
    if (!node.submittedAt) return null;
    const threads = [...new Set(node.comments.nodes.map((comment) => threadOfComment.get(comment.id)).filter(Boolean))];
    // A reply in a review thread makes an empty review of its own: the thread already shows it.
    if (node.state === "COMMENTED" && !node.body && threads.length === 0) return null;
    return { id, at: node.submittedAt, author: personOf(node.author), kind: "review", verdict: VERDICTS[node.state] ?? "comment", body: node.body, url: node.url, threads, ...canReactAndEdit(node) };
  }
  if (type === "PullRequestCommit") {
    const { oid, messageHeadline, committedDate, author } = node.commit;
    return { id, at: committedDate, author: author?.user ? personOf(author.user) : author?.name ? { id: author.name, login: author.name, name: author.name, avatarUrl: null, kind: "person" } : null, kind: "commit", sha: oid, title: messageHeadline, url: node.url };
  }
  const event = ALL[type];
  return event ? { id, at: node.createdAt, author: personOf(node.actor), kind: "event", event: event[0].toLowerCase().replace(/_event$/, ""), text: event[2](node) } : null;
}
