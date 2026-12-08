import { Router } from 'express';
import type { Pool } from 'pg';
import { crearControladorRutaDoc, type ObtenerActorRutaDoc } from './rutadoc.controller.js';
import { RepositorioPostgresRutaDoc } from './rutadoc.repository.js';
import { ServicioRutaDoc } from './rutadoc.service.js';
import { RepositorioReversionRutaDoc } from './rutadoc.reversion.repository.js';
import { ServicioReversionRutaDoc } from './rutadoc.reversion.service.js';
import type { FolioCompensationPort, PoliticaReversionRutaDoc, PrepararCompensacionFolios } from './rutadoc.reversion.types.js';
import { actorProviderNoConfigurado, type ActorProviderRutaDoc } from './rutadoc.actor-provider.js';
import { crearControladorLecturasRutaDoc } from './lecturas.controller.js';
import { RepositorioSlaRutaDoc, ServicioSlaRutaDoc } from './sla.service.js';
import { calendarioLaboralPredeterminadoRutaDoc } from './sla.calendario.js';
import { clasificadorCcdPredeterminadoRutaDoc, ServicioCcdRutaDoc } from './ccd.service.js';
import { ServicioTrazabilidadRutaDoc } from './trazabilidad.service.js';
import { ServicioFoliacionRutaDoc } from './foliacion.service.js';
import { crearRepositoriosLecturaRutaDoc } from './lecturas.repository.js';
import { crearRouterDerivaciones } from './derivaciones.controller.js';
import { setUnidadOrganicaId, setUsuarioId } from '../../shared/request-context/request-context.js';
import { ForbiddenError, UnauthorizedError, ValidationError } from '../../shared/domain/errors/index.js';
import type { CalendarioLaboralPort } from './sla.types.js';
import type { ClasificadorCcdPort } from './ccd.types.js';
import type { DocumentoMetadataPort } from './foliacion.types.js';
import type { AuthorizationService } from '../../core/auth/authorization.service.js';
import type { OpcionesMemorandosService } from '../docucore/memorandos.service.js';
import { MotorDocumentalService } from '../docucore/motorDocumental.service.js';
import { autenticarActorDocuCore, type ActorDocuCore } from '../docucore/docucore.auth.js';
import { crearDocumentoInstitucionalSchema } from '../docucore/motorDocumental.types.js';
import { idSchema } from './rutadoc.schemas.js';

/** Montar en /api/v1. Sin IdentiCore, la resolución predeterminada deniega acceso. */
export function crearRouterRutaDoc(
  pool: Pool,
  obtenerActor?: ObtenerActorRutaDoc,
  politicaReversion?: PoliticaReversionRutaDoc,
  prepararFolios?: PrepararCompensacionFolios,
  actorProvider: ActorProviderRutaDoc = actorProviderNoConfigurado,
  folioPort?: FolioCompensationPort,
  lecturas: {
    calendarioLaboral?: CalendarioLaboralPort;
    clasificadorCcd?: ClasificadorCcdPort;
    documentoMetadata?: DocumentoMetadataPort;
    porcentajeAmarilloSlaDesde?: number;
    memorandosOptions?: OpcionesMemorandosService;
  } = {},
  authService?: AuthorizationService,
): Router {
  const router = Router();
  const motorDocumental = new MotorDocumentalService(lecturas.memorandosOptions);
  const servicio = new ServicioRutaDoc(new RepositorioPostgresRutaDoc(pool));
  const reversion = new ServicioReversionRutaDoc(
    new RepositorioReversionRutaDoc(pool),
    politicaReversion,
    prepararFolios,
    folioPort,
  );
  const proveedorActor = obtenerActor ? { obtenerActor } : actorProvider;
  const repositoriosLectura = crearRepositoriosLecturaRutaDoc(pool);
  const servicioSla = new ServicioSlaRutaDoc(
    new RepositorioSlaRutaDoc(pool),
    lecturas.calendarioLaboral ?? calendarioLaboralPredeterminadoRutaDoc,
    undefined,
    { porcentajeAmarilloDesde: lecturas.porcentajeAmarilloSlaDesde ?? 80 },
  );

  const controlador = crearControladorRutaDoc(servicio, reversion, proveedorActor, {
    sla: servicioSla,
    pool,
  });

  const controladorLecturas = crearControladorLecturasRutaDoc(
    proveedorActor,
    {
      trazabilidad: new ServicioTrazabilidadRutaDoc(repositoriosLectura.trazabilidad),
      foliacion: new ServicioFoliacionRutaDoc(repositoriosLectura.foliacion, lecturas.documentoMetadata),
      sla: servicioSla,
      ccd: new ServicioCcdRutaDoc(lecturas.clasificadorCcd ?? clasificadorCcdPredeterminadoRutaDoc),
    },
    { pool },
  );

  router.get('/expedientes', controlador.listar);
  router.get('/expedientes/clasificador-ccd', controladorLecturas.ccd);
  router.get('/expedientes/:id/contexto-documental', async (req, res, next) => {
    try {
      const actorRuta = await proveedorActor.obtenerActor(req);
      if (!actorRuta) throw new UnauthorizedError();
      const id = idSchema.parse(req.params.id);
      if (actorRuta.puedeVerExpediente) {
        const puede = await actorRuta.puedeVerExpediente(id);
        if (!puede) throw new ForbiddenError({ detail: 'No tiene permisos para consultar el contexto documental de este expediente.' });
      }
      let actorDocu: ActorDocuCore;
      if (req.get('authorization')?.startsWith('Bearer ')) {
        actorDocu = await autenticarActorDocuCore(pool, req);
      } else {
        actorDocu = {
          idUsuario: actorRuta.id,
          idPersona: actorRuta.idPersona ?? null,
          numeroDocumento: '',
          nombreCompleto: actorRuta.id,
          roles: [...actorRuta.roles],
          areasActivas: new Set(actorRuta.unidadOrganicaId ? [actorRuta.unidadOrganicaId] : []),
          contexto: 'INSTITUCIONAL',
          esMockUnitarioSinBd: true,
        };
      }
      const rawCtx = req.headers['x-contexto-operacion'];
      const ctxOp: 'INSTITUCIONAL' | 'PERSONAL' =
        (typeof rawCtx === 'string' && rawCtx.trim().toUpperCase() === 'PERSONAL') ||
        actorRuta.contextoOperacion === 'PERSONAL'
          ? 'PERSONAL'
          : 'INSTITUCIONAL';

      const ctx = await motorDocumental.obtenerContextoDocumentalExpediente(pool, actorRuta, actorDocu, ctxOp, id);
      res.status(200).json(ctx);
    } catch (err) {
      next(err);
    }
  });
  router.post('/expedientes/:id/documentos-actuacion', async (req, res, next) => {
    try {
      const actorDocu = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actorDocu.idUsuario);
      const id = idSchema.parse(req.params.id);
      const actorRuta = await proveedorActor.obtenerActor(req);
      if (actorRuta?.puedeVerExpediente) {
        const puede = await actorRuta.puedeVerExpediente(id);
        if (!puede) throw new ForbiddenError({ detail: 'No tiene permisos sobre este expediente.' });
      }
      const parsed = crearDocumentoInstitucionalSchema.safeParse({
        ...req.body,
        expediente_id: id,
      });
      if (!parsed.success) {
        throw new ValidationError({
          invalidParams: parsed.error.issues.map((i) => ({
            name: i.path.join('.'),
            reason: i.message,
          })),
        });
      }
      const documento = await motorDocumental.crearDocumentoBorrador(pool, actorDocu, parsed.data);
      res.status(201).json({
        mensaje: 'Documento institucional en borrador creado y vinculado al expediente sin modificar custodia.',
        documento,
        memorando: documento,
      });
    } catch (err) {
      next(err);
    }
  });
  router.get('/expedientes/:id/resumen', controlador.resumen);
  router.get('/expedientes/:id/trazabilidad', controladorLecturas.trazabilidad);
  router.get('/expedientes/:id/foliacion', controladorLecturas.foliacion);
  router.get('/expedientes/:id/sla-status', controladorLecturas.sla);
  router.get('/expedientes/:id', controlador.obtener);
  router.get('/expedientes/:id/documentos/:documentoId/url-archivo', controlador.obtenerUrlArchivo);
  router.get('/expedientes/:id/documentos/:documentoId/archivo', controlador.descargarArchivo);
  router.post('/expedientes/:id/revertir-actuacion', controlador.revertir);

  const derivaciones = Router();
  derivaciones.use(async (req, _res, next) => {
    try {
      const actor = await proveedorActor.obtenerActor(req);
      if (!actor) throw new UnauthorizedError();
      setUsuarioId(actor.id);
      setUnidadOrganicaId(actor.unidadOrganicaId ?? null);
      (req as any).actor = actor;
      next();
    } catch (err) {
      next(err);
    }
  });
  derivaciones.use(crearRouterDerivaciones(pool, proveedorActor, authService));
  router.use('/expedientes', derivaciones);

  return router;
}
