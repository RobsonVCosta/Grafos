import { iconElement } from "./icons.js";
import { createProgressTrack } from "./ProgressBar.js";

const STATUS_BADGES = {
  todo: "TO DO",
  done: "DONE",
  inProgress: "IN PROGRESS",
  blocked: "BLOCKED",
  cancelled: "CANCELLED"
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateInputValue(value) {
  return ISO_DATE.test(String(value || "")) ? String(value) : "";
}

function dateLabel(value) {
  if (!value || value === "—") return "Not set";
  if (!ISO_DATE.test(String(value))) return String(value);
  const [year, month, day] = String(value).split("-");
  return `${day}/${month}/${year}`;
}

export function createTaskActivityPanel({ ownerDocument = document, task, detail, contributors = [], assigneeSaving = false }) {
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
  const avatar = (personOrName) => {
    const person = typeof personOrName === "object" && personOrName
      ? personOrName
      : { name: personOrName };
    const name = person.name || "Contributor";
    if (person.avatarUrl) {
      const node = element("img", "person-avatar task-panel__avatar task-panel__avatar--photo");
      node.src = person.avatarUrl;
      node.alt = name;
      return node;
    }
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
  const assignedHeader = element("div", "task-panel__section-header task-panel__assigned-header");
  assignedHeader.append(element("h3", "", "Assigned to"), element("span", "task-panel__assigned-count", String(detail.assignees.length)));
  assigned.append(assignedHeader);
  if (!detail.assignees.length && detail.assignee.name !== "Unassigned") {
    const inheritedRow = element("div", "task-panel__assigned-row");
    const inheritedInfo = element("div", "task-panel__assigned-info");
    inheritedInfo.append(element("strong", "", detail.assignee.name), element("span", "", `${detail.assignee.role} · inherited`));
    inheritedRow.append(avatar(detail.assignee), inheritedInfo);
    assigned.append(inheritedRow);
  } else if (!detail.assignees.length) {
    assigned.append(element("p", "task-panel__empty task-panel__assigned-empty", "No one assigned yet."));
  }
  detail.assignees.forEach((person) => {
    const assignedRow = element("div", "task-panel__assigned-row");
    const assignedInfo = element("div", "task-panel__assigned-info");
    assignedInfo.append(element("strong", "", person.name), element("span", "", person.role || "Contributor"));
    const remove = iconButton("close", `Remove ${person.name} from ${task.label}`, "task-remove-assignee");
    remove.dataset.userId = person.id;
    remove.disabled = assigneeSaving;
    assignedRow.append(avatar(person), assignedInfo, remove);
    assigned.append(assignedRow);
  });
  const assignedIds = new Set(detail.assignees.map(({ id }) => id));
  const available = contributors.filter(({ id }) => id && !assignedIds.has(id));
  const addContributor = element("label", "task-panel__add-contributor");
  addContributor.append(element("span", "", "Add contributor"));
  const contributorSelect = element("select", "task-panel__contributor-select");
  contributorSelect.dataset.action = "task-add-assignee";
  contributorSelect.setAttribute("aria-label", `Add contributor to ${task.label}`);
  const placeholder = element("option", "", available.length ? "Select a contributor…" : "All contributors assigned");
  placeholder.value = "";
  contributorSelect.append(placeholder);
  available.forEach((person) => {
    const option = element("option", "", `${person.name} · ${person.role || "Contributor"}`);
    option.value = person.id;
    contributorSelect.append(option);
  });
  contributorSelect.disabled = assigneeSaving || !available.length;
  addContributor.append(contributorSelect);
  assigned.append(addContributor);

  const progressSection = element("section", "task-panel__section task-panel__progress");
  progressSection.dataset.tone = tone;
  progressSection.append(element("h3", "", "Progress"));
  const progressHeadline = element("div", "task-panel__progress-value");
  progressHeadline.append(element("strong", "", `${progress}%`), ownerDocument.createTextNode(" completed"));
  progressSection.append(progressHeadline, createProgressTrack({ ownerDocument, completed: progress, total: 100, percent: progress, ariaValueText: `${progress}% concluído` }));

  const schedule = element("section", "task-panel__section task-panel__schedule");
  const scheduleHeader = element("div", "task-panel__section-header");
  const editSchedule = button("Edit dates", "activity-link", "task-edit-schedule");
  editSchedule.prepend(iconElement("pencil", "", ownerDocument));
  scheduleHeader.append(element("h3", "", "Schedule"), editSchedule);
  const scheduleGrid = element("dl", "task-schedule-grid");
  [
    ["Start", detail.startDate],
    ["Due", detail.dueDate],
    ["Projected completion", detail.projectedCompletionDate],
    ["Actual completion", detail.actualCompletionDate]
  ].forEach(([label, value]) => {
    const item = element("div", "task-schedule-grid__item");
    if (label === "Actual completion" && value) item.dataset.completed = "true";
    item.append(element("dt", "", label), element("dd", "", dateLabel(value)));
    scheduleGrid.append(item);
  });
  schedule.append(scheduleHeader, scheduleGrid);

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

  const actions = element("footer", "activity-panel__actions task-panel__actions");
  const openDetail = button("Enter task", "activity-panel__primary task-panel__open-detail", "task-open-detail");
  openDetail.prepend(iconElement("chevron", "", ownerDocument));
  const openEvidence = button("Evidence", "activity-panel__secondary", "task-open-evidence");
  const edit = button("Edit activity", "activity-panel__secondary", "task-edit");
  edit.prepend(iconElement("pencil", "", ownerDocument));
  actions.append(openDetail, openEvidence, edit);

  const scheduleDialog = element("dialog", "task-schedule-dialog");
  scheduleDialog.setAttribute("aria-labelledby", `task-schedule-title-${task.id}`);
  const scheduleForm = element("form", "task-schedule-dialog__form");
  scheduleForm.dataset.action = "task-schedule-update";
  const scheduleDialogHeader = element("header", "task-schedule-dialog__header");
  const scheduleTitle = element("h2", "", "Edit task dates");
  scheduleTitle.id = `task-schedule-title-${task.id}`;
  scheduleDialogHeader.append(scheduleTitle, iconButton("close", "Close date editor", "task-schedule-close"));
  const scheduleBody = element("div", "task-schedule-dialog__body");
  [
    ["startDate", "Start date", detail.startDate],
    ["dueDate", "Due date", detail.dueDate],
    ["projectedCompletionDate", "Projected completion", detail.projectedCompletionDate],
    ["actualCompletionDate", "Actual completion", detail.actualCompletionDate]
  ].forEach(([fieldName, label, value]) => {
    const field = element("label", "task-schedule-dialog__field");
    const input = element("input");
    input.type = "date";
    input.name = fieldName;
    input.value = dateInputValue(value);
    field.append(element("span", "", label), input);
    scheduleBody.append(field);
  });
  const legacyDueDate = !dateInputValue(detail.dueDate) && detail.dueDate && detail.dueDate !== "—" ? detail.dueDate : null;
  if (legacyDueDate) scheduleBody.append(element("p", "task-schedule-dialog__hint", `Current legacy due date: ${legacyDueDate}. Select a date to replace it.`));
  const scheduleFooter = element("footer", "task-schedule-dialog__footer");
  const cancelSchedule = button("Cancel", "task-schedule-dialog__cancel", "task-schedule-cancel");
  const saveSchedule = button("Save dates", "task-schedule-dialog__save");
  saveSchedule.type = "submit";
  scheduleFooter.append(cancelSchedule, saveSchedule);
  scheduleForm.append(scheduleDialogHeader, scheduleBody, scheduleFooter);
  scheduleDialog.append(scheduleForm);

  panel.append(identity, assigned, progressSection, schedule, description, metadata, evidence, comments, activity, actions, scheduleDialog);
  return panel;
}
