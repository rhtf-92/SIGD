-- Un mismo archivo (mismo SHA-256) puede adjuntarse a varios expedientes.
-- La unicidad global por (bucket, sha256) bloqueaba la radicación cuando el
-- ciudadano reutilizaba un PDF ya registrado: error 23505
-- "El registro ya se encuentra registrado".
-- La unicidad de la clave S3 se mantiene; el servicio la prefija con el ID del
-- expediente para que cada radicación tenga su propia clave.

ALTER TABLE sigd_doc.documento_adjunto
    DROP CONSTRAINT IF EXISTS uq_documento_adjunto_sha;
