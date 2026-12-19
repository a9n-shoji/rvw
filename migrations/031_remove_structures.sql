DROP TABLE structure_retired_node_ids;
DROP TABLE structure_retired_edge_ids;
DROP TABLE structure_publish_idempotency;
DROP TABLE structures;

DELETE FROM app_meta WHERE key = 'revision_structures';
