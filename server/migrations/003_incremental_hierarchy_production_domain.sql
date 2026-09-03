ALTER TABLE activities
  ADD COLUMN parent_activity_id BIGINT UNSIGNED NULL AFTER project_id,
  ADD COLUMN source_task_id BIGINT UNSIGNED NULL AFTER source_node_id,
  ADD KEY idx_activities_parent (parent_activity_id, deleted_at),
  ADD KEY idx_activities_source_task (source_task_id, deleted_at),
  ADD CONSTRAINT fk_activities_parent FOREIGN KEY (parent_activity_id) REFERENCES activities(id),
  ADD CONSTRAINT fk_activities_source_task FOREIGN KEY (source_task_id) REFERENCES tasks(id);

ALTER TABLE tasks
  ADD COLUMN parent_task_id BIGINT UNSIGNED NULL AFTER activity_id,
  ADD COLUMN position_order INT NOT NULL DEFAULT 0 AFTER task_key,
  ADD KEY idx_tasks_parent (parent_task_id, deleted_at),
  ADD CONSTRAINT fk_tasks_parent FOREIGN KEY (parent_task_id) REFERENCES tasks(id);

UPDATE activities child
JOIN graph_nodes source_node ON source_node.id = child.source_node_id
JOIN graphs source_graph ON source_graph.id = source_node.graph_id
JOIN activities parent ON parent.detail_graph_id = source_graph.id AND parent.project_id = child.project_id AND parent.deleted_at IS NULL
LEFT JOIN tasks source_task ON source_task.graph_node_id = source_node.id AND source_task.deleted_at IS NULL
SET child.parent_activity_id = parent.id,
    child.source_task_id = source_task.id
WHERE child.deleted_at IS NULL;

UPDATE tasks task
JOIN activities activity ON activity.id = task.activity_id
SET task.parent_task_id = activity.source_task_id
WHERE activity.source_task_id IS NOT NULL
  AND task.deleted_at IS NULL;

CREATE TABLE production_sequences (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  activity_id BIGINT UNSIGNED NULL,
  sequence_key VARCHAR(190) NOT NULL,
  sequence_number INT UNSIGNED NOT NULL,
  title VARCHAR(500) NOT NULL,
  synopsis TEXT NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'planned',
  position_order INT NOT NULL DEFAULT 0,
  metadata_json JSON NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_production_sequences_public_id (public_id),
  UNIQUE KEY uq_production_sequences_project_key (project_id, sequence_key),
  UNIQUE KEY uq_production_sequences_project_number (project_id, sequence_number),
  KEY idx_production_sequences_project (project_id, position_order, deleted_at),
  CONSTRAINT fk_production_sequences_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT fk_production_sequences_activity FOREIGN KEY (activity_id) REFERENCES activities(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE production_scenes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  sequence_id BIGINT UNSIGNED NOT NULL,
  activity_id BIGINT UNSIGNED NULL,
  scene_key VARCHAR(190) NOT NULL,
  scene_number INT UNSIGNED NOT NULL,
  title VARCHAR(500) NOT NULL,
  slugline VARCHAR(500) NULL,
  description TEXT NULL,
  dramatic_function TEXT NULL,
  estimated_duration_seconds DECIMAL(10,3) NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'planned',
  position_order INT NOT NULL DEFAULT 0,
  metadata_json JSON NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_production_scenes_public_id (public_id),
  UNIQUE KEY uq_production_scenes_project_key (project_id, scene_key),
  UNIQUE KEY uq_production_scenes_project_number (project_id, scene_number),
  KEY idx_production_scenes_sequence (sequence_id, position_order, deleted_at),
  KEY idx_production_scenes_project (project_id, scene_number, deleted_at),
  CONSTRAINT fk_production_scenes_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT fk_production_scenes_sequence FOREIGN KEY (sequence_id) REFERENCES production_sequences(id),
  CONSTRAINT fk_production_scenes_activity FOREIGN KEY (activity_id) REFERENCES activities(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE production_shots (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  scene_id BIGINT UNSIGNED NOT NULL,
  task_id BIGINT UNSIGNED NULL,
  shot_key VARCHAR(190) NOT NULL,
  shot_number VARCHAR(50) NOT NULL,
  title VARCHAR(500) NOT NULL,
  description TEXT NULL,
  shot_type VARCHAR(80) NULL,
  camera VARCHAR(180) NULL,
  lens VARCHAR(100) NULL,
  estimated_duration_seconds DECIMAL(10,3) NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'planned',
  position_order INT NOT NULL DEFAULT 0,
  metadata_json JSON NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_production_shots_public_id (public_id),
  UNIQUE KEY uq_production_shots_scene_key (scene_id, shot_key),
  KEY idx_production_shots_scene (scene_id, position_order, deleted_at),
  KEY idx_production_shots_project (project_id, status, deleted_at),
  CONSTRAINT fk_production_shots_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT fk_production_shots_scene FOREIGN KEY (scene_id) REFERENCES production_scenes(id),
  CONSTRAINT fk_production_shots_task FOREIGN KEY (task_id) REFERENCES tasks(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE production_takes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  project_id BIGINT UNSIGNED NOT NULL,
  shot_id BIGINT UNSIGNED NOT NULL,
  media_evidence_id BIGINT UNSIGNED NULL,
  take_number INT UNSIGNED NOT NULL,
  ltx_take_id VARCHAR(190) NULL,
  model_name VARCHAR(190) NULL,
  seed_value VARCHAR(190) NULL,
  prompt_text TEXT NULL,
  references_json JSON NULL,
  duration_seconds DECIMAL(10,3) NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'planned',
  metadata_json JSON NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  deleted_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_production_takes_public_id (public_id),
  UNIQUE KEY uq_production_takes_shot_number (shot_id, take_number),
  KEY idx_production_takes_shot (shot_id, take_number, deleted_at),
  KEY idx_production_takes_project (project_id, status, deleted_at),
  KEY idx_production_takes_ltx (ltx_take_id),
  CONSTRAINT fk_production_takes_project FOREIGN KEY (project_id) REFERENCES projects(id),
  CONSTRAINT fk_production_takes_shot FOREIGN KEY (shot_id) REFERENCES production_shots(id),
  CONSTRAINT fk_production_takes_evidence FOREIGN KEY (media_evidence_id) REFERENCES evidence(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
