import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Pool } from 'pg';
import { setUsuarioId } from '../../shared/request-context/request-context.js';
import { AppError, ValidationError } from '../../shared/domain/errors/index.js';
import {
  autenticarActorDocuCore,
  validarCustodiaYEstadoExpediente,
} from './docucore.auth.js';
import {
  descargarPdfPreparadoDnie,
  DnieTrustStore,
  esModoLabCualquierDniHabilitado,
  firmarDocumentoInstitucionalServidor,
  prepararFirmaDnie,
  validarAlgoritmoYVerificarFirma,
  verificarYRegistrarFirmaDnie,
  verificarYRegistrarPdfFirmadoExterno,
} from './dnieFirma.service.js';
import {
  consultarEstadoLectorWindows,
  firmarBytesConWindowsKsp,
  leerTarjetaDnieWindows,
} from './lectorWindowsPcSc.service.js';
import type { DniePreparationStore } from './dniePreparation.store.js';

const esquemaPreparar = z.object({
  expedienteId: z.string().uuid(),
  documentoId: z.string().uuid().optional(),
  tipoActo: z.string().optional(),
});

const esquemaRegistrar = z.object({
  preparacionId: z.string().uuid(),
  expedienteId: z.string().uuid(),
  documentoId: z.string().uuid(),
  hashSha256: z.string().regex(/^[0-9a-fA-F]{64}$/),
  firmaB64: z.string().min(10),
  certificadoPem: z.string().min(20),
  algoritmo: z.string().optional(),
  proveedor: z.string().optional(),
});

const esquemaPruebaCriptografica = z.object({
  thumbprint: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{40,64}$/, 'El thumbprint debe ser hexadecimal válido.')
    .optional(),
});

const esquemaBridgeFirmar = z.object({
  hashSha256: z.string().trim().regex(/^[0-9a-fA-F]{64}$/, 'Hash SHA-256 inválido.'),
  certificadoId: z.string().trim().min(1).max(200).optional(),
  thumbprint: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{40,64}$/, 'Thumbprint inválido.')
    .optional(),
});

const esquemaRegistrarPdfExterno = z.object({
  preparacionId: z.string().uuid(),
  expedienteId: z.string().uuid(),
  documentoId: z.string().uuid(),
  pdfFirmadoB64: z.string().min(50),
});

const esquemaFirmarInstitucional = z.object({
  expedienteId: z.string().uuid(),
  preparacionId: z.string().uuid().optional(),
  documentoId: z.string().uuid().optional(),
  password: z.string().min(1, 'Debe ingresar su contraseña para autorizar la firma institucional.'),
});

function esLaboratorioHardwareLocal(): boolean {
  return (
    process.env.SIGD_LAB_MODE === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    process.env.APP_ENV !== 'production'
  );
}

export function crearRouterDnieFirma(pool: Pool, prepStore?: DniePreparationStore): Router {
  const router = Router();

  /**
   * POST /api/v1/firma/dnie/preparar
   * Exige Bearer JWT vigente, contexto INSTITUCIONAL del token (sin cabeceras cliente),
   * facultad de firma verificada en BD y custodia/estado EN_FIRMA sobre el expediente.
   */
  router.post('/preparar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
    setUsuarioId(actor.idUsuario);

    const datos = esquemaPreparar.parse(req.body);
    await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
      exigirEstadoEnFirma: true,
    });

    const resultado = await prepararFirmaDnie(
      pool,
      datos,
      actor.idUsuario,
      actor.contexto,
      actor.roles,
      prepStore,
    );

    res.status(200).json(resultado);
  });

  /**
   * POST /api/v1/firma/dnie/verificar-y-registrar
   * Verifica criptográficamente la firma X.509 y registra la evidencia canónica.
   */
  router.post('/verificar-y-registrar', async (req: Request, res: Response) => {
    const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
    setUsuarioId(actor.idUsuario);

    const datos = esquemaRegistrar.parse(req.body);
    await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
      exigirEstadoEnFirma: true,
    });

    const resultado = await verificarYRegistrarFirmaDnie(
      pool,
      datos,
      actor.idUsuario,
      actor.contexto,
      prepStore,
    );

    res.status(201).json(resultado);
  });

  /**
   * GET /api/v1/firma/dnie/preparaciones/:preparacionId/descargar-pdf
   * Descarga el PDF oficial preparado para firmarlo con ReFirma PDF / Firma Perú sin puente local.
   */
  router.get('/preparaciones/:preparacionId/descargar-pdf', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
      setUsuarioId(actor.idUsuario);

      const preparacionId = z.string().uuid().parse(req.params.preparacionId);
      const pdf = await descargarPdfPreparadoDnie(pool, preparacionId, actor.idUsuario, prepStore);

      const nombreLimpio = pdf.nombreArchivo.replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${nombreLimpio}"`);
      res.setHeader('Content-Length', pdf.buffer.length);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.status(200).send(pdf.buffer);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/v1/firma/dnie/conector-windows
   * Descarga directa y pública del Conector DNIe nativo para Windows (Conector-DNIe-Suiza.exe).
   */
  router.get('/conector-windows', (_req: Request, res: Response, next: NextFunction) => {
    try {
      const candidatos = [
        path.resolve(process.cwd(), 'src/assets/downloads/Conector-DNIe-Suiza.exe'),
        path.resolve(process.cwd(), 'backend/src/assets/downloads/Conector-DNIe-Suiza.exe'),
        '/app/backend/src/assets/downloads/Conector-DNIe-Suiza.exe',
      ];
      const rutaEjecutable = candidatos.find((ruta) => fs.existsSync(ruta));
      if (!rutaEjecutable) {
        res.status(404).json({
          code: 'CONECTOR_NO_DISPONIBLE',
          message: 'El ejecutable del Conector DNIe para Windows no se encuentra disponible.',
        });
        return;
      }

      res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
      res.setHeader('Content-Disposition', 'attachment; filename="Conector-DNIe-Suiza.exe"');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(rutaEjecutable);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/v1/firma/dnie/conector-windows/codigo-fuente
   * Expone el código fuente completo (C#) y el SHA-256 real del ejecutable Windows para auditoría previa.
   */
  router.get('/conector-windows/codigo-fuente', (req: Request, res: Response, next: NextFunction) => {
    try {
      const candidatosFuente = [
        path.resolve(process.cwd(), 'src/assets/downloads/ConectorDnieSuiza.cs'),
        path.resolve(process.cwd(), 'backend/src/assets/downloads/ConectorDnieSuiza.cs'),
        path.resolve(process.cwd(), '../tools/conector-dnie-windows/ConectorDnieSuiza.cs'),
        path.resolve(process.cwd(), 'tools/conector-dnie-windows/ConectorDnieSuiza.cs'),
        '/app/backend/src/assets/downloads/ConectorDnieSuiza.cs',
      ];
      const rutaFuente = candidatosFuente.find((ruta) => fs.existsSync(ruta));
      if (!rutaFuente) {
        res.status(404).json({
          code: 'FUENTE_CONECTOR_NO_DISPONIBLE',
          message: 'El código fuente del Conector DNIe no se encuentra disponible.',
        });
        return;
      }

      const codigoFuente = fs.readFileSync(rutaFuente, 'utf8');

      if (req.query.descargar === '1' || req.query.raw === '1') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          req.query.descargar === '1'
            ? 'attachment; filename="ConectorDnieSuiza.cs"'
            : 'inline; filename="ConectorDnieSuiza.cs"',
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).send(codigoFuente);
        return;
      }

      const candidatosExe = [
        path.resolve(process.cwd(), 'src/assets/downloads/Conector-DNIe-Suiza.exe'),
        path.resolve(process.cwd(), 'backend/src/assets/downloads/Conector-DNIe-Suiza.exe'),
        '/app/backend/src/assets/downloads/Conector-DNIe-Suiza.exe',
      ];
      const rutaExe = candidatosExe.find((ruta) => fs.existsSync(ruta));
      let sha256Ejecutable: string | null = null;
      let tamanoBytes = 0;
      if (rutaExe) {
        const exeBytes = fs.readFileSync(rutaExe);
        sha256Ejecutable = crypto.createHash('sha256').update(exeBytes).digest('hex');
        tamanoBytes = exeBytes.length;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        nombreArchivo: 'ConectorDnieSuiza.cs',
        ejecutable: 'Conector-DNIe-Suiza.exe',
        sha256Ejecutable,
        tamanoBytes,
        compilador: 'csc.exe (.NET Framework 4.x /target:winexe)',
        repositorioUrl:
          'https://github.com/rhtf-92/SIGD/blob/B_GERIC/tools/conector-dnie-windows/ConectorDnieSuiza.cs',
        codigoFuente,
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/v1/firma/dnie/registrar-pdf-firmado
   * Verifica PAdES/PKCS#7 real contra el PDF preparado original y registra evidencia WORM.
   */
  router.post('/registrar-pdf-firmado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
      setUsuarioId(actor.idUsuario);

      const datos = esquemaRegistrarPdfExterno.parse(req.body);
      await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
        exigirEstadoEnFirma: true,
      });

      const resultado = await verificarYRegistrarPdfFirmadoExterno(
        pool,
        datos,
        actor.idUsuario,
        actor.contexto,
        prepStore,
      );

      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/v1/firma/dnie/firmar-institucional
   * Firma digital en el servidor con certificado institucional (previa verificación de contraseña y facultad).
   */
  router.post('/firmar-institucional', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
      setUsuarioId(actor.idUsuario);

      const datos = esquemaFirmarInstitucional.parse(req.body);
      await validarCustodiaYEstadoExpediente(pool, actor, datos.expedienteId, {
        exigirEstadoEnFirma: true,
      });

      const resultado = await firmarDocumentoInstitucionalServidor(
        pool,
        datos,
        actor.idUsuario,
        actor.contexto,
        actor.roles,
        prepStore,
      );

      res.status(201).json(resultado);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/v1/firma/dnie/estado-lector
   * Sondeo nativo de Windows PC/SC (winscard.dll) + almacén X.509 CurrentUser\My.
   */
  router.get('/estado-lector', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);
      const estado = await consultarEstadoLectorWindows();
      res.status(200).json(estado);
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/v1/firma/dnie/leer-tarjeta
   * Lee certificado público en chip PC/SC sin PIN y lo cruza con sigd_auth.persona si existe.
   */
  router.get('/leer-tarjeta', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);

      const dniQuery = typeof req.query.dni === 'string' ? req.query.dni.trim() : '';
      if (dniQuery && !/^\d{6,8}$/.test(dniQuery)) {
        throw new ValidationError({
          invalidParams: [
            {
              name: 'dni',
              reason: 'El filtro opcional debe contener 6 dígitos (CAN) u 8 dígitos (DNI).',
            },
          ],
        });
      }

      const lectura = await leerTarjetaDnieWindows(dniQuery || undefined);
      if (lectura.titular?.dni) {
        const resPadron = await pool.query<{
          nombres: string | null;
          apellidos: string | null;
          fecha_nacimiento: string | null;
          sexo: string | null;
          correo: string | null;
          telefono: string | null;
          roles_institucionales: string | null;
        }>(
          `SELECT pn.nombres,
                  pn.apellidos,
                  pn.fecha_nacimiento::text AS fecha_nacimiento,
                  pn.sexo,
                  pn.correo,
                  pn.telefono,
                  (SELECT string_agg(DISTINCT rs.nombre, ', ' ORDER BY rs.nombre)
                     FROM sigd_auth.cuenta_usuario cu
                     JOIN sigd_org.usuario_rol ur ON ur.id_usuario = cu.id_usuario
                     JOIN sigd_org.rol_sistema rs ON rs.rol_id = ur.rol_id
                    WHERE cu.id_persona = p.id_persona
                      AND ur.vigente_desde <= clock_timestamp()
                      AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > clock_timestamp())
                  ) AS roles_institucionales
             FROM sigd_auth.persona p
             LEFT JOIN sigd_auth.persona_natural pn ON pn.id_persona = p.id_persona
            WHERE p.tipo = 'NATURAL'
              AND p.id_documento = $1
            LIMIT 1`,
          [lectura.titular.dni],
        );

        const row = resPadron.rows[0];
        if (row) {
          lectura.titular.encontradoEnPadron = true;
          lectura.titular.rolInstitucional = row.roles_institucionales || 'Persona registrada en SIGD';
          if (!lectura.titular.nombres && row.nombres) lectura.titular.nombres = row.nombres;
          if (!lectura.titular.correo && row.correo) lectura.titular.correo = row.correo;
          if (!lectura.titular.celular && row.telefono) lectura.titular.celular = row.telefono;
          if (!lectura.titular.fechaNacimiento && row.fecha_nacimiento) {
            lectura.titular.fechaNacimiento = row.fecha_nacimiento;
          }
          if (!lectura.titular.sexo && row.sexo) lectura.titular.sexo = row.sexo;
        } else {
          lectura.titular.encontradoEnPadron = false;
        }
      }

      res.status(200).json(lectura);
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/v1/firma/dnie/prueba-criptografica
   * Firma un desafío efímero mediante Windows KSP (solicita PIN al usuario vía CredUI).
   */
  router.post('/prueba-criptografica', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req);
      setUsuarioId(actor.idUsuario);

      const parse = esquemaPruebaCriptografica.safeParse(req.body ?? {});
      if (!parse.success) {
        throw new ValidationError({
          invalidParams: parse.error.issues.map((i) => ({
            name: i.path.join('.') || 'body',
            reason: i.message,
          })),
        });
      }

      const desafio = `SIGD-KSP-TEST|${actor.idUsuario}|${crypto.randomUUID()}|${new Date().toISOString()}`;
      const firmado = await firmarBytesConWindowsKsp({
        payloadBytes: Buffer.from(desafio, 'utf8'),
        thumbprint: parse.data.thumbprint,
      });

      const certObj = new crypto.X509Certificate(firmado.certificadoPem);
      const firmaOk = validarAlgoritmoYVerificarFirma(
        firmado.hashSha256,
        firmado.firmaB64,
        certObj,
        firmado.algoritmo,
      );
      if (!firmaOk) {
        throw new AppError({
          status: 422,
          code: 'FIRMA_HARDWARE_NO_VERIFICABLE',
          message: 'La firma devuelta por el chip no superó la verificación criptográfica RSA-SHA256.',
        });
      }

      if (esLaboratorioHardwareLocal()) {
        DnieTrustStore.registrarThumbprintHardwareVerificado(firmado.thumbprint);
      }

      res.status(200).json({
        ok: true,
        lectorNombre: firmado.lectorNombre,
        instanciaUsbActiva: firmado.instanciaUsbActiva,
        desafio,
        hashSha256: firmado.hashSha256,
        algoritmo: firmado.algoritmo,
        autoridadCertificadora: firmado.issuer,
        thumbprintCa: certObj.fingerprint256.replace(/:/g, '').toLowerCase(),
        estadoVerificacion: 'VERIFICADA_RSA_SHA256_WINDOWS_KSP',
        fechaPrueba: new Date().toISOString(),
        firmaBase64Local: firmado.firmaB64,
        firmante: {
          dni: firmado.dni,
          nombre: firmado.nombreCompleto,
          certificadoThumbprint: firmado.thumbprint,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * GET /api/v1/firma/dnie/bridge/estado
   * Contrato compatible con LocalBridgeDniProvider del frontend.
   */
  router.get('/bridge/estado', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { soloLectura: true });
      setUsuarioId(actor.idUsuario);

      const estado = await consultarEstadoLectorWindows();
      let estadoBridge:
        | 'LECTOR_NO_PRESENTE'
        | 'LECTOR_PRESENTE_SIN_TARJETA'
        | 'TARJETA_PRESENTE'
        | 'CERTIFICADO_VALIDO'
        | 'BRIDGE_NO_DISPONIBLE' = 'LECTOR_NO_PRESENTE';

      if (estado.estado === 'ENTORNO_SIN_PCSC_WINDOWS') {
        estadoBridge = 'BRIDGE_NO_DISPONIBLE';
      } else if (estado.estado === 'LECTOR_NO_PRESENTE') {
        estadoBridge = 'LECTOR_NO_PRESENTE';
      } else if (estado.estado === 'CERTIFICADO_VALIDO') {
        estadoBridge = 'CERTIFICADO_VALIDO';
      } else if (estado.estado === 'TARJETA_PRESENTE') {
        estadoBridge = 'TARJETA_PRESENTE';
      } else {
        estadoBridge = 'LECTOR_PRESENTE_SIN_TARJETA';
      }

      res.status(200).json({
        estado: estadoBridge,
        mensaje: estado.mensaje,
        lectorNombre: estado.lectorNombre ?? undefined,
        tarjetaDetectada: estado.tarjetaDetectada,
        certificados: estado.certificados.map((c) => ({
          id: c.id,
          subject: c.subject,
          issuer: c.issuer,
          serialNumber: c.serialNumber,
          thumbprint: c.thumbprint,
          validFrom: c.validFrom,
          validTo: c.validTo,
          dni: c.dni,
          nombreCompleto: c.nombreCompleto,
          algoritmo: c.algoritmo,
          esVigente: c.esVigente,
          pem: c.pem,
        })),
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * POST /api/v1/firma/dnie/bridge/firmar
   * Contrato compatible con LocalBridgeDniProvider.firmarHash(hashHex, certId).
   * Firma los 32 bytes crudos del hashSha256 mediante Windows SmartCard KSP (CredUI PIN nativo).
   */
  router.post('/bridge/firmar', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const actor = await autenticarActorDocuCore(pool, req, { requiereFacultadFirma: true });
      setUsuarioId(actor.idUsuario);

      const parse = esquemaBridgeFirmar.safeParse(req.body);
      if (!parse.success) {
        throw new ValidationError({
          invalidParams: parse.error.issues.map((i) => ({
            name: i.path.join('.') || 'body',
            reason: i.message,
          })),
        });
      }

      const thumbObjetivo =
        parse.data.thumbprint?.toLowerCase() ??
        (parse.data.certificadoId && /^[0-9a-f]{40,64}$/i.test(parse.data.certificadoId)
          ? parse.data.certificadoId.toLowerCase()
          : undefined);

      // Validar titularidad DNI ANTES de disparar el diálogo de PIN de Windows (evita consumir intentos de PIN).
      const estadoPre = await consultarEstadoLectorWindows();
      if (!estadoPre.lectorConectado || !estadoPre.tarjetaDetectada || estadoPre.certificados.length === 0) {
        throw new AppError({
          status: 409,
          code: estadoPre.lectorConectado ? 'TARJETA_DNIE_NO_INSERTADA' : 'LECTOR_NO_DETECTADO',
          message: estadoPre.mensaje,
        });
      }

      const certSeleccionado =
        estadoPre.certificados.find((c) => thumbObjetivo && c.thumbprint.toLowerCase() === thumbObjetivo) ??
        estadoPre.certificados.find((c) => c.esFirmaDnie) ??
        estadoPre.certificados[0];

      if (
        !esModoLabCualquierDniHabilitado() &&
        certSeleccionado?.dni &&
        actor.numeroDocumento &&
        certSeleccionado.dni !== actor.numeroDocumento.trim()
      ) {
        throw new AppError({
          status: 422,
          code: 'IDENTIDAD_NO_COINCIDE',
          message: `El DNIe insertado (${certSeleccionado.dni}) no coincide con el documento del usuario autenticado (${actor.numeroDocumento}).`,
        });
      }

      const payloadBytes = Buffer.from(parse.data.hashSha256, 'hex');
      const firmado = await firmarBytesConWindowsKsp({
        payloadBytes,
        thumbprint: certSeleccionado?.thumbprint ?? thumbObjetivo,
      });

      const certObj = new crypto.X509Certificate(firmado.certificadoPem);
      const firmaValida = validarAlgoritmoYVerificarFirma(
        parse.data.hashSha256,
        firmado.firmaB64,
        certObj,
        firmado.algoritmo,
      );
      if (!firmaValida) {
        throw new AppError({
          status: 422,
          code: 'FIRMA_HARDWARE_NO_VERIFICABLE',
          message: 'La firma generada por el lector no supera la verificación RSA-SHA256 local.',
        });
      }

      if (esLaboratorioHardwareLocal()) {
        DnieTrustStore.registrarThumbprintHardwareVerificado(firmado.thumbprint);
      }

      res.status(200).json({
        hashSha256: parse.data.hashSha256.toLowerCase(),
        firmaB64: firmado.firmaB64,
        certificadoPem: firmado.certificadoPem,
        algoritmo: firmado.algoritmo,
        proveedor: 'WINDOWS_SMARTCARD_KSP',
        thumbprint: firmado.thumbprint,
        dniTitular: firmado.dni,
        nombreTitular: firmado.nombreCompleto,
        lectorNombre: firmado.lectorNombre,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
