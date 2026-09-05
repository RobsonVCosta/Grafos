const element = (document, tag, className = "", text = null) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

const button = (document, text, action, className = "admin-secondary-button") => {
  const node = element(document, "button", className, text); node.type = action.startsWith("submit-") ? "submit" : "button"; node.dataset.adminAction = action; return node;
};

function input(document, name, placeholder, type = "text") {
  const node = element(document, "input", "admin-input"); node.name = name; node.placeholder = placeholder; node.type = type; node.required = true; return node;
}

function optionalInput(document, name, placeholder, type = "text") {
  const node = input(document, name, placeholder, type); node.required = false; return node;
}

function textarea(document, name, placeholder) {
  const node = element(document, "textarea", "admin-input admin-textarea"); node.name = name; node.placeholder = placeholder; return node;
}

function memberSelect(document, name, members, selected = "", emptyLabel = "Select member") {
  const select = element(document, "select", "admin-select"); select.name = name;
  const empty = element(document, "option", "", emptyLabel); empty.value = ""; select.append(empty);
  members.forEach((member) => { const option = element(document, "option", "", member.displayName); option.value = member.userId; option.selected = member.userId === selected; select.append(option); });
  return select;
}

function roleSelect(document, name, values, selected) {
  const select = element(document, "select", "admin-select"); select.name = name;
  values.forEach((value) => { const option = element(document, "option", "", value); option.value = value; option.selected = value === selected; select.append(option); });
  return select;
}

export class AdminView {
  constructor({ container, api, session, activeClientId, activeProjectId, onBack, onContextChange, notify }) {
    this.container = container; this.api = api; this.session = session; this.activeClientId = activeClientId; this.activeProjectId = activeProjectId; this.onBack = onBack; this.onContextChange = onContextChange; this.notify = notify;
  }

  async render() {
    const document = this.container.ownerDocument;
    const client = this.session.clients.find(({ id }) => id === this.activeClientId) || this.session.clients[0];
    this.activeClientId = client?.id;
    const shell = element(document, "main", "admin-view");
    const heading = element(document, "header", "admin-heading");
    const title = element(document, "div"); title.append(element(document, "span", "admin-eyebrow", "WORKSPACE ADMINISTRATION"), element(document, "h1", "", client?.name || "Workspaces"), element(document, "p", "", "Manage clients, projects, access and invitations."));
    heading.append(title, button(document, "Back to graph", "back", "activity-primary-button"));
    const content = element(document, "div", "admin-grid");
    const loading = element(document, "p", "admin-loading", "Loading administration data…");
    shell.append(heading, loading, content); this.container.replaceChildren(shell);
    if (!client) { loading.textContent = "No workspace is available."; return this; }
    const [members, projects, invitations, auditEvents, teams] = await Promise.all([
      this.api.request(`/clients/${client.id}/members`), this.api.request(`/clients/${client.id}/projects`),
      this.api.request(`/clients/${client.id}/invitations`), this.api.request(`/clients/${client.id}/audit-events?limit=20`).catch(() => ({ data: [] })),
      this.api.request(`/clients/${client.id}/teams`)
    ]);
    const selectedProject = projects.data.find(({ id }) => id === this.activeProjectId) || projects.data[0] || null;
    this.activeProjectId = selectedProject?.id || null;
    const projectMembers = selectedProject ? await this.api.request(`/projects/${selectedProject.id}/members`) : { data: [] };
    loading.remove();
    content.append(this.#clientsCard(client), this.#projectsCard(client, projects.data, members.data), this.#membersCard(client, members.data), this.#teamsCard(client, teams.data, members.data), this.#projectAccessCard(projects.data, selectedProject, projectMembers.data, members.data), this.#invitationsCard(client, projects.data, invitations.data), this.#auditCard(auditEvents.data));
    shell.addEventListener("click", (event) => this.#click(event));
    shell.addEventListener("submit", (event) => this.#submit(event));
    shell.addEventListener("change", (event) => this.#change(event));
    return this;
  }

  #card(title, subtitle = "") {
    const document = this.container.ownerDocument; const card = element(document, "section", "admin-card");
    const heading = element(document, "div", "admin-card__heading"); heading.append(element(document, "h2", "", title), element(document, "p", "", subtitle)); card.append(heading); return card;
  }

  #clientsCard(active) {
    const document = this.container.ownerDocument; const card = this.#card("Clients", "Switch workspace or create a new client.");
    const list = element(document, "div", "admin-list");
    this.session.clients.forEach((client) => { const row = element(document, "button", `admin-client-row${client.id === active.id ? " is-active" : ""}`); row.type = "button"; row.dataset.adminAction = "select-client"; row.dataset.clientId = client.id; row.append(element(document, "strong", "", client.name), element(document, "span", "", client.role)); list.append(row); });
    const form = element(document, "form", "admin-inline-form"); form.dataset.adminForm = "client"; form.append(input(document, "name", "Client name"), input(document, "slug", "client-slug"), button(document, "Create", "submit-client", "activity-primary-button"));
    card.append(list, form); return card;
  }

  #projectsCard(client, projects, members) {
    const document = this.container.ownerDocument; const card = this.#card("Projects", "Project access and active workspaces.");
    const list = element(document, "div", "admin-list");
    projects.forEach((project) => {
      const row = element(document, "div", "admin-data-row"); const main = element(document, "div");
      main.append(element(document, "strong", "", project.name), element(document, "span", "", `${project.projectKey} · Owner: ${project.ownerName || "Unassigned"}`), element(document, "small", "admin-muted", project.description || "No description"));
      const actions = element(document, "div", "admin-row-actions"); const open = button(document, "Open", "open-project"); open.dataset.projectId = project.id; const edit = button(document, "Edit", "edit-project"); edit.dataset.projectId = project.id; actions.append(open, edit); row.append(main, actions); list.append(row);
      const dialog = element(document, "dialog", "admin-dialog"); dialog.dataset.projectDialog = project.id;
      const editForm = element(document, "form", "admin-dialog__form"); editForm.dataset.adminForm = "project-edit"; editForm.dataset.projectId = project.id; editForm.dataset.version = project.version;
      const owner = memberSelect(document, "ownerUserId", members, project.ownerUserId); owner.required = true;
      const name = input(document, "name", "Project name"); name.value = project.name;
      const description = textarea(document, "description", "Project description"); description.value = project.description || "";
      const status = roleSelect(document, "status", ["active", "archived"], project.status);
      const footer = element(document, "footer", "admin-dialog__footer"); footer.append(button(document, "Cancel", "close-dialog"), button(document, "Save project", "submit-project-edit", "activity-primary-button"));
      editForm.append(element(document, "h2", "", "Edit project"), name, description, owner, status, footer); dialog.append(editForm); card.append(dialog);
    });
    const form = element(document, "form", "admin-inline-form admin-project-form"); form.dataset.adminForm = "project"; form.dataset.clientId = client.id;
    const owner = memberSelect(document, "ownerUserId", members); owner.required = true;
    form.append(input(document, "name", "Project name"), input(document, "projectKey", "project-key"), textarea(document, "description", "Project description"), owner, button(document, "Create", "submit-project", "activity-primary-button"));
    card.append(list, form); return card;
  }

  #membersCard(client, members) {
    const document = this.container.ownerDocument; const card = this.#card("Members", "Client roles apply across the workspace."); card.classList.add("admin-card--wide");
    const list = element(document, "div", "admin-table");
    members.forEach((member) => {
      const row = element(document, "div", "admin-member-row"); const person = element(document, "div"); person.append(element(document, "strong", "", member.displayName), element(document, "span", "", member.email), element(document, "small", "admin-muted", [member.jobTitle, member.department].filter(Boolean).join(" · ") || "Profile not completed"));
      const select = roleSelect(document, "clientRole", ["owner", "admin", "member", "viewer"], member.role); select.dataset.membershipId = member.id; select.dataset.clientId = client.id; select.dataset.version = member.version;
      const profile = button(document, "Profile", "edit-profile"); profile.dataset.clientId = client.id; profile.dataset.userId = member.userId;
      const remove = button(document, "Remove", "remove-member"); remove.dataset.membershipId = member.id; remove.dataset.clientId = client.id;
      row.append(person, select, element(document, "span", `admin-status admin-status--${member.status}`, member.status), profile, remove); list.append(row);
      const dialog = element(document, "dialog", "admin-dialog"); dialog.dataset.profileDialog = member.userId;
      const form = element(document, "form", "admin-dialog__form admin-profile-form"); form.dataset.adminForm = "profile"; form.dataset.clientId = client.id; form.dataset.userId = member.userId;
      const footer = element(document, "footer", "admin-dialog__footer"); footer.append(button(document, "Cancel", "close-dialog"), button(document, "Save profile", "submit-profile", "activity-primary-button"));
      form.append(element(document, "h2", "", "Member profile"), input(document, "displayName", "Display name"), optionalInput(document, "jobTitle", "Job title"), optionalInput(document, "department", "Department"), optionalInput(document, "timezone", "Timezone"), optionalInput(document, "locale", "Locale"), optionalInput(document, "avatarUrl", "Avatar URL", "url"), textarea(document, "bio", "Short bio"), footer);
      dialog.append(form); card.append(dialog);
    });
    card.append(list); return card;
  }

  #teamsCard(client, teams, members) {
    const document = this.container.ownerDocument; const card = this.#card("Teams", "Organize members by team and department ownership."); card.classList.add("admin-card--wide");
    const list = element(document, "div", "admin-list");
    teams.forEach((team) => {
      const row = element(document, "article", "admin-team-row"); const heading = element(document, "div", "admin-team-row__heading");
      const copy = element(document, "div"); copy.append(element(document, "strong", "", team.name), element(document, "span", "", `Lead: ${team.leadName || "Unassigned"}`), element(document, "small", "admin-muted", team.description || "No description"));
      const removeTeam = button(document, "Delete team", "remove-team"); removeTeam.dataset.clientId = client.id; removeTeam.dataset.teamId = team.id; heading.append(copy, removeTeam); row.append(heading);
      const memberList = element(document, "div", "admin-team-members");
      team.members.forEach((member) => { const chip = element(document, "span", "admin-team-member", `${member.displayName} · ${member.role}`); const remove = button(document, "×", "remove-team-member"); remove.dataset.clientId = client.id; remove.dataset.teamId = team.id; remove.dataset.userId = member.userId; chip.append(remove); memberList.append(chip); });
      const available = members.filter((member) => !team.members.some(({ userId }) => userId === member.userId));
      const memberForm = element(document, "form", "admin-inline-form"); memberForm.dataset.adminForm = "team-member"; memberForm.dataset.clientId = client.id; memberForm.dataset.teamId = team.id;
      const availableMember = memberSelect(document, "userId", available); availableMember.required = true;
      memberForm.append(availableMember, roleSelect(document, "role", ["member", "lead"], "member"), button(document, "Add member", "submit-team-member", "activity-primary-button")); if (!available.length) memberForm.hidden = true;
      row.append(memberList, memberForm); list.append(row);
    });
    const form = element(document, "form", "admin-inline-form admin-team-form"); form.dataset.adminForm = "team"; form.dataset.clientId = client.id;
    form.append(input(document, "name", "Team name"), optionalInput(document, "description", "Description"), memberSelect(document, "leadUserId", members, "", "Optional lead"), button(document, "Create team", "submit-team", "activity-primary-button"));
    card.append(list, form); return card;
  }

  #projectAccessCard(projects, selectedProject, projectMembers, clientMembers) {
    const document = this.container.ownerDocument; const card = this.#card("Project permissions", "Assign viewer, stakeholder, commenter, editor or admin access."); card.classList.add("admin-card--wide");
    if (!selectedProject) { card.append(element(document, "p", "admin-muted", "Create a project before assigning access.")); return card; }
    const projectSelect = element(document, "select", "admin-select"); projectSelect.dataset.adminProjectAccess = "true";
    projects.forEach((project) => { const option = element(document, "option", "", project.name); option.value = project.id; option.selected = project.id === selectedProject.id; projectSelect.append(option); });
    const list = element(document, "div", "admin-table");
    projectMembers.forEach((member) => {
      const row = element(document, "div", "admin-member-row"); const person = element(document, "div"); person.append(element(document, "strong", "", member.displayName), element(document, "span", "", member.email));
      const select = roleSelect(document, "projectRole", ["admin", "editor", "commenter", "viewer", "stakeholder"], member.role); select.dataset.projectMembershipId = member.id; select.dataset.projectId = selectedProject.id; select.dataset.version = member.version;
      const remove = button(document, "Remove", "remove-project-member"); remove.dataset.projectMembershipId = member.id; remove.dataset.projectId = selectedProject.id; row.append(person, select, remove); list.append(row);
    });
    const available = clientMembers.filter((member) => !projectMembers.some(({ userId }) => userId === member.userId));
    const form = element(document, "form", "admin-inline-form"); form.dataset.adminForm = "project-member"; form.dataset.projectId = selectedProject.id;
    const user = element(document, "select", "admin-select"); user.name = "userId"; user.required = true;
    available.forEach((member) => { const option = element(document, "option", "", `${member.displayName} · ${member.email}`); option.value = member.userId; user.append(option); });
    form.append(user, roleSelect(document, "role", ["viewer", "stakeholder", "commenter", "editor", "admin"], "viewer"), button(document, "Add member", "submit-project-member", "activity-primary-button"));
    if (!available.length) form.hidden = true;
    card.append(projectSelect, list, form); return card;
  }

  #invitationsCard(client, projects, invitations) {
    const document = this.container.ownerDocument; const card = this.#card("Invitations", "Create one-time links valid for 72 hours."); card.classList.add("admin-card--wide");
    const form = element(document, "form", "admin-invite-form"); form.dataset.adminForm = "invite"; form.dataset.clientId = client.id;
    const project = roleSelect(document, "projectId", [""], ""); project.options[0].textContent = "No project"; projects.forEach((item) => { const option = element(document, "option", "", item.name); option.value = item.id; project.append(option); });
    form.append(input(document, "email", "name@company.com", "email"), roleSelect(document, "clientRole", ["member", "viewer", "admin"], "member"), project, roleSelect(document, "projectRole", ["viewer", "stakeholder", "commenter", "editor", "admin"], "viewer"), button(document, "Create invite", "submit-invite", "activity-primary-button"));
    const list = element(document, "div", "admin-list"); invitations.forEach((invite) => { const row = element(document, "div", "admin-data-row"); const main = element(document, "div"); main.append(element(document, "strong", "", invite.email), element(document, "span", "", `${invite.clientRole}${invite.projectName ? ` · ${invite.projectName}` : ""}`)); row.append(main, element(document, "span", "admin-muted", invite.acceptedAt ? "Accepted" : invite.revokedAt ? "Revoked" : "Pending")); list.append(row); });
    card.append(form, this.#inviteResult(), list); return card;
  }

  #inviteResult() { const node = element(this.container.ownerDocument, "div", "admin-invite-result"); node.hidden = true; return node; }

  #auditCard(events) {
    const document = this.container.ownerDocument; const card = this.#card("Audit trail", "Latest immutable workspace changes."); card.classList.add("admin-card--wide");
    const list = element(document, "div", "admin-list"); events.forEach((event) => { const row = element(document, "div", "admin-audit-row"); row.append(element(document, "strong", "", event.actor), element(document, "span", "", event.action), element(document, "time", "", new Date(event.createdAt).toLocaleString())); list.append(row); }); if (!events.length) list.append(element(document, "p", "admin-muted", "No audit events available.")); card.append(list); return card;
  }

  async #click(event) {
    const target = event.target.closest("[data-admin-action]"); if (!target) return;
    const action = target.dataset.adminAction;
    if (action === "back") return this.onBack();
    if (action === "select-client") { this.activeClientId = target.dataset.clientId; await this.onContextChange(this.activeClientId, null); return this.render(); }
    if (action === "open-project") return this.onContextChange(this.activeClientId, target.dataset.projectId, true);
    if (action === "edit-project") return this.container.querySelector(`[data-project-dialog="${target.dataset.projectId}"]`)?.showModal();
    if (action === "close-dialog") return target.closest("dialog")?.close();
    if (action === "edit-profile") {
      const profile = await this.api.request(`/clients/${target.dataset.clientId}/members/${target.dataset.userId}/profile`);
      const dialog = this.container.querySelector(`[data-profile-dialog="${target.dataset.userId}"]`); const form = dialog.querySelector("form");
      ["displayName", "jobTitle", "department", "timezone", "locale", "avatarUrl", "bio"].forEach((name) => { form.elements[name].value = profile[name] || ""; }); form.dataset.version = profile.version; dialog.showModal(); return;
    }
    if (action === "remove-member") {
      if (!confirm("Remove this member from the client and its projects?")) return;
      await this.api.request(`/clients/${target.dataset.clientId}/members/${target.dataset.membershipId}`, { method: "DELETE" }); this.notify("Member removed."); return this.render();
    }
    if (action === "remove-project-member") {
      await this.api.request(`/projects/${target.dataset.projectId}/members/${target.dataset.projectMembershipId}`, { method: "DELETE" }); this.notify("Project access removed."); return this.render();
    }
    if (action === "remove-team") { if (!confirm("Delete this team?")) return; await this.api.request(`/clients/${target.dataset.clientId}/teams/${target.dataset.teamId}`, { method: "DELETE" }); this.notify("Team deleted."); return this.render(); }
    if (action === "remove-team-member") { await this.api.request(`/clients/${target.dataset.clientId}/teams/${target.dataset.teamId}/members/${target.dataset.userId}`, { method: "DELETE" }); this.notify("Team member removed."); return this.render(); }
  }

  async #submit(event) {
    const form = event.target.closest("[data-admin-form]"); if (!form) return; event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    try {
      if (form.dataset.adminForm === "client") { const created = await this.api.request("/clients", { method: "POST", body: values }); this.session.clients.push({ ...created, projects: [] }); this.notify("Client created."); }
      if (form.dataset.adminForm === "project") { await this.api.request(`/clients/${form.dataset.clientId}/projects`, { method: "POST", body: values }); this.notify("Project created."); }
      if (form.dataset.adminForm === "project-edit") { values.description ||= null; await this.api.request(`/projects/${form.dataset.projectId}`, { method: "PATCH", headers: { "if-match": form.dataset.version }, body: values }); this.notify("Project updated."); form.closest("dialog")?.close(); }
      if (form.dataset.adminForm === "profile") { ["jobTitle", "department", "bio", "avatarUrl"].forEach((name) => { values[name] ||= null; }); await this.api.request(`/clients/${form.dataset.clientId}/members/${form.dataset.userId}/profile`, { method: "PATCH", headers: { "if-match": form.dataset.version }, body: values }); this.notify("Profile updated."); form.closest("dialog")?.close(); }
      if (form.dataset.adminForm === "team") { values.description ||= null; values.leadUserId ||= null; await this.api.request(`/clients/${form.dataset.clientId}/teams`, { method: "POST", body: values }); this.notify("Team created."); }
      if (form.dataset.adminForm === "team-member") { await this.api.request(`/clients/${form.dataset.clientId}/teams/${form.dataset.teamId}/members`, { method: "POST", body: values }); this.notify("Team member added."); }
      if (form.dataset.adminForm === "project-member") { await this.api.request(`/projects/${form.dataset.projectId}/members`, { method: "POST", body: values }); this.notify("Project access added."); }
      if (form.dataset.adminForm === "invite") {
        if (!values.projectId) { values.projectId = null; values.projectRole = null; }
        const invite = await this.api.request(`/clients/${form.dataset.clientId}/invitations`, { method: "POST", body: values });
        const result = this.container.querySelector(".admin-invite-result"); result.hidden = false; result.replaceChildren(element(this.container.ownerDocument, "span", "", invite.inviteUrl), button(this.container.ownerDocument, "Copy link", "copy-invite")); result.querySelector("button").addEventListener("click", () => navigator.clipboard.writeText(invite.inviteUrl).then(() => this.notify("Invite link copied.")));
        this.notify("Invitation created."); return;
      }
      await this.render();
    } catch (error) { this.notify(error.message, "error"); }
  }

  async #change(event) {
    const projectPicker = event.target.closest("select[data-admin-project-access]");
    if (projectPicker) { this.activeProjectId = projectPicker.value; return this.render(); }
    const projectSelect = event.target.closest("select[data-project-membership-id]");
    if (projectSelect) {
      try { await this.api.request(`/projects/${projectSelect.dataset.projectId}/members/${projectSelect.dataset.projectMembershipId}`, { method: "PATCH", headers: { "if-match": projectSelect.dataset.version }, body: { role: projectSelect.value } }); this.notify("Project role updated."); }
      catch (error) { this.notify(error.message, "error"); await this.render(); }
      return;
    }
    const select = event.target.closest("select[data-membership-id]"); if (!select) return;
    try { await this.api.request(`/clients/${select.dataset.clientId}/members/${select.dataset.membershipId}`, { method: "PATCH", headers: { "if-match": select.dataset.version }, body: { role: select.value } }); this.notify("Role updated."); }
    catch (error) { this.notify(error.message, "error"); await this.render(); }
  }
}
