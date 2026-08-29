import { iconElement } from "./icons.js";
import { createProgressTrack } from "./ProgressBar.js";

const STATUS_BADGES = {
  todo: "TO DO",
  done: "DONE",
  inProgress: "IN PROGRESS",
  blocked: "BLOCKED",
  cancelled: "CANCELLED"
};

export function createTaskActivityPanel({ ownerDocument = document, task, detail }) {
  const element = (tag, className = "", text = null) => {
    const node = ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (text, className, action = null) => {
    const node = element("button", className, text);
    node.type = "button";
    if (action) node.dataset.action = action;
    return node;
  };
  const avatar = (name) => {
    const initials = String(name || "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join("");
    const node = element("span", "person-avatar task-panel__avatar", initials);
    node.setAttribute("aria-label", name);
    return node;
  };
  const iconButton = (iconName, label, action) => {
    const node = button("", "activity-icon-button", action);
    node.setAttribute("aria-label", label);
    node.append(iconElement(iconName, "", ownerDocument));
    return node;
  };
  const progress = Number.isFinite(task.progress) ? Math.min(100, Math.max(0, task.progress)) : task.status === "done" ? 100 : 0;
  const tone = task.status === "blocked" ? "blocked" : progress >= 80 ? "healthy" : progress > 0 ? "warning" : "idle";

  const panel = element("aside", "activity-panel task-activity-panel");
  panel.dataset.taskId = task.id;
  panel.setAttribute("aria-label", `Detalhes da atividade ${task.label}`);

  const identity = element("header", "task-panel__identity");
  const statusDot = element("span", "task-panel__status-dot");
  statusDot.dataset.status = task.status;
  const name = element("div", "task-panel__name");
  const titleRow = element("div", "task-panel__title-row");
  titleRow.append(element("h2", "", task.label), element("span", `task-status-badge task-status-badge--${task.status}`, STATUS_BADGES[task.status] || String(task.status).toUpperCase()));
  name.append(titleRow, element("p", "", `${detail.discipline} activity`));
  identity.append(statusDot, name, iconButton("more", "Mais ações", "task-menu"), iconButton("close", "Recolher painel lateral", "close-panel"));

  const assigned = element("section", "task-panel__section task-panel__assigned");
  assigned.append(element("h3", "", "Assigned to"));
  const assignedRow = element("div", "task-panel__assigned-row");
  const assignedInfo = element("div", "task-panel__assigned-info");
  assignedInfo.append(element("strong", "", detail.assignee.name), element("span", "", detail.assignee.role));
  assignedRow.append(avatar(detail.assignee.name), assignedInfo, element("time", "", detail.dueDate));
  assigned.append(assignedRow);

  const progressSection = element("section", "task-panel__section task-panel__progress");
  progressSection.dataset.tone = tone;
  progressSection.append(element("h3", "", "Progress"));
  const progressHeadline = element("div", "task-panel__progress-value");
  progressHeadline.append(element("strong", "", `${progress}%`), ownerDocument.createTextNode(" completed"));
  progressSection.append(progressHeadline, createProgressTrack({ ownerDocument, completed: progress, total: 100, percent: progress, ariaValueText: `${progress}% concluído` }));

  const description = element("section", "task-panel__section task-panel__description");
  description.append(element("h3", "", "Description"), element("p", "", detail.description));

  const metadata = element("dl", "task-panel__metadata");
  [["Priority", detail.priority], ["Estimate", detail.estimate], ["Discipline", detail.discipline]].forEach(([label, value]) => {
    const item = element("div", "task-panel__metadata-item");
    item.dataset.field = label.toLowerCase();
    if (label === "Priority") item.dataset.value = String(value).toLowerCase();
    item.append(element("dt", "", label), element("dd", "", value));
    metadata.append(item);
  });

  const evidence = element("section", "task-panel__section task-panel__evidence");
  const evidenceHeader = element("div", "task-panel__section-header");
  const addEvidence = button("Add evidence", "activity-link task-panel__add-evidence", "task-add-evidence");
  addEvidence.prepend(iconElement("plus", "", ownerDocument));
  evidenceHeader.append(element("h3", "", "Work evidence"), addEvidence);
  evidence.append(evidenceHeader);
  const evidenceInput = element("input", "task-panel__evidence-input");
  evidenceInput.type = "file";
  evidenceInput.multiple = true;
  evidenceInput.hidden = true;
  evidence.append(evidenceInput);
  const evidenceList = element("div", "task-evidence-list");
  if (!detail.evidence.length) evidenceList.append(element("p", "task-panel__empty", "No evidence added yet."));
  detail.evidence.forEach((item) => {
    const row = button("", "task-evidence-row", "task-open-evidence-item");
    row.dataset.evidenceId = item.id;
    const type = element("span", `task-evidence-row__type task-evidence-row__type--${item.type || "file"}`, item.format || "FILE");
    const title = element("strong", "", item.title);
    const meta = element("span", "", [item.format, item.size].filter(Boolean).join(" · "));
    row.append(type, title, meta, element("time", "", item.date || "—"), iconElement("more", "", ownerDocument));
    evidenceList.append(row);
  });
  evidence.append(evidenceList);

  const comments = ownerDocument.createElement("details");
  comments.className = "task-panel__accordion";
  comments.open = true;
  const commentsSummary = ownerDocument.createElement("summary");
  commentsSummary.append(element("span", "", "Comments"), element("span", "task-panel__accordion-count", String(detail.comments.length)), iconElement("chevron", "", ownerDocument));
  const commentsBody = element("div", "task-panel__comments");
  if (!detail.comments.length) commentsBody.append(element("p", "task-panel__empty", "No comments yet."));
  detail.comments.forEach((comment) => {
    const row = element("article", "task-comment");
    const body = element("div", "task-comment__body");
    const header = element("p", "task-comment__meta");
    header.append(element("strong", "", comment.author), ownerDocument.createTextNode(` ${comment.time || ""}`));
    body.append(header, element("p", "task-comment__text", comment.text));
    row.append(avatar(comment.author), body);
    commentsBody.append(row);
  });
  const commentForm = element("form", "task-comment-form");
  commentForm.dataset.action = "task-add-comment";
  const commentInput = element("input", "task-comment-form__input");
  commentInput.name = "comment";
  commentInput.placeholder = "Add comment...";
  commentInput.setAttribute("aria-label", "Adicionar comentário");
  const commentSubmit = button("Send", "task-comment-form__submit");
  commentSubmit.type = "submit";
  commentForm.append(commentInput, commentSubmit);
  commentsBody.append(commentForm);
  comments.append(commentsSummary, commentsBody);

  const activity = ownerDocument.createElement("details");
  activity.className = "task-panel__accordion";
  activity.open = true;
  const activitySummary = ownerDocument.createElement("summary");
  activitySummary.append(ownerDocument.createTextNode("Activity"), iconElement("chevron", "", ownerDocument));
  const log = element("div", "task-panel__log");
  if (!detail.activityLog.length) log.append(element("p", "task-panel__empty", "No activity recorded yet."));
  detail.activityLog.forEach((entry) => {
    const row = element("div", "task-activity-row");
    const copy = element("p", "");
    copy.append(element("strong", "", entry.actor), ownerDocument.createTextNode(` ${entry.action}`));
    row.append(avatar(entry.actor), copy, element("time", "", entry.time || ""));
    log.append(row);
  });
  activity.append(activitySummary, log);

  const actions = element("footer", "activity-panel__actions");
  const openEvidence = button("Open evidence", "activity-panel__primary", "task-open-evidence");
  const edit = button("Edit activity", "activity-panel__secondary", "task-edit");
  edit.prepend(iconElement("pencil", "", ownerDocument));
  actions.append(openEvidence, edit);

  panel.append(identity, assigned, progressSection, description, metadata, evidence, comments, activity, actions);
  return panel;
}
