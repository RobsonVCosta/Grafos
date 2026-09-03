import { createAppHeader } from "../js/AppHeader.js";
import { ScheduleView } from "../js/schedule/ScheduleView.js";

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const root = document.querySelector("#project-graph");
const result = document.querySelector("#schedule-test-result");

try {
  const response = await fetch("../data/schedule.json");
  const data = await response.json();
  const application = document.createElement("div");
  application.className = "graph-application";
  const header = createAppHeader({ ownerDocument: document, projectName: "Pocket Heroes", activeItem: "Schedule" });
  const route = document.createElement("div");
  route.className = "graph-route graph-route--schedule";
  application.append(header, route);
  root.append(application);
  const schedule = new ScheduleView({ container: route, data }).render();
  window.schedule = schedule;
  assert(route.querySelectorAll(".schedule-task").length === 12, "DAY did not render 12 tasks");
  assert(route.querySelectorAll(".schedule-dependency").length > 0, "DAY dependencies are missing");
  assert(route.querySelectorAll(".schedule-avatar[src]").length > 0, "DAY avatars are missing");
  document.documentElement.dataset.testResult = "passed";
  result.textContent = "PASS · schedule day render";
} catch (error) {
  document.documentElement.dataset.testResult = "failed";
  result.hidden = false;
  result.textContent = `FAIL · ${error.message}`;
  console.error(error);
}
