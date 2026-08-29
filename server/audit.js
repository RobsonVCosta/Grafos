import { randomUUID } from "node:crypto";
import { query } from "./db.js";

export async function audit(connection, req, { clientId, projectId = null, action, entityType, entityPublicId = null, before = null, after = null }) {
  await query(
    `INSERT INTO audit_events (public_id, client_id, project_id, actor_user_id, action, entity_type, entity_public_id, before_json, after_json, request_id, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [randomUUID(), clientId, projectId, req.user?.id || null, action, entityType, entityPublicId, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), req.id, req.ip],
    connection
  );
}

