import type { Pool } from 'pg';
import type { RepositorioFoliacionRutaDoc } from './foliacion.types.js';
import { clasificarDocumentoExpediente } from '../docucore/clasificacionDocumental.util.js';

export class RepositorioPostgresFoliacionRutaDoc implements RepositorioFoliacionRutaDoc {
  constructor(private readonly pool: Pool) {}

  async existeExpediente(idExpediente: string): Promise<boolean> {
    const resultado = await this.pool.query<{ existe: boolean }>(
      'SELECT EXISTS(SELECT 1 FROM sigd_tra.expediente WHERE expediente_id = $1::uuid) AS existe',
      [idExpediente]);
    return resultado.rows[0].existe;
  }

  async listar(idExpediente: string) {
    const resultado = await this.pool.query<{
      id_documento: string;
      folio_inicio: number;
      folio_fin: number;
      total_folios: number;
      nombre: string | null;
      s3_key: string | null;
      id_requisito: string | null;
      tipo_codigo: string | null;
      tipo: string | null;
      checksum_sha256: string | null;
    }>(`
      SELECT f.id_documento::text,
             f.folio_inicio,
             f.folio_fin,
             (f.folio_fin - f.folio_inicio + 1) AS total_folios,
             da.nombre_archivo AS nombre,
             da.s3_key,
             da.id_requisito::text AS id_requisito,
             td.codigo AS tipo_codigo,
             td.nombre AS tipo,
             da.sha256 AS checksum_sha256
        FROM sigd_tra.expediente_documento_folio f
   LEFT JOIN sigd_doc.documento_adjunto da ON da.documento_adjunto_id = f.id_documento
   LEFT JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = da.tipo_documental_id
       WHERE f.expediente_id = $1::uuid
       ORDER BY f.folio_inicio ASC`, [idExpediente]);
    return resultado.rows.map((fila) => {
      const clasificado = clasificarDocumentoExpediente({
        fuenteTabla: 'documento_adjunto',
        tipoCodigoCatalogo: fila.tipo_codigo,
        tipoNombreCatalogo: fila.tipo,
        nombreArchivo: fila.nombre,
        s3Key: fila.s3_key,
        idRequisito: fila.id_requisito,
      });
      return {
        idDocumento: fila.id_documento,
        folioInicio: fila.folio_inicio,
        folioFin: fila.folio_fin,
        cantidadFolios: fila.total_folios,
        nombre: fila.nombre ?? null,
        tipo: clasificado.etiquetaTipo,
        checksumSha256: fila.checksum_sha256 ? fila.checksum_sha256.trim() : null,
      };
    });
  }
}
