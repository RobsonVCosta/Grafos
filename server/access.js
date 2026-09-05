import { one } from "./db.js";
import { forbidden, notFound } from "./errors.js";

const CLIENT_LEVEL = { viewer: 1, member: 2, admin: 3, owner: 4 };
const PROJECT_LEVEL = { viewer: 1, stakeholder: 1, commenter: 2, editor: 3, admin: 4 };

export async function clientAccess(req, clientPublicId, minimum = "viewer", connection = null) {
  const row = await one(
    `SELECT c.id, c.public_id, c.name, c.slug, c.status, c.version, cm.role AS client_role
     FROM clients c
     LEFT JOIN client_memberships cm ON cm.client_id = c.id AND cm.user_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL
     WHERE c.public_id = ? AND c.deleted_at IS NULL`,
    [req.user.id, clientPublicId], connection
  );
  if (!row) throw notFound("Client not found.");
  if (req.user.systemRole !== "superadmin" && !row.client_role) throw notFound("Client not found.");
  if (req.user.systemRole !== "superadmin" && CLIENT_LEVEL[row.client_role] < CLIENT_LEVEL[minimum]) throw forbidden();
  return row;
}

export async function projectAccess(req, projectPublicId, minimum = "viewer", connection = null) {
  const row = await one(
    `SELECT p.id, p.public_id, p.project_key, p.name, p.description, p.owner_user_id, p.status, p.version, p.client_id,
            owner.public_id AS owner_public_id, owner.display_name AS owner_name,
            c.public_id AS client_public_id, c.name AS client_name,
            cm.role AS client_role, pm.role AS project_role
     FROM projects p
     JOIN clients c ON c.id = p.client_id AND c.deleted_at IS NULL
     LEFT JOIN users owner ON owner.id = p.owner_user_id AND owner.deleted_at IS NULL
     LEFT JOIN client_memberships cm ON cm.client_id = p.client_id AND cm.user_id = ? AND cm.status = 'active' AND cm.deleted_at IS NULL
     LEFT JOIN project_memberships pm ON pm.project_id = p.id AND pm.user_id = ? AND pm.deleted_at IS NULL
     WHERE p.public_id = ? AND p.deleted_at IS NULL`,
    [req.user.id, req.user.id, projectPublicId], connection
  );
  if (!row) throw notFound("Project not found.");
  if (req.user.systemRole === "superadmin") return row;
  if (["owner", "admin"].includes(row.client_role)) return row;
  if (!row.project_role) throw notFound("Project not found.");
  if (PROJECT_LEVEL[row.project_role] < PROJECT_LEVEL[minimum]) throw forbidden();
  return row;
}

export function canManageOwners(req, access) {
  return req.user.systemRole === "superadmin" || access.client_role === "owner";
}

export { CLIENT_LEVEL, PROJECT_LEVEL };
