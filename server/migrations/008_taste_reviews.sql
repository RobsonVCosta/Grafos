CREATE TABLE taste_reviews (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id CHAR(36) NOT NULL,
  graph_node_id BIGINT UNSIGNED NOT NULL,
  author_user_id BIGINT UNSIGNED NOT NULL,
  decision ENUM('approved','continue','adjustments','rejected') NOT NULL,
  comment TEXT NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_taste_reviews_public_id (public_id),
  KEY idx_taste_reviews_node_created (graph_node_id, created_at),
  CONSTRAINT fk_taste_reviews_node FOREIGN KEY (graph_node_id) REFERENCES graph_nodes(id),
  CONSTRAINT fk_taste_reviews_author FOREIGN KEY (author_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
