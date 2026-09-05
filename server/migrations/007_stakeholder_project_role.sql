ALTER TABLE project_memberships
  MODIFY COLUMN role ENUM('admin','editor','commenter','viewer','stakeholder') NOT NULL DEFAULT 'viewer';

ALTER TABLE invitations
  MODIFY COLUMN project_role ENUM('admin','editor','commenter','viewer','stakeholder') NULL;
