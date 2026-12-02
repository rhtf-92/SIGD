import type { Pool, PoolClient } from "pg";

import {
  AppError,
  NotFoundError,
} from "../../shared/domain/errors/index.js";
import { Argon2Service } from "../identicore/argon2.service.js";

import type {
  ListarUsuariosQuery,
  CrearUsuarioAdminDTO,
  ActualizarUsuarioAdminDTO,
} from "./dto/usuarioAdmin.dto.js";

export interface UsuarioDirectorio {
  id: string;
  usuario: string;
  nombre: string;
  dni: string;
  correo: string;
  sede: string | null;
  area: string | null;
  areaId: string | null;
  cargo: string | null;
  cargoId: string | null;
  rol: string | null;
  rolCodigo: string | null;
  rolId: string | null;
  estado: "ACTIVO" | "INACTIVO" | "BLOQUEADO";
  activo: boolean;
  ultimoAcceso: Date | null;
}

export interface ResultadoUsuariosPaginado {
  datos: UsuarioDirectorio[];
  paginacion: {
    pagina: number;
    limite: number;
    total: number;
    totalPaginas: number;
  };
}

const SELECT_DIRECTORIO_BASE = `
  SELECT DISTINCT ON (cu.id_usuario)
    cu.id_usuario AS id,
    cu.usuario AS usuario,
    COALESCE(
      NULLIF(trim(pn.nombre_completo), ''),
      NULLIF(trim(concat_ws(' ', pn.nombres, pn.apellidos)), ''),
      pj.razon_social,
      cu.usuario
    ) AS nombre,
    p.id_documento AS dni,
    cu.correo AS correo,
    'Sede Central Pucallpa'::text AS sede,
    a.nombre AS area,
    COALESCE(ap.area_id, pu.area_id, ur.area_id) AS "areaId",
    c.nombre AS cargo,
    COALESCE(ap.cargo_id, pu.cargo_id) AS "cargoId",
    rs.nombre AS rol,
    rs.codigo AS "rolCodigo",
    rs.rol_id AS "rolId",
    CASE
      WHEN cu.activo = FALSE THEN 'INACTIVO'
      ELSE 'ACTIVO'
    END AS estado,
    cu.activo AS activo,
    cu.ultimo_acceso AS "ultimoAcceso"
  FROM sigd_auth.cuenta_usuario AS cu
  INNER JOIN sigd_auth.persona AS p
    ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural AS pn
    ON pn.id_persona = p.id_persona
  LEFT JOIN sigd_auth.persona_juridica AS pj
    ON pj.id_persona = p.id_persona
  LEFT JOIN sigd_auth.perfil_usuario AS pu
    ON pu.id_usuario = cu.id_usuario
  LEFT JOIN sigd_org.asignacion_personal AS ap
    ON ap.id_usuario = cu.id_usuario
    AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
  LEFT JOIN sigd_org.usuario_rol AS ur
    ON ur.id_usuario = cu.id_usuario
    AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
  LEFT JOIN sigd_org.rol_sistema AS rs
    ON rs.rol_id = ur.rol_id
    AND rs.vigente = TRUE
  LEFT JOIN sigd_org.area AS a
    ON a.area_id = COALESCE(ap.area_id, pu.area_id, ur.area_id)
  LEFT JOIN sigd_org.cargo AS c
    ON c.cargo_id = COALESCE(ap.cargo_id, pu.cargo_id)
`;

export function crearUsuariosAdminService(pool: Pool) {
  async function listarUsuarios(
    filtros: ListarUsuariosQuery,
  ): Promise<ResultadoUsuariosPaginado> {
    const {
      busqueda,
      areaId,
      area,
      rolId,
      rol,
      estado,
      pagina,
      limite,
    } = filtros;

    const condiciones: string[] = [];
    const parametros: unknown[] = [];

    function agregarParametro(valor: unknown): string {
      parametros.push(valor);
      return `$${parametros.length}`;
    }

    if (busqueda && busqueda.trim() !== "") {
      const posicion = agregarParametro(busqueda.trim());
      condiciones.push(`
        (
          COALESCE(pn.nombre_completo, '') ILIKE '%' || ${posicion} || '%'
          OR COALESCE(pn.nombres, '') ILIKE '%' || ${posicion} || '%'
          OR COALESCE(pn.apellidos, '') ILIKE '%' || ${posicion} || '%'
          OR COALESCE(pj.razon_social, '') ILIKE '%' || ${posicion} || '%'
          OR p.id_documento ILIKE '%' || ${posicion} || '%'
          OR cu.usuario ILIKE '%' || ${posicion} || '%'
          OR cu.correo ILIKE '%' || ${posicion} || '%'
        )
      `);
    }

    if (areaId) {
      const pos = agregarParametro(areaId);
      condiciones.push(`COALESCE(ap.area_id, pu.area_id, ur.area_id) = ${pos}::uuid`);
    } else if (area && area.trim() !== "") {
      const pos = agregarParametro(area.trim());
      condiciones.push(`(a.nombre ILIKE ${pos} OR a.codigo ILIKE ${pos})`);
    }

    if (rolId) {
      const pos = agregarParametro(rolId);
      condiciones.push(`ur.rol_id = ${pos}::uuid`);
    } else if (rol && rol.trim() !== "") {
      const pos = agregarParametro(rol.trim());
      condiciones.push(`(rs.codigo ILIKE ${pos} OR rs.nombre ILIKE ${pos})`);
    }

    if (estado) {
      if (estado === "ACTIVO") {
        condiciones.push(`cu.activo = TRUE`);
      } else if (estado === "INACTIVO" || estado === "BLOQUEADO") {
        condiciones.push(`cu.activo = FALSE`);
      }
    }

    const where =
      condiciones.length > 0 ? `WHERE ${condiciones.join(" AND ")}` : "";

    const offset = (pagina - 1) * limite;
    const parametrosConteo = [...parametros];
    const parametroLimite = agregarParametro(limite);
    const parametroOffset = agregarParametro(offset);

    const sqlDatos = `
      SELECT * FROM (
        ${SELECT_DIRECTORIO_BASE}
        ${where}
        ORDER BY cu.id_usuario, ur.vigente_desde DESC NULLS LAST, ap.vigente_desde DESC NULLS LAST
      ) AS sub
      ORDER BY sub.nombre ASC
      LIMIT ${parametroLimite}
      OFFSET ${parametroOffset};
    `;

    const sqlConteo = `
      SELECT COUNT(DISTINCT cu.id_usuario)::int AS total
      FROM sigd_auth.cuenta_usuario AS cu
      INNER JOIN sigd_auth.persona AS p
        ON p.id_persona = cu.id_persona
      LEFT JOIN sigd_auth.persona_natural AS pn
        ON pn.id_persona = p.id_persona
      LEFT JOIN sigd_auth.persona_juridica AS pj
        ON pj.id_persona = p.id_persona
      LEFT JOIN sigd_auth.perfil_usuario AS pu
        ON pu.id_usuario = cu.id_usuario
      LEFT JOIN sigd_org.asignacion_personal AS ap
        ON ap.id_usuario = cu.id_usuario
        AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
      LEFT JOIN sigd_org.usuario_rol AS ur
        ON ur.id_usuario = cu.id_usuario
        AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
      LEFT JOIN sigd_org.rol_sistema AS rs
        ON rs.rol_id = ur.rol_id
        AND rs.vigente = TRUE
      LEFT JOIN sigd_org.area AS a
        ON a.area_id = COALESCE(ap.area_id, pu.area_id, ur.area_id)
      ${where};
    `;

    const [resultadoDatos, resultadoConteo] = await Promise.all([
      pool.query<UsuarioDirectorio>(sqlDatos, parametros),
      pool.query<{ total: number }>(sqlConteo, parametrosConteo),
    ]);

    const total = resultadoConteo.rows[0]?.total ?? 0;

    return {
      datos: resultadoDatos.rows,
      paginacion: {
        pagina,
        limite,
        total,
        totalPaginas: total === 0 ? 0 : Math.ceil(total / limite),
      },
    };
  }

  async function obtenerUsuarioPorId(
    client: Pool | PoolClient,
    idUsuario: string,
  ): Promise<UsuarioDirectorio | null> {
    const { rows } = await client.query<UsuarioDirectorio>(
      `
        ${SELECT_DIRECTORIO_BASE}
        WHERE cu.id_usuario = $1::uuid
        ORDER BY cu.id_usuario, ur.vigente_desde DESC NULLS LAST, ap.vigente_desde DESC NULLS LAST
        LIMIT 1
      `,
      [idUsuario],
    );
    return rows[0] ?? null;
  }

  async function resolverRolId(
    client: PoolClient,
    rolId?: string,
    rolCodigoONombre?: string,
  ): Promise<string | null> {
    if (rolId) {
      const { rows } = await client.query<{ rol_id: string }>(
        `SELECT rol_id FROM sigd_org.rol_sistema WHERE rol_id = $1::uuid AND vigente = TRUE`,
        [rolId],
      );
      if (!rows[0]) {
        throw new NotFoundError({ message: "El rol indicado no existe o no está vigente." });
      }
      return rows[0].rol_id;
    }

    if (rolCodigoONombre && rolCodigoONombre.trim() !== "") {
      const { rows } = await client.query<{ rol_id: string }>(
        `SELECT rol_id FROM sigd_org.rol_sistema
         WHERE (upper(codigo) = upper($1) OR lower(nombre) = lower($1)) AND vigente = TRUE
         LIMIT 1`,
        [rolCodigoONombre.trim()],
      );
      if (!rows[0]) {
        throw new NotFoundError({ message: `El rol "${rolCodigoONombre}" no existe.` });
      }
      return rows[0].rol_id;
    }

    return null;
  }

  async function resolverAreaId(
    client: PoolClient,
    areaId?: string | null,
    areaNombreOCodigo?: string | null,
  ): Promise<string | null> {
    if (areaId) {
      const { rows } = await client.query<{ area_id: string }>(
        `SELECT area_id FROM sigd_org.area WHERE area_id = $1::uuid AND vigente = TRUE`,
        [areaId],
      );
      if (!rows[0]) {
        throw new NotFoundError({ message: "El área indicada no existe." });
      }
      return rows[0].area_id;
    }
    if (areaNombreOCodigo && areaNombreOCodigo.trim() !== "") {
      const { rows } = await client.query<{ area_id: string }>(
        `SELECT area_id FROM sigd_org.area
         WHERE (upper(codigo) = upper($1) OR lower(nombre) = lower($1)) AND vigente = TRUE
         LIMIT 1`,
        [areaNombreOCodigo.trim()],
      );
      return rows[0]?.area_id ?? null;
    }
    return null;
  }

  async function resolverCargoId(
    client: PoolClient,
    cargoId?: string | null,
    cargoNombreOCodigo?: string | null,
  ): Promise<string | null> {
    if (cargoId) {
      const { rows } = await client.query<{ cargo_id: string }>(
        `SELECT cargo_id FROM sigd_org.cargo WHERE cargo_id = $1::uuid AND vigente = TRUE`,
        [cargoId],
      );
      if (!rows[0]) {
        throw new NotFoundError({ message: "El cargo indicado no existe." });
      }
      return rows[0].cargo_id;
    }
    if (cargoNombreOCodigo && cargoNombreOCodigo.trim() !== "") {
      const { rows } = await client.query<{ cargo_id: string }>(
        `SELECT cargo_id FROM sigd_org.cargo
         WHERE (upper(codigo) = upper($1) OR lower(nombre) = lower($1)) AND vigente = TRUE
         LIMIT 1`,
        [cargoNombreOCodigo.trim()],
      );
      return rows[0]?.cargo_id ?? null;
    }
    return null;
  }

  async function crearUsuario(
    datos: CrearUsuarioAdminDTO,
  ): Promise<UsuarioDirectorio> {
    const username = (datos.username ?? datos.usuario ?? datos.correo.split("@")[0]).trim().toLowerCase();
    const passwordPlana = datos.passwordInicial ?? datos.password;
    if (!passwordPlana) {
      throw new AppError({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "La contraseña inicial es obligatoria.",
      });
    }

    const apellidos =
      datos.apellidos?.trim() ||
      [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(" ").trim();
    if (!apellidos) {
      throw new AppError({
        status: 400,
        code: "VALIDATION_ERROR",
        message: "Los apellidos son obligatorios.",
      });
    }
    const nombreCompleto = `${datos.nombres.trim()} ${apellidos}`.trim();

    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const dupCheck = await client.query<{ id_usuario: string }>(
        `SELECT id_usuario FROM sigd_auth.cuenta_usuario WHERE usuario = $1 OR lower(correo) = lower($2) LIMIT 1`,
        [username, datos.correo],
      );
      if (dupCheck.rows[0]) {
        throw new AppError({
          status: 409,
          code: "CONFLICT",
          message: "El usuario o correo electrónico ya se encuentra registrado.",
        });
      }

      const rolIdResuelto =
        (await resolverRolId(client, datos.rolId, datos.rol)) ??
        (await resolverRolId(client, undefined, "CIUDADANO"));
      if (!rolIdResuelto) {
        throw new AppError({
          status: 400,
          code: "VALIDATION_ERROR",
          message: "No se pudo resolver un rol válido para el usuario.",
        });
      }

      const areaIdResuelto = await resolverAreaId(client, datos.areaId, datos.area);
      const cargoIdResuelto = await resolverCargoId(client, datos.cargoId, datos.cargo);

      const personaExistente = await client.query<{ id_persona: string }>(
        `SELECT id_persona FROM sigd_auth.persona WHERE id_documento = $1 LIMIT 1`,
        [datos.numeroDocumento],
      );

      let idPersona: string;
      if (personaExistente.rows[0]) {
        idPersona = personaExistente.rows[0].id_persona;
      } else {
        const personaIns = await client.query<{ id_persona: string }>(
          `INSERT INTO sigd_auth.persona (tipo, id_documento, id_tipo_documento)
           VALUES ('NATURAL', $1, $2)
           RETURNING id_persona`,
          [datos.numeroDocumento, datos.tipoDocumentoId],
        );
        idPersona = personaIns.rows[0].id_persona;
      }

      await client.query(
        `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
         VALUES ($1::uuid, $2, $3, $4, $5, $6)
         ON CONFLICT (id_persona) DO UPDATE
           SET nombres = EXCLUDED.nombres,
               apellidos = EXCLUDED.apellidos,
               nombre_completo = EXCLUDED.nombre_completo,
               correo = COALESCE(EXCLUDED.correo, sigd_auth.persona_natural.correo),
               telefono = COALESCE(EXCLUDED.telefono, sigd_auth.persona_natural.telefono)`,
        [idPersona, datos.nombres.trim(), apellidos, nombreCompleto, datos.correo, datos.telefono ?? null],
      );

      const passwordHash = await Argon2Service.hash(passwordPlana);
      const cuentaIns = await client.query<{ id_usuario: string }>(
        `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo, debe_cambiar_password)
         VALUES ($1::uuid, $2, $3, $4, TRUE, FALSE)
         RETURNING id_usuario`,
        [idPersona, username, datos.correo, passwordHash],
      );
      const idUsuario = cuentaIns.rows[0].id_usuario;

      await client.query(
        `INSERT INTO sigd_auth.perfil_usuario (id_usuario, cargo_id, area_id, telefono, actualizado_en)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now())
         ON CONFLICT (id_usuario) DO UPDATE
           SET cargo_id = COALESCE(EXCLUDED.cargo_id, sigd_auth.perfil_usuario.cargo_id),
               area_id = COALESCE(EXCLUDED.area_id, sigd_auth.perfil_usuario.area_id),
               telefono = COALESCE(EXCLUDED.telefono, sigd_auth.perfil_usuario.telefono),
               actualizado_en = now()`,
        [idUsuario, cargoIdResuelto, areaIdResuelto, datos.telefono ?? null],
      );

      await client.query(
        `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id)
         VALUES ($1::uuid, $2::uuid, $3::uuid)`,
        [idUsuario, rolIdResuelto, areaIdResuelto],
      );

      if (areaIdResuelto && cargoIdResuelto) {
        await client.query(
          `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid)`,
          [idUsuario, cargoIdResuelto, areaIdResuelto],
        );
      }

      await client.query("COMMIT");

      const creado = await obtenerUsuarioPorId(pool, idUsuario);
      if (!creado) {
        throw new Error("El usuario fue creado pero no se pudo recuperar.");
      }
      return creado;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async function actualizarUsuario(
    usuarioId: string,
    datos: ActualizarUsuarioAdminDTO,
  ): Promise<UsuarioDirectorio> {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      const resultadoUsuario = await client.query<{
        id_usuario: string;
        id_persona: string;
        activo: boolean;
      }>(
        `SELECT id_usuario, id_persona, activo
         FROM sigd_auth.cuenta_usuario
         WHERE id_usuario = $1::uuid`,
        [usuarioId],
      );

      const actual = resultadoUsuario.rows[0];
      if (!actual) {
        throw new NotFoundError({ message: "El usuario indicado no existe." });
      }

      // 1. Actualizar cuenta_usuario (correo, activo, password)
      const nuevoActivo =
        datos.activo !== undefined
          ? datos.activo
          : datos.estado !== undefined
            ? datos.estado === "ACTIVO"
            : undefined;

      const setCuenta: string[] = [];
      const paramsCuenta: unknown[] = [];

      if (datos.correo !== undefined) {
        paramsCuenta.push(datos.correo);
        setCuenta.push(`correo = $${paramsCuenta.length}`);
      }
      if (nuevoActivo !== undefined) {
        paramsCuenta.push(nuevoActivo);
        setCuenta.push(`activo = $${paramsCuenta.length}`);
      }
      if (datos.password !== undefined) {
        const hash = await Argon2Service.hash(datos.password);
        paramsCuenta.push(hash);
        setCuenta.push(`password_hash = $${paramsCuenta.length}`);
      }

      if (setCuenta.length > 0) {
        paramsCuenta.push(usuarioId);
        await client.query(
          `UPDATE sigd_auth.cuenta_usuario SET ${setCuenta.join(", ")} WHERE id_usuario = $${paramsCuenta.length}::uuid`,
          paramsCuenta,
        );
      }

      if (nuevoActivo === false) {
        await client.query(
          `UPDATE sigd_auth.sesion_usuario
           SET revocado_en = now()
           WHERE id_usuario = $1::uuid AND revocado_en IS NULL`,
          [usuarioId],
        );
      }

      // 2. Actualizar persona_natural si hay datos personales
      const apellidosNuevos =
        datos.apellidos !== undefined
          ? datos.apellidos.trim()
          : datos.apellidoPaterno !== undefined || datos.apellidoMaterno !== undefined
            ? [datos.apellidoPaterno, datos.apellidoMaterno].filter(Boolean).join(" ").trim()
            : undefined;

      if (
        datos.nombres !== undefined ||
        apellidosNuevos !== undefined ||
        datos.telefono !== undefined ||
        datos.correo !== undefined
      ) {
        const pnRes = await client.query<{ nombres: string; apellidos: string }>(
          `SELECT nombres, apellidos FROM sigd_auth.persona_natural WHERE id_persona = $1::uuid`,
          [actual.id_persona],
        );
        if (pnRes.rows[0]) {
          const nombresFinal = datos.nombres?.trim() ?? pnRes.rows[0].nombres;
          const apellidosFinal = apellidosNuevos ?? pnRes.rows[0].apellidos;
          const nombreCompleto = `${nombresFinal} ${apellidosFinal}`.trim();
          await client.query(
            `UPDATE sigd_auth.persona_natural
             SET nombres = $1,
                 apellidos = $2,
                 nombre_completo = $3,
                 correo = COALESCE($4, correo),
                 telefono = COALESCE($5, telefono)
             WHERE id_persona = $6::uuid`,
            [
              nombresFinal,
              apellidosFinal,
              nombreCompleto,
              datos.correo ?? null,
              datos.telefono ?? null,
              actual.id_persona,
            ],
          );
        }
      }

      // 3. Resolver área, cargo y rol si fueron enviados
      const areaIdResuelto =
        datos.areaId !== undefined || datos.area !== undefined
          ? await resolverAreaId(client, datos.areaId, datos.area)
          : undefined;
      const cargoIdResuelto =
        datos.cargoId !== undefined || datos.cargo !== undefined
          ? await resolverCargoId(client, datos.cargoId, datos.cargo)
          : undefined;
      const rolIdResuelto =
        datos.rolId !== undefined || datos.rol !== undefined
          ? await resolverRolId(client, datos.rolId, datos.rol)
          : undefined;

      if (areaIdResuelto !== undefined || cargoIdResuelto !== undefined || datos.telefono !== undefined) {
        await client.query(
          `INSERT INTO sigd_auth.perfil_usuario (id_usuario, cargo_id, area_id, telefono, actualizado_en)
           VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now())
           ON CONFLICT (id_usuario) DO UPDATE
             SET cargo_id = COALESCE(EXCLUDED.cargo_id, sigd_auth.perfil_usuario.cargo_id),
                 area_id = COALESCE(EXCLUDED.area_id, sigd_auth.perfil_usuario.area_id),
                 telefono = COALESCE(EXCLUDED.telefono, sigd_auth.perfil_usuario.telefono),
                 actualizado_en = now()`,
          [usuarioId, cargoIdResuelto ?? null, areaIdResuelto ?? null, datos.telefono ?? null],
        );
      }

      if (rolIdResuelto) {
        await client.query(
          `UPDATE sigd_org.usuario_rol
           SET vigente_hasta = now()
           WHERE id_usuario = $1::uuid AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [usuarioId],
        );
        await client.query(
          `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid)`,
          [usuarioId, rolIdResuelto, areaIdResuelto ?? null],
        );
      }

      if (areaIdResuelto && cargoIdResuelto) {
        await client.query(
          `UPDATE sigd_org.asignacion_personal
           SET vigente_hasta = now()
           WHERE id_usuario = $1::uuid AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
          [usuarioId],
        );
        await client.query(
          `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id)
           VALUES ($1::uuid, $2::uuid, $3::uuid)`,
          [usuarioId, cargoIdResuelto, areaIdResuelto],
        );
      }

      await client.query("COMMIT");

      const actualizado = await obtenerUsuarioPorId(pool, usuarioId);
      if (!actualizado) {
        throw new NotFoundError({ message: "El usuario indicado no existe." });
      }
      return actualizado;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async function revocarSesionesUsuario(usuarioId: string): Promise<number> {
    const resultado = await pool.query(
      `UPDATE sigd_auth.sesion_usuario
       SET revocado_en = now()
       WHERE id_usuario = $1::uuid AND revocado_en IS NULL`,
      [usuarioId],
    );
    return resultado.rowCount ?? 0;
  }

  return {
    listarUsuarios,
    crearUsuario,
    actualizarUsuario,
    revocarSesionesUsuario,
  };
}

export type UsuariosAdminService = ReturnType<typeof crearUsuariosAdminService>;
