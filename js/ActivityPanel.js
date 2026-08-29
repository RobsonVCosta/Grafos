import { iconElement } from "./icons.js";
import { createProgressTrack } from "./ProgressBar.js";
import { STATUS_LABELS } from "./NodeRenderer.js";

export function createActivityPanel({ ownerDocument = document, activity, projectData, summary, groups, blockers }) {
  const element = (tag, className = "", text = null) => {
    const node = ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (text, className) => {
    const node = element("button", className, text);
    node.type = "button";
    return node;
  };
  const avatar = (name) => {
    const node = element("span", "person-avatar", String(name || "?").split(/\s+/).map((part) => part[0]).slice(0, 2).join(""));
    node.setAttribute("aria-label", name);
    return node;
  };
  const iconButton = (iconName, label, action) => {
    const node = button("", "activity-icon-button");
    node.dataset.action = action;
    node.setAttribute("aria-label", label);
    node.append(iconElement(iconName, "", ownerDocument));
    return node;
  };
  const groupCard = (group) => {
    const discipline = projectData.disciplines.find(({ id }) => id === group.disciplineId) || {};
    const card = element("article", "delivery-group-card");
    card.dataset.disciplineId = group.disciplineId;
    card.style.setProperty("--discipline-color", discipline.color || "#155eef");
    const icon = element("span", "delivery-group-card__icon");
    icon.append(iconElement(discipline.icon || "architect", "", ownerDocument));
    const info = element("div", "delivery-group-card__info");
    const headline = element("div", "delivery-group-card__headline");
    headline.append(element("strong", "", group.label), element("span", "", `${group.completed} of ${group.total}`));
    info.append(headline);
    if (group.pending) {
      const pending = button("", "delivery-group-card__pending");
      pending.dataset.nodeId = group.pending.id;
      const dot = element("span", "status-dot");
      dot.dataset.status = group.pending.status;
      pending.append(dot, element("span", "", group.pending.label), element("small", "", STATUS_LABELS[group.pending.status] || group.pending.status));
      info.append(pending);
    }
    const owner = avatar(group.owner?.name || "Owner");
    const meta = element("div", "delivery-group-card__meta");
    meta.append(element("time", "", group.dueDate || "—"));
    const open = button("Open layer", "activity-link");
    open.dataset.openLayer = group.disciplineId;
    meta.append(open);
    card.append(icon, info, owner, meta);
    return card;
  };

  const panel = element("aside", "activity-panel");
  panel.setAttribute("aria-label", "Painel da atividade");
  const identity = element("header", "activity-panel__identity");
  const orb = element("span", "activity-panel__orb");
  orb.append(iconElement("architect", "", ownerDocument));
  const name = element("div", "activity-panel__name");
  name.append(element("h2", "", activity.title), element("p", "", activity.subtitle || "Cross-discipline delivery"));
  const badges = element("div", "activity-badges");
  badges.append(element("span", "badge badge--blue", "MASTER ACTIVITY"), element("span", "badge badge--orange", "IN PROGRESS"));
  name.append(badges);
  identity.append(orb, name, iconButton("more", "Mais ações", "menu"), iconButton("close", "Recolher painel lateral", "close-panel"));

  const owner = element("div", "activity-owner");
  owner.append(element("span", "activity-panel__label", "Owner"), avatar(activity.owner?.name || "Product Architect"), element("strong", "", activity.owner?.name || "Product Architect"));

  const progressSection = element("section", "panel-section delivery-progress");
  progressSection.append(element("h3", "", "Delivery progress"));
  const progressHeadline = element("div", "delivery-progress__headline");
  progressHeadline.append(element("strong", "", `${summary.completed} / ${summary.total} completed`), element("strong", "", `${summary.percent}%`));
  const progressTrack = createProgressTrack({ ownerDocument, ...summary });
  progressSection.append(progressHeadline, progressTrack, element("p", "", `${summary.remaining} remaining across ${summary.disciplineCount} disciplines`));

  const deliveries = element("section", "panel-section required-deliveries");
  deliveries.append(element("h3", "", "Required deliveries"));
  groups.forEach((group) => deliveries.append(groupCard(group)));

  const primaryTaste = activity.nodes.find(({ id }) => id === activity.primaryTasteId);
  const blocking = element("section", "panel-section blocking-taste");
  blocking.append(element("h3", "", `Blocking ${primaryTaste?.label || "Taste"}`));
  const blockingIntro = element("p", "blocking-taste__intro");
  const blockingIcon = element("span", "blocking-taste__icon");
  blockingIcon.append(iconElement("forkKnife", "", ownerDocument));
  blockingIntro.append(blockingIcon, ownerDocument.createTextNode(`${blockers.length} deliverables must be completed before stakeholder testing`));
  blocking.append(blockingIntro);
  const blockerTags = element("div", "blocking-tags");
  blockers.forEach((task) => {
    const node = button(task.label, "blocking-tag");
    node.dataset.nodeId = task.id;
    node.dataset.status = task.status;
    blockerTags.append(node);
  });
  blocking.append(blockerTags);

  const comments = ownerDocument.createElement("details");
  comments.className = "activity-accordion";
  const commentsSummary = ownerDocument.createElement("summary");
  commentsSummary.append(iconElement("comment", "", ownerDocument), ownerDocument.createTextNode("Comments"), element("span", "activity-accordion__count", String(activity.comments?.length || 0)));
  const commentBody = element("div", "activity-accordion__body");
  (activity.comments || []).forEach((comment) => commentBody.append(element("p", "", `${comment.author}: ${comment.text}`)));
  comments.append(commentsSummary, commentBody);

  const activityLog = ownerDocument.createElement("details");
  activityLog.className = "activity-accordion";
  activityLog.open = true;
  const logSummary = ownerDocument.createElement("summary");
  logSummary.textContent = "Activity";
  const logBody = element("div", "activity-log");
  (activity.activityLog || []).forEach((entry) => {
    const row = element("div", "activity-log__row");
    row.append(avatar(entry.actor), element("p", "", `${entry.actor} ${entry.action}`), element("time", "", entry.time));
    logBody.append(row);
  });
  activityLog.append(logSummary, logBody);

  const actions = element("footer", "activity-panel__actions");
  const notify = button("Notify owners", "activity-panel__primary");
  notify.dataset.action = "notify";
  notify.prepend(iconElement("bell", "", ownerDocument));
  const edit = button("Edit activity", "activity-panel__secondary");
  edit.dataset.action = "edit";
  edit.prepend(iconElement("pencil", "", ownerDocument));
  actions.append(notify, edit);
  panel.append(identity, owner, progressSection, deliveries, blocking, comments, activityLog, actions);
  return panel;
}
