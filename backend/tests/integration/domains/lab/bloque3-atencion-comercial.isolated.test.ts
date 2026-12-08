/**
 * Suite Integral E2E — Bloque 3: Atención de Solicitudes Comerciales y Productivas (`sigd_lab`)
 * Pilotos: `p3-fila-01` (Venta de patos pichones -> COORD_PAGR, representativo de `p2-fila-10` y `p3-fila-01..07`) y `p2-fila-09` (Venta de mangos -> COORD_MFOR directo vía M80).
 *
 * REGLAS DE INTEGRIDAD:
 * - Ejecución EXCLUSIVA contra `sigd_lab` (`RBAC_STRICT_MODE=true`). JAMÁS modifica `sigd_prueba`.
 * - Cierra todos los recursos (`pool.end()`, `cerrarRecursosApp(app)`) sin `process.exit(0)`.
 */

import { execFileSync } from 'node:child_process';
import request from 'supertest';
import { cargarYValidarEntornoLab } from '../../../../src/tools/lab/envLab.js';
import { construirApp, cerrarRecursosApp } from '../../../../src/app.js';
import { crearPool } from '../../../../src/database.js';
import { BusSse } from '../../../../src/modules/corelink/sseStream.service.js';
import { OutboxWorker } from '../../../../src/audit/outbox-worker.js';
import { crearDespachadorPorDefecto } from '../../../../src/audit/despachador-notificaciones.js';
import { resolverReglasProcedimientoTupa } from '../../../../src/domains/tramicore/tupa.catalogo-reglas.js';
import { AtencionComercialService } from '../../../../src/domains/tramicore/atencionComercial.service.js';

interface ResultadoCaso {
  nombre: string;
  ok: boolean;
  detalle?: string;
}

const resultados: ResultadoCaso[] = [];

function afirmar(nombre: string, condicion: boolean, detalle?: string): void {
  if (condicion) {
    console.log(`  [PASS] ${nombre}`);
    resultados.push({ nombre, ok: true });
  } else {
    console.error(`  [FAIL] ${nombre}: ${detalle ?? 'Condición no cumplida'}`);
    resultados.push({ nombre, ok: false, detalle });
  }
}

function leerSnapshotSigdPrueba(): string {
  return execFileSync(
    'docker',
    [
      'exec',
      'sigd_postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      'sigd_prueba',
      '-t',
      '-A',
      '-F',
      '|',
      '-c',
      'SELECT (SELECT count(*) FROM sigd_tra.expediente), (SELECT count(*) FROM sigd_doc.resolucion), (SELECT count(*) FROM sigd_doc.documento_interno), (SELECT count(*) FROM sigd_doc.firma_digital_documento), (SELECT count(*) FROM sigd_rut.movimiento_tramite), (SELECT count(*) FROM public.sigd_migraciones);',
    ],
    { encoding: 'utf8' },
  ).trim();
}

async function loginLab(
  app: ReturnType<typeof construirApp>,
  identificador: string,
  password: string,
  contexto: 'INSTITUCIONAL' | 'PERSONAL',
  ipCliente: string,
) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('X-Forwarded-For', ipCliente)
    .send({ identificador, password, contexto });
  return {
    status: res.status,
    token: (res.body?.accessToken ?? res.body?.token ?? '') as string,
    usuarioId: (res.body?.usuario?.id ?? '') as string,
  };
}

async function consultarMailpitPorCorreo(correoDestino: string): Promise<{
  total: number;
  ultimoTexto: string;
  ultimoAsunto: string;
}> {
  const mailpitApi = (process.env.MAILPIT_API_URL || 'http://127.0.0.1:8025').replace(/\/+$/, '');
  const resp = await fetch(`${mailpitApi}/api/v1/search?query=${encodeURIComponent(correoDestino)}`);
  if (!resp.ok) return { total: 0, ultimoTexto: '', ultimoAsunto: '' };
  const data = (await resp.json()) as {
    messages?: Array<{ ID: string; Subject?: string; Snippet?: string }>;
  };
  const msgs = data.messages ?? [];
  if (msgs.length === 0) return { total: 0, ultimoTexto: '', ultimoAsunto: '' };

  const detalleResp = await fetch(`${mailpitApi}/api/v1/message/${encodeURIComponent(msgs[0].ID)}`);
  const detalle = detalleResp.ok
    ? ((await detalleResp.json()) as { Text?: string; Subject?: string })
    : { Text: msgs[0].Snippet ?? '', Subject: msgs[0].Subject ?? '' };

  return {
    total: msgs.length,
    ultimoTexto: detalle.Text ?? '',
    ultimoAsunto: detalle.Subject ?? msgs[0].Subject ?? '',
  };
}

async function ejecutar(): Promise<void> {
  console.log('\n===========================================================================');
  console.log(' SIGD — BLOQUE 3: SOLICITUDES COMERCIALES Y PRODUCTIVAS (sigd_lab)');
  console.log('===========================================================================\n');

  const cfgLab = cargarYValidarEntornoLab();
  const snapshotAntes = leerSnapshotSigdPrueba();
  const pool = crearPool(process.env.DATABASE_URL!);
  const busSse = new BusSse();
  const app = construirApp(pool, busSse);
  const outboxWorker = new OutboxWorker(
    pool,
    crearDespachadorPorDefecto(busSse, pool),
    { lote: 30, intervaloPollMs: 5000 },
  );

  const solicitudesLimpiar: string[] = [];
  let usuarioAjenoId: string | null = null;
  let personaAjenaId: string | null = null;
  let personaSinCuentaId: string | null = null;
  let configSinTarifaId: string | null = null;

  try {
    // 0. Verificar M67 + cuentas + no alteración de los otros 52 dinámicos ni CUTs
    const expAntesRes = await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM sigd_tra.expediente');
    const expCountAntes = Number(expAntesRes.rows[0].cnt);

    const cfgCheck = await pool.query<{ codigo_tupa: string; area_codigo: string }>(
      `SELECT cac.codigo_tupa, a.codigo AS area_codigo
         FROM sigd_doc.configuracion_atencion_comercial cac
         JOIN sigd_org.area a ON a.area_id = cac.area_atencion_id
        WHERE cac.activo = true
        ORDER BY cac.codigo_tupa`,
    );

    const loginCiudadano = await loginLab(app, 'ciudadano_lab', process.env.LAB_CIUDADANO_PASSWORD!, 'PERSONAL', '10.97.1.1');
    const loginCoordPagr = await loginLab(app, 'coord_pagr_lab', process.env.LAB_COORD_PAGR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.2');
    const loginCoordMfor = await loginLab(app, 'coord_mfor_lab', process.env.LAB_COORD_MFOR_PASSWORD!, 'INSTITUCIONAL', '10.97.1.3');
    const loginCoordDsi = await loginLab(app, 'coord_dsi_lab', process.env.LAB_COORD_DSI_PASSWORD!, 'INSTITUCIONAL', '10.97.1.4');
    const loginTesorero = await loginLab(app, 'tesorero_lab', process.env.LAB_TESORERO_PASSWORD!, 'INSTITUCIONAL', '10.97.1.5');

    const reglaOtrosDinamicos = resolverReglasProcedimientoTupa({
      codigoRef: 'p4-fila-01',
      categoria: 'OTRO_NO_RADICABLE',
      generaExpediente: false,
      monto: 10,
      plazoDias: 30,
    });
    const reglaHuevoFertil = resolverReglasProcedimientoTupa({
      codigoRef: 'p2-fila-10',
      categoria: 'BIEN_PRODUCTIVO',
      generaExpediente: false,
      monto: 30,
      plazoDias: 30,
    });

    const mforRow = cfgCheck.rows.find((r) => r.codigo_tupa === 'p2-fila-09');
    const pagrRows = cfgCheck.rows.filter((r) => r.codigo_tupa !== 'p2-fila-09');

    afirmar(
      '0. sigd_lab aislado + M80 aplicada (9 ventas activas: p2-fila-09->MFOR, resto->PAGR) + cuentas listas',
      cfgLab.databaseName === 'sigd_lab' &&
        cfgCheck.rows.length === 9 &&
        mforRow?.area_codigo === 'COORD_MFOR' &&
        pagrRows.length === 8 &&
        pagrRows.every((r) => r.area_codigo === 'COORD_PAGR') &&
        loginCiudadano.status === 200 &&
        loginCoordPagr.status === 200 &&
        loginCoordMfor.status === 200 &&
        loginCoordDsi.status === 200 &&
        loginTesorero.status === 200 &&
        reglaHuevoFertil.modalidadAtencion === 'SOLICITUD_COMERCIAL' &&
        reglaHuevoFertil.habilitadoDigital === true &&
        reglaOtrosDinamicos.modalidadAtencion === 'PRESENCIAL_DIRECTO' &&
        reglaOtrosDinamicos.habilitadoDigital === false,
      `cfg=${JSON.stringify(cfgCheck.rows)}, pagr=${loginCoordPagr.status}, mfor=${loginCoordMfor.status}`,
    );

    // =========================================================================
    // CASO A: Pichones (p3-fila-01 -> COORD_PAGR) circuito completo + bloqueo sin autorización
    // =========================================================================
    const idemRadPichones = `idem-rad-b3-${Date.now()}`;
    const radPichones1 = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .set('Idempotency-Key', idemRadPichones)
      .send({
        tipoFormulario: 'VENTA_BIEN',
        codigoTupa: 'p3-fila-01',
        denominacion: 'Venta de Patos Pichones, de acuerdo al Tamaño.',
        datosFormulario: {
          varianteCodigo: 'MACHOS',
          cantidad: 3,
          telefonoContacto: '961111222',
          preferenciaRetiro: 'Mañana 9am',
        },
      });
    const radPichonesDup = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .set('Idempotency-Key', idemRadPichones)
      .send({
        tipoFormulario: 'VENTA_BIEN',
        codigoTupa: 'p3-fila-01',
        denominacion: 'Venta de Patos Pichones, de acuerdo al Tamaño.',
        datosFormulario: { varianteCodigo: 'MACHOS', cantidad: 3, telefonoContacto: '961111222' },
      });

    const solA = radPichones1.body;
    if (solA?.idSolicitud) solicitudesLimpiar.push(solA.idSolicitud);

    while ((await outboxWorker.ciclo()) > 0) {
      // drain
    }

    const bandejaPagr = await request(app)
      .get('/api/v1/tramites/solicitudes-comerciales/bandeja')
      .set('Authorization', `Bearer ${loginCoordPagr.token}`);

    const respDispA = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .set('Idempotency-Key', `disp-a-${solA.codigoSolicitud}`)
      .send({
        cantidadDisponible: 5,
        cantidadOfrecida: 3,
        observacionOperativa: 'Stock completo disponible en granja COORD_PAGR.',
        versionEsperada: solA.versionConcurrencia,
      });

    // Reenvío HTTP duplicado con misma Idempotency-Key
    const respDispADup = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .set('Idempotency-Key', `disp-a-${solA.codigoSolicitud}`)
      .send({
        cantidadDisponible: 5,
        cantidadOfrecida: 3,
        versionEsperada: solA.versionConcurrencia,
      });

    const respConfA = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/confirmar-disponibilidad`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({ aceptar: true, versionEsperada: respDispA.body.versionConcurrencia });

    const ordenAId = respConfA.body?.ordenPago?.ordenPagoId as string;

    // Negativo: entrega bloqueada con pago pendiente
    const entSinPago = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/entregar`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ cantidadEntregada: 3, versionEsperada: respConfA.body.versionConcurrencia });

    // Tesorería valida el pago sobre la orden vinculada a solicitud dinámica
    const ordenesTesoreria = await request(app)
      .get(`/api/v1/tesoreria/ordenes?buscar=${encodeURIComponent(solA.codigoSolicitud)}`)
      .set('Authorization', `Bearer ${loginTesorero.token}`);

    const confPagoA = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordenAId}/confirmar`)
      .set('Authorization', `Bearer ${loginTesorero.token}`)
      .send({ metodoPago: 'EFECTIVO', montoRecibido: 120 });

    // Negativo: pago duplicado rechazado 409
    const confPagoADup = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${ordenAId}/confirmar`)
      .set('Authorization', `Bearer ${loginTesorero.token}`)
      .send({ metodoPago: 'EFECTIVO', montoRecibido: 120 });

    const detPostPagoA = await request(app)
      .get(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`);

    // Negativo: entrega bloqueada por falta de autorización de salida (papeleta)
    const entSinAut = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/entregar`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ cantidadEntregada: 3, versionEsperada: detPostPagoA.body.versionConcurrencia });

    // Actuación sintética controlada [sigd_lab] habilita entrega y cierra
    const autLabA = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/autorizacion-salida-lab`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ versionEsperada: detPostPagoA.body.versionConcurrencia });

    const entOkA = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/entregar`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ cantidadEntregada: 3, cerrarSolicitud: true, versionEsperada: autLabA.body.versionConcurrencia });

    // Negativo: intentar modificar solicitud ya CERRADA
    const modCerrada = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solA.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ cantidadDisponible: 10, cantidadOfrecida: 3 });

    while ((await outboxWorker.ciclo()) > 0) {
      // drain
    }

    afirmar(
      '1. Caso A (p3-fila-01 Pichones -> COORD_PAGR): radicación sin PDF, idempotencia, bandeja, disponibilidad, pago Tesorería, papeleta lab, entrega y cierre',
      radPichones1.status === 201 &&
        radPichonesDup.status === 201 &&
        radPichonesDup.body?.idSolicitud === solA.idSolicitud &&
        String(solA.codigoSolicitud).startsWith('SOL-') &&
        solA.areaAsignadaCodigo === 'COORD_PAGR' &&
        solA.precioUnitarioAplicado === 40 &&
        solA.montoTotal === 120 &&
        bandejaPagr.status === 200 &&
        bandejaPagr.body?.solicitudes?.some((x: any) => x.codigoSolicitud === solA.codigoSolicitud) &&
        respDispA.status === 200 &&
        respDispA.body?.estado === 'DISPONIBILIDAD_CONFIRMADA' &&
        respDispADup.status === 200 &&
        respConfA.status === 200 &&
        respConfA.body?.estado === 'PENDIENTE_PAGO' &&
        entSinPago.status === 409 &&
        ordenesTesoreria.status === 200 &&
        ordenesTesoreria.body?.items?.some((o: any) => o.ordenPagoId === ordenAId) &&
        confPagoA.status === 200 &&
        confPagoADup.status === 409 &&
        detPostPagoA.body?.estado === 'PENDIENTE_AUTORIZACION_SALIDA' &&
        entSinAut.status === 409 &&
        autLabA.status === 200 &&
        autLabA.body?.estado === 'LISTA_PARA_ENTREGA' &&
        entOkA.status === 200 &&
        entOkA.body?.estado === 'CERRADA' &&
        entOkA.body?.cantidadEntregada === 3 &&
        modCerrada.status === 409,
      `rad=${radPichones1.status}, disp=${respDispA.status}, conf=${respConfA.status}, entSinPago=${entSinPago.status}, pago=${confPagoA.status}, dup=${confPagoADup.status}, entSinAut=${entSinAut.status}, autLab=${autLabA.status}, entOk=${entOkA.status}/${entOkA.body?.estado}, modCerr=${modCerrada.status}`,
    );

    // =========================================================================
    // CASO B: Mangos (p2-fila-09 -> COORD_MFOR directo vía M80) ciudadano sin cuenta + OTP + parcial + pago
    // =========================================================================
    const dniSinCuenta = '78881122';
    const correoSinCuenta = `mangos.b3.${Date.now().toString().slice(-5)}@sigd-lab.local`;
    const radMangos = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .send({
        tipoFormulario: 'VENTA_BIEN',
        codigoTupa: 'p2-fila-09',
        denominacion: 'Venta de Mangos (Ciento)',
        datosFormulario: { cantidad: 4, telefonoContacto: '961444555' },
        solicitante: {
          tipoPersona: 'NATURAL',
          numeroDocumento: dniSinCuenta,
          nombreCompleto: 'Carlos Mango SinCuenta',
          correo: correoSinCuenta,
        },
      });
    const solB = radMangos.body;
    if (solB?.idSolicitud) solicitudesLimpiar.push(solB.idSolicitud);
    if (solB?.idPersona) personaSinCuentaId = solB.idPersona;

    const respDispB = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solB.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`)
      .send({
        cantidadDisponible: 2,
        cantidadOfrecida: 2,
        observacionOperativa: 'Solo 2 cientos disponibles por cosecha de la semana.',
        versionEsperada: solB.versionConcurrencia,
      });

    while ((await outboxWorker.ciclo()) > 0) {
      // drain
    }

    // Acceso público OTP sin cuenta (anti-enumeración + OTP neutro)
    const otpBad = await request(app)
      .post('/api/v1/tramites/solicitudes-comerciales/consulta-publica/solicitar-acceso')
      .send({ codigoSolicitud: solB.codigoSolicitud, numeroDocumento: dniSinCuenta, correo: 'otro@sigd-lab.local' });

    const otpReq = await request(app)
      .post('/api/v1/tramites/solicitudes-comerciales/consulta-publica/solicitar-acceso')
      .send({ codigoSolicitud: solB.codigoSolicitud, numeroDocumento: dniSinCuenta, correo: correoSinCuenta });

    const mailOtp = await consultarMailpitPorCorreo(correoSinCuenta);
    const codeMatch = mailOtp.ultimoTexto.match(/\b([0-9]{6})\b/);
    const otpCode = codeMatch?.[1] ?? '';

    const otpConf = await request(app)
      .post('/api/v1/tramites/solicitudes-comerciales/consulta-publica/confirmar-acceso')
      .send({
        codigoSolicitud: solB.codigoSolicitud,
        numeroDocumento: dniSinCuenta,
        correo: correoSinCuenta,
        verificacionId: otpReq.body?.verificacionId,
        codigo: otpCode,
      });
    const tokenSolB = otpConf.body?.tokenAcceso as string;

    const confParcialB = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solB.codigoSolicitud}/confirmar-disponibilidad`)
      .set('x-solicitud-token', tokenSolB)
      .send({ aceptar: true, versionEsperada: respDispB.body.versionConcurrencia });

    const pagoB = await request(app)
      .post(`/api/v1/tesoreria/ordenes/${confParcialB.body?.ordenPago?.ordenPagoId}/confirmar`)
      .set('Authorization', `Bearer ${loginTesorero.token}`)
      .send({ metodoPago: 'YAPE', referenciaOperacion: `YAPE-MGO-${Date.now().toString().slice(-4)}` });

    const detPostPagoB = await request(app)
      .get(`/api/v1/tramites/solicitudes-comerciales/${solB.codigoSolicitud}`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`);

    const autLabB = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solB.codigoSolicitud}/autorizacion-salida-lab`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`)
      .send({ versionEsperada: detPostPagoB.body.versionConcurrencia });

    const entOkB = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solB.codigoSolicitud}/entregar`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`)
      .send({ cantidadEntregada: 2, cerrarSolicitud: true, versionEsperada: autLabB.body.versionConcurrencia });

    afirmar(
      '2. Caso B (p2-fila-09 Mangos -> COORD_MFOR directo vía M80): público sin cuenta OTP neutro, oferta parcial 2/4 (S/ 30.00), pago Yape, entrega y cierre',
      radMangos.status === 201 &&
        solB.areaAsignadaCodigo === 'COORD_MFOR' &&
        respDispB.status === 200 &&
        respDispB.body?.estado === 'PENDIENTE_CONFIRMACION_CIUDADANO' &&
        otpBad.status === 404 &&
        otpReq.status === 200 &&
        !mailOtp.ultimoTexto.includes(solB.codigoSolicitud) &&
        otpConf.status === 200 &&
        confParcialB.status === 200 &&
        confParcialB.body?.cantidadAceptada === 2 &&
        confParcialB.body?.montoTotal === 30 &&
        pagoB.status === 200 &&
        entOkB.status === 200 &&
        entOkB.body?.estado === 'CERRADA',
      `rad=${radMangos.status}, disp=${respDispB.status}, otpReq=${otpReq.status}, conf=${confParcialB.status}, pago=${pagoB.status}, ent=${entOkB.status}`,
    );

    // =========================================================================
    // CASOS NEGATIVOS: RBAC cross-área, BOLA, sin stock, concurrencia, cancelada, sin tarifa
    // =========================================================================
    const radNeg = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        tipoFormulario: 'VENTA_BIEN',
        codigoTupa: 'p3-fila-01',
        denominacion: 'Venta de Patos Pichones, de acuerdo al Tamaño.',
        datosFormulario: { varianteCodigo: 'HEMBRAS', cantidad: 4, telefonoContacto: '961000999' },
      });
    const solNeg = radNeg.body;
    if (solNeg?.idSolicitud) solicitudesLimpiar.push(solNeg.idSolicitud);

    // 3A. Cross-área (COORD_MFOR y COORD_DSI intentan consultar/modificar solicitud de COORD_PAGR)
    const crossMforVer = await request(app)
      .get(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`);
    const crossMforDisp = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`)
      .send({ cantidadDisponible: 2, cantidadOfrecida: 2 });
    const crossDsiBandeja = await request(app)
      .get('/api/v1/tramites/solicitudes-comerciales/bandeja')
      .set('Authorization', `Bearer ${loginCoordDsi.token}`);

    // 3B. Ciudadano ajeno BOLA
    const suf = Date.now().toString().slice(-5);
    const persAj = await pool.query<{ id_persona: string }>(
      `INSERT INTO sigd_auth.persona (tipo, id_documento) VALUES ('NATURAL', $1) RETURNING id_persona::text`,
      [`89${suf}`.slice(0, 8)],
    );
    personaAjenaId = persAj.rows[0].id_persona;
    await pool.query(
      `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo) VALUES ($1::uuid, 'Ajeno', 'B3', 'Ajeno B3', $2)`,
      [personaAjenaId, `ajeno.b3.${suf}@sigd-lab.local`],
    );
    const { hash } = await import('../../../../src/domains/identicore/argon2.service.js').then((m) =>
      m.Argon2Service.hash('AjenoLab#2026!').then((h) => ({ hash: h })),
    );
    const usrAj = await pool.query<{ id_usuario: string }>(
      `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
       VALUES ($1::uuid, $2, $3, $4, true) RETURNING id_usuario::text`,
      [personaAjenaId, `ajeno_b3_${suf}`, `ajeno.b3.${suf}@sigd-lab.local`, hash],
    );
    usuarioAjenoId = usrAj.rows[0].id_usuario;
    const rolCiud = await pool.query<{ rol_id: string }>(`SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = 'CIUDADANO' LIMIT 1`);
    if (rolCiud.rows[0]) {
      await pool.query(`INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id) VALUES ($1::uuid, $2::uuid)`, [usuarioAjenoId, rolCiud.rows[0].rol_id]);
    }
    const loginAjeno = await loginLab(app, `ajeno_b3_${suf}`, 'AjenoLab#2026!', 'PERSONAL', '10.97.1.9');
    const bolaVer = await request(app)
      .get(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}`)
      .set('Authorization', `Bearer ${loginAjeno.token}`);
    const bolaConf = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/confirmar-disponibilidad`)
      .set('Authorization', `Bearer ${loginAjeno.token}`)
      .send({ aceptar: true });

    afirmar(
      '3. RBAC estricto cross-área (403 COORD_MFOR / COORD_DSI) y BOLA ciudadano ajeno (403)',
      crossMforVer.status === 403 &&
        crossMforDisp.status === 403 &&
        crossDsiBandeja.status === 403 &&
        bolaVer.status === 403 &&
        bolaConf.status === 403,
      `mforVer=${crossMforVer.status}, mforDisp=${crossMforDisp.status}, dsi=${crossDsiBandeja.status}, bolaVer=${bolaVer.status}, bolaConf=${bolaConf.status}`,
    );

    // 4. Concurrencia simultánea (dos funcionarios modifican con la misma versionEsperada)
    const [conc1, conc2] = await Promise.all([
      request(app)
        .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/disponibilidad`)
        .set('Authorization', `Bearer ${loginCoordPagr.token}`)
        .send({ cantidadDisponible: 2, cantidadOfrecida: 2, versionEsperada: 1 }),
      request(app)
        .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/disponibilidad`)
        .set('Authorization', `Bearer ${loginCoordPagr.token}`)
        .send({ cantidadDisponible: 3, cantidadOfrecida: 3, versionEsperada: 1 }),
    ]);
    const statusesConc = [conc1.status, conc2.status].sort();
    const versionPostConc = (conc1.status === 200 ? conc1.body.versionConcurrencia : conc2.body.versionConcurrencia) as number;

    // 5. Ciudadano rechaza oferta parcial -> CANCELADA -> intento de modificar falla 409
    const cancelRes = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/confirmar-disponibilidad`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({ aceptar: false, versionEsperada: versionPostConc, motivo: 'Prefiero el lote completo.' });
    const modCancelada = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solNeg.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordPagr.token}`)
      .send({ cantidadDisponible: 5, cantidadOfrecida: 4 });

    afirmar(
      '4. Concurrencia simultánea (200 vs 409), rechazo/cancelación ciudadana y bloqueo de modificación en CANCELADA (409)',
      statusesConc[0] === 200 &&
        statusesConc[1] === 409 &&
        cancelRes.status === 200 &&
        cancelRes.body?.estado === 'CANCELADA' &&
        modCancelada.status === 409,
      `conc=${statusesConc.join('/')}, cancel=${cancelRes.status}/${cancelRes.body?.estado}, modCancel=${modCancelada.status}`,
    );

    // 6. Caso sin stock (`SIN_STOCK`) + tarifa no confirmada
    const radSinStock = await request(app)
      .post('/api/v1/tramites/solicitudes-dinamicas')
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({
        tipoFormulario: 'VENTA_BIEN',
        codigoTupa: 'p2-fila-09',
        denominacion: 'Venta de Mangos (Ciento)',
        datosFormulario: { cantidad: 2, telefonoContacto: '961111222' },
      });
    const solSinStock = radSinStock.body;
    if (solSinStock?.idSolicitud) solicitudesLimpiar.push(solSinStock.idSolicitud);

    const sinStockResp = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solSinStock.codigoSolicitud}/disponibilidad`)
      .set('Authorization', `Bearer ${loginCoordMfor.token}`)
      .send({ cantidadDisponible: 0, cantidadOfrecida: 0, observacionOperativa: 'Fuera de temporada en parcela.' });

    const aceptarSinStock = await request(app)
      .post(`/api/v1/tramites/solicitudes-comerciales/${solSinStock.codigoSolicitud}/confirmar-disponibilidad`)
      .set('Authorization', `Bearer ${loginCiudadano.token}`)
      .send({ aceptar: true });

    // Simular procedimiento provisional con tarifa NULL (sin inventar precio) y verificar rechazo explícito
    const cfgSinTarifa = await pool.query<{ config_id: string }>(
      `INSERT INTO sigd_doc.configuracion_atencion_comercial (
         codigo_tupa, version, area_atencion_id, producto_nombre, unidad_medida, precio_base, tiene_variantes
       ) VALUES ('p3-fila-99-lab', 1, 'a0000000-0000-0000-0000-00000000002b'::uuid, 'Prueba Sin Tarifa', 'Unidad', NULL, false)
       RETURNING config_id::text`,
    );
    configSinTarifaId = cfgSinTarifa.rows[0].config_id;
    const svc = new AtencionComercialService(pool);
    let tarifaRechazada = false;
    try {
      await svc.radicarSolicitudComercial({
        codigoTupa: 'p3-fila-99-lab',
        denominacion: 'Prueba Sin Tarifa',
        idPersona: solA.idPersona,
        usuarioActorId: loginCiudadano.usuarioId,
        nombreSolicitante: 'Ciudadano Lab',
        correo: 'ciudadano.lab@sigd-lab.local',
        datosFormulario: { cantidad: 1 },
      });
    } catch (err: any) {
      tarifaRechazada = err?.code === 'TARIFA_NO_CONFIRMADA' || String(err?.message).includes('tarifa');
    }

    afirmar(
      '5. Flujo SIN_STOCK (rechaza aceptación 409) y rechazo explícito cuando no existe tarifa confirmada',
      sinStockResp.status === 200 &&
        sinStockResp.body?.estado === 'SIN_STOCK' &&
        aceptarSinStock.status === 409 &&
        tarifaRechazada,
      `sinStock=${sinStockResp.status}/${sinStockResp.body?.estado}, acc=${aceptarSinStock.status}, tarifa=${tarifaRechazada}`,
    );

    // 7. Verificar cero expedientes CUT artificiales e integridad absoluta de sigd_prueba
    const expDespuesRes = await pool.query<{ cnt: string }>('SELECT count(*)::text AS cnt FROM sigd_tra.expediente');
    const snapshotDespues = leerSnapshotSigdPrueba();
    afirmar(
      '6. Cero expedientes CUT creados por solicitudes comerciales e integridad 100% de sigd_prueba',
      Number(expDespuesRes.rows[0].cnt) === expCountAntes && snapshotAntes === snapshotDespues,
      `expAntes=${expCountAntes}, expDespues=${expDespuesRes.rows[0].cnt}, sigd_prueba=${snapshotAntes === snapshotDespues}`,
    );
  } finally {
    if (solicitudesLimpiar.length > 0) {
      await pool.query('DELETE FROM sigd_tra.orden_pago WHERE solicitud_dinamica_id = ANY($1::uuid[])', [solicitudesLimpiar]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_doc.solicitud_tramite_dinamico WHERE id_solicitud = ANY($1::uuid[])', [solicitudesLimpiar]).catch(() => undefined);
    }
    if (configSinTarifaId) {
      await pool.query('DELETE FROM sigd_doc.configuracion_atencion_comercial WHERE config_id = $1::uuid', [configSinTarifaId]).catch(() => undefined);
    }
    if (usuarioAjenoId) {
      await pool.query('DELETE FROM sigd_auth.sesion_usuario WHERE id_usuario = $1::uuid', [usuarioAjenoId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_org.usuario_rol WHERE id_usuario = $1::uuid', [usuarioAjenoId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_auth.cuenta_usuario WHERE id_usuario = $1::uuid', [usuarioAjenoId]).catch(() => undefined);
    }
    if (personaAjenaId) {
      await pool.query('DELETE FROM sigd_auth.persona_natural WHERE id_persona = $1::uuid', [personaAjenaId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_auth.persona WHERE id_persona = $1::uuid', [personaAjenaId]).catch(() => undefined);
    }
    if (personaSinCuentaId) {
      await pool.query('DELETE FROM sigd_auth.persona_natural WHERE id_persona = $1::uuid', [personaSinCuentaId]).catch(() => undefined);
      await pool.query('DELETE FROM sigd_auth.persona WHERE id_persona = $1::uuid', [personaSinCuentaId]).catch(() => undefined);
    }
    await pool.end().catch(() => undefined);
    await cerrarRecursosApp(app);
  }

  const aprobados = resultados.filter((r) => r.ok).length;
  console.log(`\nRESUMEN BLOQUE 3 COMERCIAL ISOLATED: ${aprobados}/${resultados.length} PASS`);
  if (aprobados < resultados.length) {
    process.exitCode = 1;
  }
}

void ejecutar();
