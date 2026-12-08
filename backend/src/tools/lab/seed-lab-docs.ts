import crypto from 'node:crypto';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { crearPool } from '../../database.js';
import { obtenerConfiguracionS3 } from '../../config/s3.config.js';
import { RadicacionVirtualService } from '../../domains/tramicore/radicacionVirtual.service.js';
import type { ActorDocuCore } from '../../domains/docucore/docucore.auth.js';
import { MotorDocumentalService } from '../../domains/docucore/motorDocumental.service.js';
import { cargarYValidarEntornoLab } from './envLab.js';
import { validarAislamientoLaboratorio } from './labIsolationGuard.js';

async function generarPdfSinteticoLab(texto: string): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595.28, 841.89]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  page.drawText('SIGD IESTP SUIZA — LABORATORIO AISLADO RBAC-01', { x: 50, y: 780, size: 13, font });
  page.drawText('DOCUMENTO SINTETICO DE PRUEBA (SIN VALIDEZ OFICIAL)', { x: 50, y: 758, size: 10, font });
  page.drawText(texto, { x: 50, y: 720, size: 10, font });
  return Buffer.from(await pdf.save());
}

async function resolverActorDocuCoreLab(pool: Pool, usuario: string): Promise<ActorDocuCore> {
  const resUser = await pool.query<{
    id_usuario: string;
    id_persona: string | null;
    numero_documento: string | null;
    nombre_completo: string;
    area_id: string | null;
  }>(
    `SELECT cu.id_usuario::text,
            cu.id_persona::text,
            p.id_documento AS numero_documento,
            COALESCE(pn.nombre_completo, cu.usuario) AS nombre_completo,
            pu.area_id::text AS area_id
       FROM sigd_auth.cuenta_usuario cu
  LEFT JOIN sigd_auth.persona p ON p.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
  LEFT JOIN sigd_auth.perfil_usuario pu ON pu.id_usuario = cu.id_usuario
      WHERE cu.usuario = $1
      LIMIT 1`,
    [usuario],
  );
  const fila = resUser.rows[0];
  if (!fila) {
    throw new Error(`[SEED_DOCS_LAB] Cuenta sintética no encontrada: ${usuario}`);
  }

  const rolesRes = await pool.query<{ codigo: string; area_id: string | null }>(
    `SELECT UPPER(r.codigo) AS codigo, ur.area_id::text
       FROM sigd_org.usuario_rol ur
       JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
      WHERE ur.id_usuario = $1::uuid`,
    [fila.id_usuario],
  );

  const areas = new Set<string>();
  if (fila.area_id) areas.add(fila.area_id);
  for (const r of rolesRes.rows) {
    if (r.area_id) areas.add(r.area_id);
  }

  return {
    idUsuario: fila.id_usuario,
    idPersona: fila.id_persona,
    numeroDocumento: fila.numero_documento ?? '',
    nombreCompleto: fila.nombre_completo,
    roles: [...new Set(rolesRes.rows.map((r) => r.codigo))],
    areasActivas: areas,
    contexto: 'INSTITUCIONAL',
    esMockUnitarioSinBd: false,
  };
}

export async function ejecutarSeedDocumentalLab(poolParam?: Pool): Promise<{
  expedienteId: string;
  cut: string;
  documentosIds: { memorando: string; informe: string; proveido: string };
}> {
  if (!poolParam) {
    cargarYValidarEntornoLab();
  } else {
    validarAislamientoLaboratorio(process.env);
  }

  const pool = poolParam ?? crearPool(process.env.DATABASE_URL!);

  try {
    // Verificar áreas clave
    const areasRes = await pool.query<{ area_id: string; codigo: string }>(
      `SELECT area_id::text, codigo FROM sigd_org.area WHERE codigo IN ('DIR', 'SDA', 'MP')`,
    );
    const areaMap = new Map(areasRes.rows.map((a) => [a.codigo, a.area_id]));
    const dirId = areaMap.get('DIR');
    const sdaId = areaMap.get('SDA');
    const mpId = areaMap.get('MP');
    if (!dirId || !sdaId || !mpId) {
      throw new Error('[SEED_DOCS_LAB] Faltan áreas base DIR/SDA/MP en sigd_lab.');
    }

    // Buscar ciudadano sintético
    const ciuRes = await pool.query<{ id_usuario: string; id_persona: string; nombre: string; correo: string }>(
      `SELECT cu.id_usuario::text, cu.id_persona::text,
              COALESCE(pn.nombre_completo, cu.usuario) AS nombre,
              cu.correo
         FROM sigd_auth.cuenta_usuario cu
    LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = cu.id_persona
        WHERE cu.usuario = 'ciudadano_lab'
        LIMIT 1`,
    );
    const ciu = ciuRes.rows[0];
    if (!ciu) {
      throw new Error('[SEED_DOCS_LAB] Debe ejecutar primero seed-lab-isolated (falta ciudadano_lab).');
    }

    // 1. Subir PDF sintético inicial al bucket exclusivo de expedientes de laboratorio y radicar expediente
    const s3Cfg = obtenerConfiguracionS3();
    const s3Client = new S3Client({
      endpoint: s3Cfg.endpoint,
      region: s3Cfg.region,
      credentials: { accessKeyId: s3Cfg.accessKey, secretAccessKey: s3Cfg.secretKey },
      forcePathStyle: s3Cfg.forcePathStyle,
    });

    const expExistente = await pool.query<{ expediente_id: string; codigo_expediente: string }>(
      `SELECT expediente_id::text, codigo_expediente
         FROM sigd_tra.expediente
        WHERE asunto LIKE '[LABORATORIO]%' OR id_usuario_creador = $1::uuid
        ORDER BY fecha_radicacion ASC
        LIMIT 1`,
      [ciu.id_usuario],
    ).catch(() => ({ rows: [] as Array<{ expediente_id: string; codigo_expediente: string }> }));

    let expedienteId: string;
    let cut: string;

    if (expExistente.rows.length > 0) {
      expedienteId = expExistente.rows[0].expediente_id;
      cut = expExistente.rows[0].codigo_expediente;
    } else {
      const pdfBytes = await generarPdfSinteticoLab('Expediente sintetico inicial para pruebas RBAC-01');
      const sha256 = crypto.createHash('sha256').update(pdfBytes).digest('hex');
      const storagePath = 'presentados/lab-init/solicitud_sintetica_lab.pdf';

      await s3Client.send(
        new PutObjectCommand({
          Bucket: s3Cfg.bucket,
          Key: storagePath,
          Body: pdfBytes,
          ContentType: 'application/pdf',
        }),
      );

      const radicacionSvc = new RadicacionVirtualService(pool);
      const rad = await radicacionSvc.radicar({
        asunto: '[LABORATORIO] Solicitud sintética inicial para pruebas documentales y RBAC',
        idPersona: ciu.id_persona,
        idUsuarioCreador: ciu.id_usuario,
        nombreSolicitante: ciu.nombre,
        correo: ciu.correo,
        totalFolios: 1,
        canalIngreso: 'MESA_VIRTUAL',
        documentos: [
          {
            nombreArchivo: 'solicitud_sintetica_lab.pdf',
            contentType: 'application/pdf',
            tamanoBytes: pdfBytes.length,
            hashSha256: sha256,
            storagePath,
          },
        ],
      });
      expedienteId = rad.expedienteId;
      cut = rad.cut;
    }

    // 2. Casos sintéticos iniciales DocuCore (en BORRADOR editable, 0 correlativos oficiales consumidos)
    const actorEsp = await resolverActorDocuCoreLab(pool, 'especialista_lab');
    const actorMp = await resolverActorDocuCoreLab(pool, 'mesa_partes_lab');
    const motorService = new MotorDocumentalService(s3Client);

    const docsActuales = await pool.query<{ documento_interno_id: string; tipo_codigo: string }>(
      `SELECT di.documento_interno_id::text, td.codigo AS tipo_codigo
         FROM sigd_doc.documento_interno di
         JOIN sigd_doc.tipo_documento td ON td.tipo_documental_id = di.tipo_documental_id`,
    );
    const docPorTipo = new Map(docsActuales.rows.map((d) => [d.tipo_codigo, d.documento_interno_id]));

    let memoId = docPorTipo.get('MEM');
    if (!memoId) {
      const memo = await motorService.crearDocumentoBorrador(pool, actorEsp, {
        tipo_documental_codigo: 'MEM',
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: '[LABORATORIO] Memorando general editable de prueba (sin validez oficial)',
        referencia: `REF-LAB-${cut}`,
        cuerpo: 'Documento sintético de laboratorio creado en borrador para pruebas de edición, vista previa A4, firma simulada y notificación en Mailpit.',
        remitente_cargo: 'Especialista Académico [LABORATORIO]',
      });
      memoId = memo.documento_interno_id;
    }

    let infId = docPorTipo.get('INF');
    if (!infId) {
      const inf = await motorService.crearDocumentoBorrador(pool, actorEsp, {
        tipo_documental_codigo: 'INF',
        area_emisora_id: sdaId,
        area_destinataria_id: dirId,
        asunto: '[LABORATORIO] Informe académico sintético con tabla enriquecida',
        referencia: cut,
        cuerpo: 'I. OBJETO: Verificar comportamiento del editor enriquecido.\nII. CONCLUSIÓN: Caso sintético válido solo para pruebas de laboratorio.',
        contenido_estructurado: {
          type: 'doc',
          content: [
            {
              type: 'heading',
              attrs: { level: 2, textAlign: 'left' },
              content: [{ type: 'text', text: 'I. ANTECEDENTES DE LABORATORIO' }],
            },
            {
              type: 'paragraph',
              attrs: { textAlign: 'justify' },
              content: [
                { type: 'text', text: 'Este informe pertenece exclusivamente al entorno aislado ' },
                { type: 'text', text: 'sigd_lab', marks: [{ type: 'bold' }] },
                { type: 'text', text: ' y no posee numeración ni validez oficial.' },
              ],
            },
            {
              type: 'bulletList',
              content: [
                {
                  type: 'listItem',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Validación visual PDF A4 sincronizada' }] }],
                },
                {
                  type: 'listItem',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Trazabilidad aislada en buckets de laboratorio' }] }],
                },
              ],
            },
            {
              type: 'table',
              content: [
                {
                  type: 'tableRow',
                  content: [
                    { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Componente' }] }] },
                    { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Estado Lab' }] }] },
                  ],
                },
                {
                  type: 'tableRow',
                  content: [
                    { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'PostgreSQL / MinIO' }] }] },
                    { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Aislado' }] }] },
                  ],
                },
              ],
            },
          ],
        },
        remitente_cargo: 'Especialista Académico [LABORATORIO]',
      });
      infId = inf.documento_interno_id;
    }

    let provId = docPorTipo.get('PROV');
    if (!provId) {
      const prov = await motorService.crearDocumentoBorrador(pool, actorMp, {
        tipo_documental_codigo: 'PROV',
        area_emisora_id: mpId,
        area_destinataria_id: sdaId,
        expediente_id: expedienteId,
        asunto: `[LABORATORIO] Proveído sintético vinculado a ${cut}`,
        referencia: cut,
        cuerpo: 'Proveído de laboratorio preparado para probar vinculación con expediente y derivación documental sin firma física.',
        remitente_cargo: 'Operador Mesa de Partes [LABORATORIO]',
      });
      provId = prov.documento_interno_id;
    }

    console.log(
      `[SEED_DOCS_LAB] Casos sintéticos iniciales listos: CUT=${cut} | MEM=${memoId} | INF=${infId} | PROV=${provId} (0 numeraciones oficiales).`,
    );

    return {
      expedienteId,
      cut,
      documentosIds: {
        memorando: memoId,
        informe: infId,
        proveido: provId,
      },
    };
  } finally {
    if (!poolParam) {
      await pool.end();
    }
  }
}

const esDirecto =
  process.argv[1]?.endsWith('seed-lab-docs.ts') ||
  process.argv[1]?.endsWith('seed-lab-docs.js');

if (esDirecto) {
  ejecutarSeedDocumentalLab().catch((err) => {
    console.error('[SEED_DOCS_LAB] Error:', err);
    process.exit(1);
  });
}
