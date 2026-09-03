ALTER TABLE tasks
  ADD COLUMN start_date DATE NULL AFTER description,
  ADD COLUMN projected_completion_date DATE NULL AFTER due_date_label,
  ADD COLUMN actual_completion_date DATE NULL AFTER projected_completion_date,
  ADD KEY idx_tasks_schedule (activity_id, start_date, due_date, projected_completion_date, actual_completion_date);
