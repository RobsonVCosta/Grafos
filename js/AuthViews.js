import { iconElement } from "./icons.js";

const element = (document, tag, className = "", text = null) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

function authShell(ownerDocument, title, subtitle) {
  const shell = element(ownerDocument, "main", "auth-view");
  const card = element(ownerDocument, "section", "auth-card");
  const brand = element(ownerDocument, "div", "auth-brand");
  const mark = element(ownerDocument, "span", "activity-topbar__mark");
  mark.append(iconElement("architect", "", ownerDocument));
  brand.append(mark, element(ownerDocument, "strong", "", "GraphFlow"));
  card.append(brand, element(ownerDocument, "h1", "", title), element(ownerDocument, "p", "auth-card__subtitle", subtitle));
  shell.append(card);
  return { shell, card };
}

function field(ownerDocument, label, name, type = "text", autocomplete = "") {
  const wrapper = element(ownerDocument, "label", "auth-field");
  wrapper.append(element(ownerDocument, "span", "", label));
  const input = element(ownerDocument, "input");
  input.name = name; input.type = type; input.required = true;
  if (autocomplete) input.autocomplete = autocomplete;
  wrapper.append(input);
  return wrapper;
}

export function createLoginView({ ownerDocument = document, onSubmit }) {
  const { shell, card } = authShell(ownerDocument, "Sign in", "Use your GraphFlow workspace account.");
  const form = element(ownerDocument, "form", "auth-form");
  form.append(field(ownerDocument, "Email", "email", "email", "username"), field(ownerDocument, "Password", "password", "password", "current-password"));
  const error = element(ownerDocument, "p", "auth-error"); error.hidden = true;
  const submit = element(ownerDocument, "button", "activity-primary-button", "Sign in"); submit.type = "submit";
  form.append(error, submit);
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); error.hidden = true; submit.disabled = true; submit.textContent = "Signing in…";
    try { await onSubmit(Object.fromEntries(new FormData(form))); }
    catch (reason) { error.textContent = reason.message; error.hidden = false; }
    finally { submit.disabled = false; submit.textContent = "Sign in"; }
  });
  card.append(form);
  return shell;
}

export function createPasswordChangeView({ ownerDocument = document, onSubmit, onLogout }) {
  const { shell, card } = authShell(ownerDocument, "Secure your account", "Choose a new password before continuing.");
  const form = element(ownerDocument, "form", "auth-form");
  form.append(field(ownerDocument, "Current password", "currentPassword", "password", "current-password"), field(ownerDocument, "New password", "newPassword", "password", "new-password"));
  const hint = element(ownerDocument, "p", "auth-hint", "Use at least 12 characters with uppercase, lowercase and a number.");
  const error = element(ownerDocument, "p", "auth-error"); error.hidden = true;
  const submit = element(ownerDocument, "button", "activity-primary-button", "Update password"); submit.type = "submit";
  const logout = element(ownerDocument, "button", "admin-secondary-button", "Sign out"); logout.type = "button"; logout.addEventListener("click", onLogout);
  form.append(hint, error, submit, logout);
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); error.hidden = true; submit.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(form))); }
    catch (reason) { error.textContent = reason.message; error.hidden = false; }
    finally { submit.disabled = false; }
  });
  card.append(form);
  return shell;
}

export function createInviteView({ ownerDocument = document, invitation, onSubmit }) {
  const { shell, card } = authShell(ownerDocument, `Join ${invitation.clientName}`, invitation.projectName ? `You were invited to ${invitation.projectName}.` : "Complete your account to join the workspace.");
  const badge = element(ownerDocument, "div", "invite-role", `${invitation.clientRole} · ${invitation.email}`);
  const form = element(ownerDocument, "form", "auth-form");
  form.append(field(ownerDocument, "Your name", "displayName", "text", "name"), field(ownerDocument, "Create password", "password", "password", "new-password"));
  const error = element(ownerDocument, "p", "auth-error"); error.hidden = true;
  const submit = element(ownerDocument, "button", "activity-primary-button", "Accept invitation"); submit.type = "submit";
  form.append(error, submit);
  form.addEventListener("submit", async (event) => {
    event.preventDefault(); error.hidden = true; submit.disabled = true;
    try { await onSubmit(Object.fromEntries(new FormData(form))); }
    catch (reason) { error.textContent = reason.message; error.hidden = false; submit.disabled = false; }
  });
  card.append(badge, form);
  return shell;
}

