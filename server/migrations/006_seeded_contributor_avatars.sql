UPDATE users
SET avatar_url = CASE email
  WHEN 'maya.cole@seed.graphflow.local' THEN '/assets/avatars/ana.jpg'
  WHEN 'alex.reed@seed.graphflow.local' THEN '/assets/avatars/diego.jpg'
  WHEN 'priya.shah@seed.graphflow.local' THEN '/assets/avatars/giulia.jpg'
  WHEN 'lena.park@seed.graphflow.local' THEN '/assets/avatars/joao.jpg'
  WHEN 'alex.r@seed.graphflow.local' THEN '/assets/avatars/bruno.jpg'
  ELSE avatar_url
END
WHERE email IN (
  'maya.cole@seed.graphflow.local',
  'alex.reed@seed.graphflow.local',
  'priya.shah@seed.graphflow.local',
  'lena.park@seed.graphflow.local',
  'alex.r@seed.graphflow.local'
)
AND (avatar_url IS NULL OR avatar_url = '');
