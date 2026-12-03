import { crearRouterFirmaDemo } from './domains/docucore/firmaDemo.router.js';
import express, { Express } from 'express';
import type { Pool } from 'pg';
import { contextMiddleware } from './middleware/context-middleware.js';
import { errorMiddleware } from './middleware/error-middleware.js';
import { crearRouterReferencia } from './referencia/expediente.router.js';
import { crearRouterResoluciones } from './domains/docucore/resoluciones.controller.js';
import { crearUsuariosAdminRouter } from './domains/organicore/usuariosAdmin.routes.js';
import { crearFirmaRouter } from './domains/docucore/firma.controller.js';
import {
  InMemoryFirmaSessionStore,
  RedisFirmaSessionStore,
  type FirmaSessionStore,
} from './domains/docucore/firmaSession.store.js';
import { InMemoryAlmacenDocumentosFirmables } from './domains/docucore/documentoFirmable.store.js';
import { RefirmaGatewayService } from './domains/docucore/refirmaGateway.service.js';
import { ServicioFirmaService } from './domains/docucore/firma.service.js';
import { crearRouterIdenticore } from './domains/identicore/identicore.router.js';
import type { CacheDistribuida } from './domains/identicore/ubigeo.service.js';
import { crearRouterRutaDoc } from './domains/rutadoc/rutadoc.router.js';
import type { ObtenerActorRutaDoc } from './domains/rutadoc/rutadoc.controller.js';
import type {
  FolioCompensationPort,
  PoliticaReversionRutaDoc,
  PrepararCompensacionFolios,
} from './domains/rutadoc/rutadoc.reversion.types.js';
import type { ActorProviderRutaDoc } from './domains/rutadoc/rutadoc.actor-provider.js';
import type { ActorRutaDoc } from './domains/rutadoc/rutadoc.types.js';
import type { CalendarioLaboralPort } from './domains/rutadoc/sla.types.js';
import type { ClasificadorCcdPort } from './domains/rutadoc/ccd.types.js';
import type { DocumentoMetadataPort } from './domains/rutadoc/foliacion.types.js';
import { crearRouterTramites } from './domains/tramicore/tramites.controller.js';
import { crearRouterReportes } from './domains/corelink/reportes.router.js';
import { crearRouterAdminMaestras } from './domains/organicore/adminMaestras.routes.js';
import { OrganigramaService } from './domains/organicore/organigrama.service.js';
import { crearControladorOrganigrama } from './domains/organicore/organigrama.controller.js';
import { crearRouterDocuCore } from './domains/docucore/docucore.router.js';
import { crearVerificadorCvd } from './domains/docucore/validadorCvd.controller.js';
import { BusSse } from './modules/corelink/sseStream.service.js';
import { crearRouterRealtime } from './modules/corelink/realtime.routes.js';
import { crearRouterAuth } from './domains/identicore/auth.router.js';
import { crearRouterCasilla } from './domains/identicore/casilla.router.js';
import { crearRouterStorage } from './core/storage/storage.router.js';
import { crearRouterFirma as crearRouterFirmaPendientes } from './modules/firma/firma.routes.js';
import { corsMiddleware } from './middleware/cors.middleware.js';
import { verificarTokenAcceso } from './core/auth/jwt.service.js';
import { resolverIdentidad } from './core/auth/auth.guard.js';
import { AppError } from './shared/domain/errors/index.js';
import { createApiRoutes } from './routes/index.js';
import { ConteoExpedientesService } from './shared/expedientes/conteoExpedientes.service.js';

export interface AppOptions {
  busSse?: BusSse;
  ubigeoCache?: CacheDistribuida;
  mgdCache?: CacheDistribuida;
  obtenerActorRutaDoc?: ObtenerActorRutaDoc;
  actorProviderRutaDoc?: ActorProviderRutaDoc;
  politicaReversionRutaDoc?: PoliticaReversionRutaDoc;
  prepararCompensacionFolios?: PrepararCompensacionFolios;
  folioCompensationPort?: FolioCompensationPort;
  calendarioLaboralRutaDoc?: CalendarioLaboralPort;
  clasificadorCcdRutaDoc?: ClasificadorCcdPort;
  documentoMetadataRutaDoc?: DocumentoMetadataPort;
  porcentajeAmarilloSlaRutaDocDesde?: number;
  actorProviderReportes?: ActorProviderRutaDoc;
}

function exigirAdmin(req: express.Request): void {
  const identidad = resolverIdentidad(req);
  const roles = identidad.roles ?? [];
  const permitido = roles.some((r) => r === 'ADMIN' || r === 'SUPER_ADMIN' || r === 'ADMINISTRADOR');
  if (!permitido) {
    throw new AppError({ status: 403, code: 'FORBIDDEN', message: 'No autorizado.' });
  }
}

export function construirApp(
  pool: Pool,
  opciones: AppOptions | unknown = {},
  ..._resto: unknown[]
): Express {
  let busSse: BusSse;
  let opts: AppOptions;

  if (
    opciones instanceof BusSse ||
    (typeof opciones === 'object' && opciones !== null && 'emitirHeartbeat' in opciones)
  ) {
    busSse = opciones as BusSse;
    opts = {};
  } else if (typeof opciones === 'object' && opciones !== null) {
    opts = opciones as AppOptions;
    busSse = opts.busSse ?? new BusSse();
  } else {
    opts = {};
    busSse = new BusSse();
  }

  const app = express();
  app.disable('x-powered-by');

  app.use(corsMiddleware);
  app.use(
    express.json({
      verify: (req: any, _res, buf) => {
        if (buf && buf.length > 0) {
          req.rawBody = Buffer.from(buf);
        }
      },
    }),
  );
  app.use(contextMiddleware);

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      estado: 'UP',
      servicio: 'SIGD Backend',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', estado: 'READY', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'error', estado: 'NOT_READY' });
    }
  });

  app.use('/api', createApiRoutes());

  // Configuración de Pasarela y Sesiones de Firma (DocuCore - B_VALENTIN)
  const hostsPermitidos = (process.env.REFIRMA_HOSTS_PERMITIDOS ?? 'sigd.iestp-suiza.edu.pe')
    .split(',')
    .map((h) => h.trim())
    .filter((h) => h.length > 0);

  const pasarela = new RefirmaGatewayService({
    hostsPermitidos,
    exigirHttps: process.env.REFIRMA_EXIGIR_HTTPS !== 'false',
  });

  let sesiones: FirmaSessionStore;
  if (process.env.REDIS_URL) {
    try {
      sesiones = RedisFirmaSessionStore.desdeEntorno();
    } catch {
      sesiones = new InMemoryFirmaSessionStore();
    }
  } else {
    sesiones = new InMemoryFirmaSessionStore();
  }

  const almacen = new InMemoryAlmacenDocumentosFirmables(sesiones);
  const servicio = new ServicioFirmaService({ sesiones, almacen, pasarela });

  const actorDesdeTokenDemo = (token: string): ActorRutaDoc | null => {
    if (process.env.NODE_ENV === 'production' || !token.startsWith('sigd-jwt.')) return null;
    try {
      const payloadCrudo = token.split('.')[2];
      const payload = JSON.parse(
        Buffer.from(payloadCrudo.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'),
      ) as { sub?: unknown; rol?: unknown; exp?: unknown };
      if (typeof payload.rol !== 'string' || payload.rol.trim() === '') return null;
      if (typeof payload.exp === 'number' && payload.exp <= Math.floor(Date.now() / 1000)) return null;
      return {
        id: typeof payload.sub === 'string' ? payload.sub : payload.rol,
        roles: [payload.rol],
        unidadOrganicaId: null,
        puedeVerExpediente: () => true,
      };
    } catch {
      return null;
    }
  };

  // Rutas
  const jwtActorProvider: ActorProviderRutaDoc = {
    obtenerActor: async (req) => {
      const auth = req.headers.authorization;
      if (auth && auth.startsWith('Bearer ')) {
        const token = auth.slice(7).trim();
        const actorDemo = actorDesdeTokenDemo(token);
        if (actorDemo) return actorDemo;
        try {
          const claims = verificarTokenAcceso(token);
          const roles = claims.roles ?? [];
          let unidadOrganicaId = claims.areaId ?? null;
          if (!unidadOrganicaId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claims.sub)) {
            const areaResuelta = await pool.query<{ area_id: string | null }>(`
              SELECT COALESCE(ap.area_id, p.area_id, ur.area_id)::text AS area_id
                FROM sigd_auth.cuenta_usuario c
                LEFT JOIN sigd_auth.perfil_usuario p ON p.id_usuario = c.id_usuario
                LEFT JOIN sigd_org.asignacion_personal ap
                  ON ap.id_usuario = c.id_usuario AND (ap.vigente_hasta IS NULL OR ap.vigente_hasta > now())
                LEFT JOIN sigd_org.usuario_rol ur
                  ON ur.id_usuario = c.id_usuario AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())
               WHERE c.id_usuario = $1::uuid
               ORDER BY ur.vigente_desde DESC NULLS LAST, ap.vigente_desde DESC NULLS LAST
               LIMIT 1`, [claims.sub]).catch(() => null);
            unidadOrganicaId = areaResuelta?.rows[0]?.area_id ?? null;
          }
          const esAccesoGlobal = roles.some((rol) => ['SUPER_ADMIN', 'ADMINISTRADOR', 'DIRECTOR'].includes(rol));
          return {
            id: claims.sub,
            roles,
            unidadOrganicaId,
            puedeVerExpediente: async (expedienteId) => {
              if (esAccesoGlobal) return true;
              if (!unidadOrganicaId) return false;
              const visibilidad = await pool.query<{ permitido: boolean }>(`
                SELECT EXISTS (
                  SELECT 1
                    FROM sigd_tra.expediente e
                    LEFT JOIN sigd_rut.estado_actual_expediente actual
                      ON actual.expediente_id = e.expediente_id
                   WHERE e.expediente_id = $1::uuid
                     AND COALESCE(actual.area_actual_id, e.area_destino_id) = $2::uuid
                ) AS permitido`, [expedienteId, unidadOrganicaId]);
              return visibilidad.rows[0]?.permitido === true;
            },
          };
        } catch {
          return null;
        }
      }
      return null;
    },
  };

  const actorProviderRutaDocEfectivo =
    opts.actorProviderRutaDoc ??
    (opts.obtenerActorRutaDoc ? { obtenerActor: opts.obtenerActorRutaDoc } : jwtActorProvider);
  const actorProviderReportesEfectivo =
    opts.actorProviderReportes ?? opts.actorProviderRutaDoc ?? jwtActorProvider;
  const conteoExpedientesService = new ConteoExpedientesService(pool);

  app.use('/api', crearRouterReferencia(pool));
  app.use('/api/v1', crearRouterIdenticore(pool, opts.ubigeoCache));
  app.use('/api/v1', crearRouterAuth(pool));
  app.use('/api/v1', crearRouterCasilla(pool));
  app.use('/api/v1', crearRouterStorage(pool));
  app.use('/api/v1', crearRouterTramites(pool));
  app.use(
    '/api/v1',
    crearRouterRutaDoc(
      pool,
      opts.obtenerActorRutaDoc,
      opts.politicaReversionRutaDoc,
      opts.prepararCompensacionFolios,
      actorProviderRutaDocEfectivo,
      opts.folioCompensationPort,
      {
        calendarioLaboral: opts.calendarioLaboralRutaDoc,
        clasificadorCcd: opts.clasificadorCcdRutaDoc,
        documentoMetadata: opts.documentoMetadataRutaDoc,
        porcentajeAmarilloSlaDesde: opts.porcentajeAmarilloSlaRutaDocDesde,
        conteoService: conteoExpedientesService,
      },
    ),
  );
  app.use(
    '/api/v1',
    crearRouterReportes(pool, actorProviderReportesEfectivo, opts.mgdCache, conteoExpedientesService),
  );
  app.use('/api/v1/resoluciones', crearRouterResoluciones(pool));
  app.use('/api/v1/firma', crearFirmaRouter(servicio));

  /*
   * OrganiCore - Administración de usuarios
   *
   * GET  /api/v1/admin/usuarios
   * POST /api/v1/admin/usuarios
   * PUT  /api/v1/admin/usuarios/:id
   */
  const usuariosAdminRouter = crearUsuariosAdminRouter(pool);
  app.use('/api/v1/admin/usuarios', usuariosAdminRouter);
  app.use('/api/v1/usuarios', usuariosAdminRouter);

  /*
   * OrganiCore - Tablas Maestras y Calendario Laboral (Feriados Ucayali) (#47, #48, #49)
   */
  const routerAdminMaestras = crearRouterAdminMaestras(pool);
  app.use('/api/v1/admin', routerAdminMaestras);
  app.get('/api/v1/admin/calendario/feriados', (req, res, next) => {
    req.url = '/calendario-laboral';
    routerAdminMaestras(req, res, next);
  });

  /*
   * OrganiCore - Organigrama y Áreas Jerárquicas ltree (#44, #45)
   */
  const organigramaCtrl = crearControladorOrganigrama(new OrganigramaService(pool));
  app.get('/api/v1/admin/organigrama', organigramaCtrl.getOrganigrama);
  app.get('/api/v1/admin/organigrama/arbol', organigramaCtrl.getOrganigrama);
  app.post('/api/v1/admin/organigrama/areas', organigramaCtrl.crearUnidad);
  app.put('/api/v1/admin/organigrama/areas/:id', organigramaCtrl.actualizarUnidad);

  /*
   * DocuCore - Foliación continua AGN, Callback Refirma y Validador CVD/QR (#31, #35, #36)
   */
  app.use('/api', crearRouterDocuCore(pool));
app.use('/api/v1/firma', crearRouterFirmaDemo(pool));
  const verificadorCvd = crearVerificadorCvd(pool);
  app.get('/api/v1/validador/cvd/:codigo', (req, res, next) => {
    (req.params as Record<string, string>).cvd = req.params.codigo;
    verificadorCvd(req, res).catch(next);
  });

  /*
   * CoreLink - Streaming reactivo Server-Sent Events (SSE) (#55)
   */
  app.use('/api/v1/realtime', crearRouterRealtime(busSse));

  /*
   * DocuCore / Módulo de Firma - Cola de Pendientes para Firma (#56)
   */
  const routerFirmaPendientes = crearRouterFirmaPendientes(pool);
  app.use('/api/v1/firma', routerFirmaPendientes);
  app.use('/api/v1/firmas', routerFirmaPendientes);
  app.get('/api/v1/firmas/cola-firmantes', (req, res, next) => {
    req.url = '/pendientes';
    routerFirmaPendientes(req, res, next);
  });

  /*
   * OrganiCore / CoreLink - Auditoría Bitácora WORM (#46), Roles RBAC (#45) y Maestras
   */
  app.get('/api/v1/admin/auditoria/bitacora', async (req, res, next) => {
    try {
      exigirAdmin(req);
      const limite = Math.min(Number(req.query.limite ?? 50), 100);
      const offset = Number(req.query.offset ?? 0);
      const { rows } = await pool.query(
        `SELECT id_auditoria, correlation_id, usuario_id, ip_origen, user_agent,
                esquema, tabla, operacion, datos_antes, datos_despues,
                fecha_hora, fecha_hora AS creado_en
         FROM sigd_audit.bitacora_auditoria
         ORDER BY fecha_hora DESC
         LIMIT $1 OFFSET $2`,
        [limite, offset],
      );
      res.json({ total: rows.length, registros: rows });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/v1/admin/roles-permisos', async (req, res, next) => {
    try {
      exigirAdmin(req);
      const { rows: roles } = await pool.query(
        `SELECT r.rol_id AS id, r.codigo, r.nombre, r.descripcion, r.vigente,
                COALESCE(
                  json_agg(
                    json_build_object('id', p.permiso_id, 'codigo', p.codigo, 'nombre', p.nombre, 'ambito', p.ambito)
                  ) FILTER (WHERE p.permiso_id IS NOT NULL),
                  '[]'
                ) AS permisos
         FROM sigd_org.rol_sistema r
         LEFT JOIN sigd_org.rol_permiso rp ON rp.rol_id = r.rol_id
         LEFT JOIN sigd_org.permiso_sistema p ON p.permiso_id = rp.permiso_id
         WHERE r.vigente = TRUE
         GROUP BY r.rol_id, r.codigo, r.nombre, r.descripcion, r.vigente
         ORDER BY r.codigo ASC`,
      );
      const { rows: permisos } = await pool.query(
        `SELECT permiso_id AS id, codigo, nombre, ambito
         FROM sigd_org.permiso_sistema
         ORDER BY codigo ASC`,
      );
      res.json({ roles, permisos });
    } catch (error) {
      next(error);
    }
  });

  app.put('/api/v1/admin/roles-permisos', async (req, res, next) => {
    try {
      exigirAdmin(req);
      const { rolId, permisoIds } = (req.body ?? {}) as {
        rolId?: string;
        permisoIds?: string[];
      };
      if (rolId && Array.isArray(permisoIds)) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('DELETE FROM sigd_org.rol_permiso WHERE rol_id = $1::uuid', [rolId]);
          for (const permisoId of permisoIds) {
            await client.query(
              `INSERT INTO sigd_org.rol_permiso (rol_id, permiso_id)
               VALUES ($1::uuid, $2::uuid)
               ON CONFLICT DO NOTHING`,
              [rolId, permisoId],
            );
          }
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      }
      res.json({ ok: true, mensaje: 'Matriz de permisos RBAC actualizada correctamente.' });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/v1/admin/maestras/sede', (req, res, next) => {
    try {
      exigirAdmin(req);
      res.json({
        sedes: [
          { id: '1', codigo: 'SEDE_CENTRAL', nombre: 'Sede Central Pucallpa - Av. Túpac Amaru Km. 4.5' },
          { id: '2', codigo: 'SEDE_FILIAL', nombre: 'Filial Yarinacocha' },
        ],
      });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/v1/admin/maestras/tipo-documento', async (req, res, next) => {
    try {
      exigirAdmin(req);
      const { rows } = await pool.query(
        `SELECT tipo_documental_id AS id, codigo, nombre, extension, mime_type, tamano_maximo_mb, exige_firma, vigente
         FROM sigd_doc.tipo_documento
         WHERE vigente = TRUE
         ORDER BY nombre ASC`,
      );
      res.json(rows);
    } catch (error) {
      next(error);
    }
  });

  /*
   * Alias de Interoperabilidad Frontend-Backend (Plan Maestro §4.1)
   */
  // #14: POST /api/v1/tramite/radicacion -> /api/v1/tramites/radicacion-virtual
  const routerTramites = crearRouterTramites(pool);
  app.post('/api/v1/tramite/radicacion', (req, res, next) => {
    req.url = '/tramites/radicacion-virtual';
    routerTramites(req, res, next);
  });

  app.use(errorMiddleware);

  return app;
}

export default construirApp;
