import test from "node:test";
import assert from "node:assert/strict";
import { createProgressTrack } from "../js/ProgressBar.js";

function fakeDocument() {
  return {
    createElement(tagName) {
      return {
        tagName,
        className: "",
        attributes: {},
        children: [],
        style: {},
        append(...children) { this.children.push(...children); },
        setAttribute(name, value) { this.attributes[name] = value; }
      };
    }
  };
}

test("progress tracks expose the derived percentage and completion text", () => {
  const track = createProgressTrack({
    ownerDocument: fakeDocument(),
    completed: 8,
    total: 12,
    percent: 67,
    className: "compact-progress"
  });

  assert.equal(track.className, "delivery-progress-track compact-progress");
  assert.equal(track.attributes.role, "progressbar");
  assert.equal(track.attributes["aria-valuenow"], "67");
  assert.equal(track.attributes["aria-valuetext"], "8 de 12 concluídas");
  assert.equal(track.children[0].style.width, "67%");
});
