WITH p AS (INSERT INTO sigd_auth.persona (tipo, id_documento, id_tipo_documento) VALUES ('NATURAL','70000001',1) RETURNING id_persona),
c AS (INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, debe_cambiar_password)
      SELECT id_persona, 'director.demo', 'director.demo@sigd.local', '$argon2id$v=19$m=19456,t=2,p=1$xUiPHVBJQ0f5mxZxYmCv4w$SE+4E9t9YCT+BYzWb3XEeBhqC71UPjrV7AAfPhg1UCY', false FROM p RETURNING id_usuario)
INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
SELECT c.id_usuario, r.rol_id FROM c, sigd_org.rol_sistema r WHERE r.codigo = 'DIRECTOR';
WITH p AS (INSERT INTO sigd_auth.persona (tipo, id_documento, id_tipo_documento) VALUES ('NATURAL','70000002',1) RETURNING id_persona),
c AS (INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, debe_cambiar_password)
      SELECT id_persona, 'docente', 'docente@sigd.local', '$argon2id$v=19$m=19456,t=2,p=1$FiLH44go9hZTL2vWX3GB5A$lJ+D5m6IV1CYcOakp9DqoolAp0weUI4W1gxsYR2z3b4', false FROM p RETURNING id_usuario)
INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
SELECT c.id_usuario, r.rol_id FROM c, sigd_org.rol_sistema r WHERE r.codigo = 'SECRETARIO';
WITH p AS (INSERT INTO sigd_auth.persona (tipo, id_documento, id_tipo_documento) VALUES ('NATURAL','70000003',1) RETURNING id_persona),
c AS (INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, debe_cambiar_password)
      SELECT id_persona, 'mesapartes', 'mesapartes@sigd.local', '$argon2id$v=19$m=19456,t=2,p=1$jlGdU1WqZ6A8z+0HnRrCkA$ky942h1yCOsqgkKjWntdYVOfUcIV7FDbrEtUi0i6J1Q', false FROM p RETURNING id_usuario)
INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
SELECT c.id_usuario, r.rol_id FROM c, sigd_org.rol_sistema r WHERE r.codigo = 'MESA_PARTES';
WITH p AS (INSERT INTO sigd_auth.persona (tipo, id_documento, id_tipo_documento) VALUES ('NATURAL','70000004',1) RETURNING id_persona),
c AS (INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, debe_cambiar_password)
      SELECT id_persona, 'estudiante', 'estudiante@sigd.local', '$argon2id$v=19$m=19456,t=2,p=1$wLvXUCgXKkDpcc2+ptj3kA$8U22ISp6/LJkoxggpxDqNsq+M3p3rzU2m4BoXfE1voQ', false FROM p RETURNING id_usuario)
INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id)
SELECT c.id_usuario, r.rol_id FROM c, sigd_org.rol_sistema r WHERE r.codigo = 'CIUDADANO';
