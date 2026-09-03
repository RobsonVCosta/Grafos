INSERT INTO graph_nodes (
  public_id,
  graph_id,
  node_key,
  node_type,
  label,
  subtitle,
  position_x,
  position_y,
  metadata_json
)
SELECT
  UUID(),
  g.id,
  'project-start',
  'master',
  p.name,
  'PROJECT START',
  180,
  320,
  JSON_OBJECT(
    'description', 'Initial project node',
    'detailView', JSON_OBJECT(
      'enabled', TRUE,
      'type', 'deliveryBreakdown',
      'activityId', 'project-start'
    )
  )
FROM graphs g
JOIN projects p ON p.id = g.project_id
WHERE g.kind = 'master'
  AND g.deleted_at IS NULL
  AND p.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1
    FROM graph_nodes n
    WHERE n.graph_id = g.id
      AND n.deleted_at IS NULL
  );
