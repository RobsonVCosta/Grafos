ALTER TABLE users
  ADD COLUMN job_title VARCHAR(180) NULL AFTER display_name,
  ADD COLUMN department VARCHAR(180) NULL AFTER job_title,
  ADD COLUMN timezone VARCHAR(80) NOT NULL DEFAULT 'UTC' AFTER department,
  ADD COLUMN locale VARCHAR(20) NOT NULL DEFAULT 'en' AFTER timezone,
  ADD COLUMN bio TEXT NULL AFTER locale,
  ADD COLUMN avatar_url VARCHAR(1500) NULL AFTER bio;

ALTER TABLE projects
  ADD COLUMN description TEXT NULL AFTER name,
  ADD COLUMN owner_user_id BIGINT UNSIGNED NULL AFTER description,
  ADD KEY idx_projects_owner (owner_user_id),
  ADD CONSTRAINT fk_projects_owner FOREIGN KEY (owner_user_id) REFERENCES users(id);

UPDATE projects project
SET project.owner_user_id = (
  SELECT membership.user_id
  FROM project_memberships membership
  WHERE membership.project_id = project.id AND membership.deleted_at IS NULL
  ORDER BY FIELD(membership.role, 'admin', 'editor', 'commenter', 'viewer'), membership.id
  LIMIT 1
)
WHERE project.owner_user_id IS NULL;

CREATE TABLE teams (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  client_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(180) NOT NULL,
  description TEXT NULL,
  lead_user_id BIGINT UNSIGNED NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_teams_public_id (public_id),
  UNIQUE KEY uq_teams_client_name (client_id, name),
  CONSTRAINT fk_teams_client FOREIGN KEY (client_id) REFERENCES clients(id),
  CONSTRAINT fk_teams_lead FOREIGN KEY (lead_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE team_memberships (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  team_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  role ENUM('lead','member') NOT NULL DEFAULT 'member',
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_team_memberships_public_id (public_id),
  UNIQUE KEY uq_team_memberships_team_user (team_id, user_id),
  CONSTRAINT fk_team_memberships_team FOREIGN KEY (team_id) REFERENCES teams(id),
  CONSTRAINT fk_team_memberships_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE saved_filters (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(120) NOT NULL,
  criteria_json JSON NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_saved_filters_public_id (public_id),
  UNIQUE KEY uq_saved_filters_project_user_name (project_id, user_id, name),
  CONSTRAINT fk_saved_filters_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT fk_saved_filters_user FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
