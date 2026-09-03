import test from "node:test";
import assert from "node:assert/strict";
import { breadcrumbActivityId, isActivityEntrypoint } from "../js/ActivityDetailView.js";

test("Master Graph breadcrumb resolves to the project root", () => {
  assert.equal(breadcrumbActivityId({ dataset: { action: "breadcrumb" } }), null);
});

test("activity breadcrumbs resolve to their own activity", () => {
  assert.equal(breadcrumbActivityId({ dataset: { action: "breadcrumb", activityId: "sequence-4" } }), "sequence-4");
});

test("activity and task entrypoints navigate back", () => {
  assert.equal(isActivityEntrypoint({ type: "master", subtitle: "ACTIVITY ENTRYPOINT" }), true);
  assert.equal(isActivityEntrypoint({ type: "master", subtitle: "TASK ENTRYPOINT" }), true);
});

test("ordinary master nodes do not navigate back", () => {
  assert.equal(isActivityEntrypoint({ type: "master", subtitle: "Reference node" }), false);
  assert.equal(isActivityEntrypoint({ type: "task", subtitle: "ACTIVITY ENTRYPOINT" }), false);
});
