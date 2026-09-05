import test from "node:test";
import assert from "node:assert/strict";
import { graphCapabilities } from "../js/AccessCapabilities.js";

test("stakeholders can edit Taste phases without receiving full graph editing", () => {
  assert.deepEqual(graphCapabilities({
    session: { user: { systemRole: "user" } },
    client: { role: "viewer" },
    project: { role: "stakeholder" }
  }), { editable: false, tastePhaseEditable: true, tasteReviewable: true });
});

test("viewers remain read-only while editors keep complete graph access", () => {
  assert.deepEqual(graphCapabilities({
    session: { user: { systemRole: "user" } },
    client: { role: "viewer" },
    project: { role: "viewer" }
  }), { editable: false, tastePhaseEditable: false, tasteReviewable: false });
  assert.deepEqual(graphCapabilities({
    session: { user: { systemRole: "user" } },
    client: { role: "member" },
    project: { role: "editor" }
  }), { editable: true, tastePhaseEditable: true, tasteReviewable: true });
});
