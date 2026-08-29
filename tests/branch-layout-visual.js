import { ProjectGraph } from "../js/ProjectGraph.js";

const response = await fetch("../data/project-graph.json");
const data = await response.json();
const graph = new ProjectGraph({ container: document.querySelector("#project-graph"), data }).render();
graph.viewportController.setTransform(-144, -190, .8);
window.projectGraph = graph;
