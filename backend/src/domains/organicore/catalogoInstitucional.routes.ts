import { Router } from 'express';
import type { Pool } from 'pg';
import { requerirPermiso } from '../../core/auth/rbac.guard.js';
import {
  agregarConceptoBorrador,
  cambiarEstado,
  cambiarEstadoBorrador,
  compararCualquiera,
  compararPublicaciones,
  crearCatalogo,
  crearEdicionAnual,
  crearNuevaVersion,
  crearVersion,
  descartarBorrador,
  editarCatalogo,
  editarConceptoBorrador,
  exportarCatalogoExcel,
  exportarCatalogoPdf,
  listarAuditoriaCatalogo,
  listarCatalogoAdministrativo,
  listarCatalogoPublico,
  listarEdicionesYVersiones,
  listarPublicacionesCatalogo,
  listarVersionesCatalogo,
  obtenerBorrador,
  obtenerPublicacionDetalle,
  obtenerPublicacionVigente,
  prepararPublicacion,
  prepararPublicacionBorrador,
  publicarCatalogoCompleto,
  publicarConResolucion,
  restaurarConceptoBorrador,
  retirarConceptoBorrador,
} from './catalogoInstitucional.controller.js';
import { CatalogoInstitucionalService } from './catalogoInstitucional.service.js';

export function crearRouterCatalogoInstitucional(pool: Pool) {
  const r = Router(),
    s = new CatalogoInstitucionalService(pool);

  // Consulta pública
  r.get('/catalogos-institucionales', listarCatalogoPublico(s));

  // Versionado anual, revisiones continuas y borradores institucionales
  r.get(
    '/admin/catalogo-tupa/ediciones',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    listarEdicionesYVersiones(s),
  );
  r.post(
    '/admin/catalogo-tupa/ediciones',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    crearEdicionAnual(s),
  );
  r.post(
    '/admin/catalogo-tupa/versiones-revision',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    crearNuevaVersion(s),
  );
  r.get(
    '/admin/catalogo-tupa/comparar-avanzado',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    compararCualquiera(s),
  );
  r.post(
    '/admin/catalogo-tupa/publicar-resolucion',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    publicarConResolucion(s),
  );

  r.get(
    '/admin/catalogo-tupa/borradores/:borradorId',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    obtenerBorrador(s),
  );
  r.post(
    '/admin/catalogo-tupa/borradores/:borradorId/conceptos',
    requerirPermiso(pool, 'CATALOGO_CONCEPTO_CREAR'),
    agregarConceptoBorrador(s),
  );
  r.patch(
    '/admin/catalogo-tupa/borradores/:borradorId/conceptos/:itemId',
    requerirPermiso(pool, 'CATALOGO_METADATOS_EDITAR'),
    editarConceptoBorrador(s),
  );
  r.delete(
    '/admin/catalogo-tupa/borradores/:borradorId/conceptos/:itemId',
    requerirPermiso(pool, 'CATALOGO_ESTADO_GESTIONAR'),
    retirarConceptoBorrador(s),
  );
  r.post(
    '/admin/catalogo-tupa/borradores/:borradorId/conceptos/:itemId/restaurar',
    requerirPermiso(pool, 'CATALOGO_ESTADO_GESTIONAR'),
    restaurarConceptoBorrador(s),
  );
  r.patch(
    '/admin/catalogo-tupa/borradores/:borradorId/estado',
    requerirPermiso(pool, 'CATALOGO_ESTADO_GESTIONAR'),
    cambiarEstadoBorrador(s),
  );
  r.post(
    '/admin/catalogo-tupa/borradores/:borradorId/descartar',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    descartarBorrador(s),
  );
  r.post(
    '/admin/catalogo-tupa/borradores/:borradorId/preparar',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    prepararPublicacionBorrador(s),
  );

  // Versionado completo institucional TUPA (rutas específicas antes de rutas con :id)
  r.get(
    '/admin/catalogo-tupa/publicaciones',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    listarPublicacionesCatalogo(s),
  );
  r.get(
    '/admin/catalogo-tupa/publicaciones/vigente',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    obtenerPublicacionVigente(s),
  );
  r.get(
    '/admin/catalogo-tupa/preparar-publicacion',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    prepararPublicacion(s),
  );
  r.get(
    '/admin/catalogo-tupa/comparar',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    compararPublicaciones(s),
  );
  r.get(
    '/admin/catalogo-tupa/auditoria',
    requerirPermiso(pool, 'CATALOGO_AUDITORIA_LEER'),
    listarAuditoriaCatalogo(s),
  );
  r.get(
    '/admin/catalogo-tupa/exportar/pdf',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    exportarCatalogoPdf(s),
  );
  r.get(
    '/admin/catalogo-tupa/exportar/excel',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    exportarCatalogoExcel(s),
  );
  r.get(
    '/admin/catalogo-tupa/publicaciones/:id',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    obtenerPublicacionDetalle(s),
  );
  r.post(
    '/admin/catalogo-tupa/publicaciones',
    requerirPermiso(pool, 'CATALOGO_PUBLICACION_GESTIONAR'),
    publicarCatalogoCompleto(s),
  );

  // Catálogo administrativo y conceptos individuales (existente y conservado)
  r.get('/admin/catalogo-tupa', requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'), listarCatalogoAdministrativo(s));
  r.get(
    '/admin/catalogo-tupa/:id/versiones',
    requerirPermiso(pool, 'CATALOGO_ADMIN_LEER'),
    listarVersionesCatalogo(s),
  );
  r.post('/admin/catalogo-tupa', requerirPermiso(pool, 'CATALOGO_CONCEPTO_CREAR'), crearCatalogo(s));
  r.patch('/admin/catalogo-tupa/:id', requerirPermiso(pool, 'CATALOGO_METADATOS_EDITAR'), editarCatalogo(s));
  r.post('/admin/catalogo-tupa/:id/versiones', requerirPermiso(pool, 'CATALOGO_VERSION_CREAR'), crearVersion(s));
  r.patch(
    '/admin/catalogo-tupa/:id/estado',
    (q, p, n) =>
      requerirPermiso(
        pool,
        Object.hasOwn(q.body ?? {}, 'version_publicada_id')
          ? 'CATALOGO_PUBLICACION_GESTIONAR'
          : 'CATALOGO_ESTADO_GESTIONAR',
      )(q, p, n),
    cambiarEstado(s),
  );

  return r;
}
