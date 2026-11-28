import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

export interface ItemProyectoProductivo {
  concepto: string;
  descripcion: string[];
  monto: number | string;
  observacionPrecio?: string;
}

export interface CategoriaProyectoProductivo {
  rubro: string;
  subRubro?: string;
  baseLegal?: string;
  cuentaBancaria?: string;
  items: ItemProyectoProductivo[];
}

export interface ResultadoImportacionCatalogo {
  creados: number;
  omitidos: number;
  codigosCreados: string[];
}

/** Importa únicamente bienes y servicios productivos sin publicar ni sobrescribir. */
export class ImportadorCatalogoInstitucional {
  constructor(private readonly pool: Pool) {}

  async importarProyectosProductivos(
    categorias: readonly CategoriaProyectoProductivo[],
    actorId: string,
    motivo: string,
  ): Promise<ResultadoImportacionCatalogo> {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const resultado: ResultadoImportacionCatalogo = { creados: 0, omitidos: 0, codigosCreados: [] };

      for (const [indiceCategoria, categoria] of categorias.entries()) {
        for (const [indiceItem, item] of categoria.items.entries()) {
          const codigo = `SUIZA-BSP-${String(indiceCategoria + 1).padStart(2, '0')}-${String(indiceItem + 1).padStart(2, '0')}`;
          const existente = await cliente.query<{ catalogo_id: string }>(
            'SELECT catalogo_id FROM sigd_doc.catalogo_institucional WHERE codigo = $1 FOR UPDATE', [codigo],
          );
          if (existente.rowCount) { resultado.omitidos += 1; continue; }

          const catalogo = await cliente.query<{ catalogo_id: string }>(
            `INSERT INTO sigd_doc.catalogo_institucional
               (codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente)
             VALUES ($1, $2, 'BIEN_SERVICIO_PRODUCTIVO', $3, $4, $5, $6, FALSE)
             RETURNING catalogo_id`,
            [codigo, item.concepto, categoria.rubro, categoria.subRubro ?? null,
              'Gestión de Recursos Propios y Actividades Productivas', 'Dirección General / Unidad Administrativa'],
          );
          const catalogoId = catalogo.rows[0].catalogo_id;
          const montoTexto = typeof item.monto === 'number' ? `S/. ${item.monto.toFixed(2)}` : item.monto;
          const tarifas = [{ monto_original: item.monto, monto_texto: montoTexto, observacion_precio: item.observacionPrecio ?? null, cuenta_bancaria: categoria.cuentaBancaria ?? null }];
          const version = await cliente.query<{ version_id: string }>(
            `INSERT INTO sigd_doc.catalogo_institucional_version
               (catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente, motivo, vigente_desde, creado_por)
             VALUES ($1, 1, $2::jsonb, $3::jsonb, $4, $5, $6, $7, CURRENT_DATE, $8)
             RETURNING version_id`,
            [catalogoId, JSON.stringify(item.descripcion), JSON.stringify(tarifas), montoTexto, categoria.baseLegal ?? null,
              'frontend/src/data/datos_de_proyectos_productivos.ts', motivo, actorId],
          );
          await this.auditar(cliente, catalogoId, version.rows[0].version_id, actorId, motivo, { codigo, categoria, item, publicado: false });
          resultado.creados += 1;
          resultado.codigosCreados.push(codigo);
        }
      }
      await cliente.query('COMMIT');
      return resultado;
    } catch (error) {
      await cliente.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally { cliente.release(); }
  }

  private async auditar(cliente: PoolClient, catalogoId: string, versionId: string, actorId: string, motivo: string, datos: unknown): Promise<void> {
    await cliente.query(
      `INSERT INTO sigd_doc.catalogo_institucional_auditoria
       (catalogo_id, version_id, operacion, usuario_id, motivo, datos_despues, correlation_id)
       VALUES ($1, $2, 'CREAR_CATALOGO', $3, $4, $5::jsonb, $6::uuid)`,
      [catalogoId, versionId, actorId, motivo, JSON.stringify(datos), crypto.randomUUID()],
    );
    await cliente.query(
      `INSERT INTO sigd_doc.catalogo_institucional_auditoria
       (catalogo_id, version_id, operacion, usuario_id, motivo, datos_despues, correlation_id)
       VALUES ($1, $2, 'CREAR_VERSION', $3, $4, $5::jsonb, $6::uuid)`,
      [catalogoId, versionId, actorId, motivo, JSON.stringify(datos), crypto.randomUUID()],
    );
  }
}
