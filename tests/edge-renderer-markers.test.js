import test from "node:test";
import assert from "node:assert/strict";
import { EdgeRenderer } from "../js/EdgeRenderer.js";

function svgElement(ownerDocument = null) {
  const classes = new Set();
  return {
    ownerDocument,
    children: [],
    attributes: {},
    dataset: {},
    classList: {
      add(...names) { names.forEach((name) => classes.add(name)); },
      toggle(name, force) { if (force) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    },
    append(...children) { this.children.push(...children); },
    setAttribute(name, value) { this.attributes[name] = value; },
    remove() { this.removed = true; }
  };
}

function svgRoot() {
  const ownerDocument = {
    createElementNS() { return svgElement(ownerDocument); }
  };
  return svgElement(ownerDocument);
}

test("each graph renderer owns unique SVG arrow markers", () => {
  const homeSvg = svgRoot();
  const detailSvg = svgRoot();
  const homeRenderer = new EdgeRenderer(homeSvg);
  const detailRenderer = new EdgeRenderer(detailSvg);

  assert.notEqual(homeRenderer.markerUrl("dependency"), detailRenderer.markerUrl("dependency"));
  assert.equal(homeSvg.children[0].children[0].id, homeRenderer.markerUrl("dependency").slice(5, -1));
  assert.equal(detailSvg.children[0].children[0].id, detailRenderer.markerUrl("dependency").slice(5, -1));
});

test("edges expose a wide selectable hit target with synchronized state", () => {
  const svg = svgRoot();
  const renderer = new EdgeRenderer(svg);
  const nodes = [
    { id: "source", type: "task", label: "Source", position: { x: 100, y: 100 } },
    { id: "target", type: "taste", label: "Target", position: { x: 300, y: 100 } }
  ];
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency" }], nodes);

  const path = renderer.paths.get("edge-source-target");
  const hitPath = renderer.hitPaths.get("edge-source-target");
  assert(path);
  assert(hitPath);
  assert.equal(hitPath.attributes.tabindex, "0");
  assert.equal(hitPath.attributes.role, "button");
  assert.equal(hitPath.attributes["aria-label"], "Conexão de Source para Target");

  const automaticPath = path.attributes.d;
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency", routeOffset: { x: 0, y: 0 } }], nodes);
  assert.equal(path.attributes.d, automaticPath);
  renderer.render([{ id: "edge-source-target", source: "source", target: "target", type: "dependency", routeOffset: { x: 35, y: 48 } }], nodes);
  assert.notEqual(path.attributes.d, automaticPath);
  assert.equal(hitPath.attributes.d, path.attributes.d);

  renderer.setSelection(new Set(), new Set(["edge-source-target"]), "edge-source-target");
  assert.equal(path.classList.contains("is-selected"), true);
  assert.equal(hitPath.attributes["aria-pressed"], "true");

  renderer.setVisibility(new Set());
  assert.equal(path.hidden, true);
  assert.equal(hitPath.hidden, true);
});
