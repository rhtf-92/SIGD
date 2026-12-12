import 'dotenv/config';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Pool, PoolClient } from 'pg';
import { crearPool } from '../database.js';
import { obtenerTarifasFijasTupaParaSeed } from '../domains/tramicore/clasificacionCatalogoTupa.js';

const INSTITUCION_ID_CANONICO = '018f9805-51aa-7000-8111-2b00c3f00001';
const DEMO_AUTH_SYNC_VERSION = '2026-12-02-auth-v1';

interface CuentaDemoSpec {
  usuario: string;
  correo: string;
  dni: string;
  nombres: string;
  apellidos: string;
  telefono?: string;
  ubigeoDistrito?: string;
  direccion?: string;
  referencia?: string;
  rolCodigo: string;
  areaCodigo: string | null;
  cargoCodigo?: string | null;
  operadorId?: number;
  /** Hash Argon2id oficial precalculado (cero contraseñas en texto plano). */
  passwordHash?: string;
  firmaHabilitada?: boolean;
  facultadDespacho?: boolean;
  esResponsableUnidad?: boolean;
  revocarOtrosRoles?: boolean;
  esCiudadano?: boolean;
  vinculoInterno?: { tipoVinculo: string; programaCodigo: string; fuenteValidacion: string };
}

const HASH_DEMO_OMARCHINO123 =
  '$argon2id$v=19$m=65536,p=4,t=3$EGWFYdVz6FQVM5ZDxdI/PQ$sPsU6Jbp6YO8RFAxLsJL6JaiSPQS1RlpxYcFfxyaTO0';

const CUENTAS_DEMO_SINTETICAS: readonly CuentaDemoSpec[] = [
  {
    usuario: 'admin',
    correo: 'admin@iestp-suiza.edu.pe',
    dni: '00000001',
    nombres: 'Administrador General',
    apellidos: 'SIGD',
    rolCodigo: 'ADMINISTRADOR',
    areaCodigo: null,
    cargoCodigo: null,
    operadorId: 990000000,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$F0mZr1BPMVbHWntlWuqfMA$4HQ/zRFTAK8tBEcOyNBu1I43wQR3YEOvaEVWMLYK6Og',
  },
  {
    usuario: 'admin.demo',
    correo: 'admin.demo@sandbox.invalid',
    dni: '00000010',
    nombres: 'Ing. Administrador General',
    apellidos: 'Demo Institucional',
    rolCodigo: 'ADMINISTRADOR',
    areaCodigo: 'DG',
    cargoCodigo: 'DIR_GEN',
    operadorId: 990000001,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$PCzkKNXZDbq1o7TUz1lhhw$JxKtCrInCXTf4mH0tobtcCnx6aSvoBrinzP8vF5QR/A',
    firmaHabilitada: true,
  },
  {
    usuario: 'director.demo',
    correo: 'director.demo@sandbox.invalid',
    dni: '00000020',
    nombres: 'Dr. Director General',
    apellidos: 'Demo Institucional',
    rolCodigo: 'DIRECTOR',
    areaCodigo: 'DG',
    cargoCodigo: 'DIR_GEN',
    operadorId: 990000002,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$0zRG0Gdul/A5S+rLcCM7sw$3QqQN9ueSdYU9Z73S0lnk+Kc87S2mKc51qXnwsXhN5Q',
    firmaHabilitada: true,
    facultadDespacho: true,
    esResponsableUnidad: true,
  },
  {
    usuario: 'geric.firma.demo',
    correo: 'jacobomartellizbeth@gmil.com',
    dni: '61006146',
    nombres: 'Geric Aldair',
    apellidos: 'Salas Ormeño',
    rolCodigo: 'DIRECTOR',
    areaCodigo: 'DG',
    cargoCodigo: 'DIR_GEN',
    operadorId: 990067654,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$haTBmfd3pv+pm50iqJe0xw$onYK7H9B1fdnOWcKV9wNz2FqC+WHakiaGxUmSeyAPMs',
    firmaHabilitada: true,
    facultadDespacho: true,
    revocarOtrosRoles: true,
  },
  {
    usuario: 'jefe.academica.demo',
    correo: 'jefe.academica.demo@sandbox.invalid',
    dni: '00000101',
    nombres: 'Jefe Unidad Académica',
    apellidos: 'Demo Institucional',
    rolCodigo: 'JEFE_UNIDAD_ACADEMICA',
    areaCodigo: 'UA',
    cargoCodigo: 'JEFE_UA',
    operadorId: 990067655,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$2wFc2e9AKV2OusEUeIDBIA$DycOAHYqRpufz44eTlgyHLw3iSTNQDDNHe7VtTWV+Ss',
    esResponsableUnidad: true,
  },
  {
    usuario: 'jefe.administrativa.demo',
    correo: 'jefe.administrativa.demo@sandbox.invalid',
    dni: '00000102',
    nombres: 'Jefe Unidad Administrativa',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'ADM',
    cargoCodigo: 'JEFE_ADM',
    operadorId: 990067656,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$ga/BUBAajDC5X7Yn1Hm2vw$AlmjG2yz7eEb6p6mNU1VMkHEzOyN1HcKPIwmbGCecrY',
    esResponsableUnidad: true,
  },
  {
    usuario: 'operador.demo',
    correo: 'operador.demo@sandbox.invalid',
    dni: '00000030',
    nombres: 'Lic. Secretaría Académica',
    apellidos: 'Demo Institucional',
    rolCodigo: 'SECRETARIO',
    areaCodigo: 'SEC',
    cargoCodigo: 'SEC_ACAD',
    operadorId: 990000003,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$NDj9wxe8+ZUu6zKb5vetjw$BOqD25+zwTfJzI4C4RJPasx+hoWHHArRhg3F6gNnzEc',
    esResponsableUnidad: true,
  },
  {
    usuario: 'ventanilla.demo',
    correo: 'ventanilla.demo@sandbox.invalid',
    dni: '00000040',
    nombres: 'Téc. Mesa de Partes',
    apellidos: 'Demo Institucional',
    rolCodigo: 'MESA_PARTES',
    areaCodigo: 'MP',
    cargoCodigo: 'OP_MP',
    operadorId: 990000004,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$roVYaUbSRT1VHEfs1bN/Kg$HjOrUTVWOxARIkW2pbeooMmX6KNIgwhs73Zp3F+qNiQ',
    esResponsableUnidad: true,
  },
  {
    usuario: 'tesorero.demo',
    correo: 'tesorero.demo@iestp-suiza.edu.pe',
    dni: '00000080',
    nombres: 'Tesorero General Oficial',
    apellidos: 'Suiza',
    rolCodigo: 'TESORERO',
    areaCodigo: 'TES',
    cargoCodigo: 'TESORERO',
    operadorId: 990067659,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$390Z4glWtPZD58A11/XvyA$ru12mSCdiBGMvAi8bVIG0tS9bYW6RtQ0ddVRLPt4/Mc',
    esResponsableUnidad: true,
  },
  {
    usuario: 'tesorero.personal',
    correo: 'tesorero.personal@gmail.com',
    dni: '78901234',
    nombres: 'Tesorero',
    apellidos: 'Personal',
    rolCodigo: 'TESORERO',
    areaCodigo: 'AC',
    cargoCodigo: 'TESORERO',
    operadorId: 990067660,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$htsFCrsky5Lh7PI/LMopJw$PSh+rHI0OPzUlTpAl2jYLSiuV/cQ+wSgfvTRm2kQzNQ',
  },
  {
    usuario: 'Tania',
    correo: 'tania@gmail.com',
    dni: '60818620',
    nombres: 'Tania',
    apellidos: 'Tapullima Navarro',
    rolCodigo: 'TESORERO',
    areaCodigo: null,
    cargoCodigo: null,
    operadorId: 990067646,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$WAeP1FGLqO2Kw0fzjS6kRA$A/LfzgHV0kS0y4ZvBEYtGbIaVR/4SbOMUbyYBqRmmHE',
  },
  {
    usuario: 'especialista.demo',
    correo: 'especialista.demo@sandbox.invalid',
    dni: '00000060',
    nombres: 'Lic. Especialista Técnico',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'SEC',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990000006,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$E0ZTdjJW2sjdUvSasfOyBw$sGemKitR8vSemaBxHa7rVpFqrMd+dss+O5HIaXo6NqI',
  },
  {
    usuario: 'coordinador.dsi.demo',
    correo: 'coordinador.dsi.demo@sandbox.invalid',
    dni: '00000103',
    nombres: 'Coordinador DSI',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_DSI',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067650,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$V5kBJUDCzTH5hjtz0SG6dQ$uNuzms6I0FdbCrCaIodnNbbm1qOJy7Fy0uCe43lc8ms',
    esResponsableUnidad: true,
  },
  {
    usuario: 'secretaria.dsi.demo',
    correo: 'secretaria.dsi.demo@sandbox.invalid',
    dni: '00000104',
    nombres: 'Secretaria Apoyo DSI',
    apellidos: 'Demo Institucional',
    rolCodigo: 'SECRETARIO',
    areaCodigo: 'COORD_DSI',
    cargoCodigo: 'SECRETARIA_APOYO',
    operadorId: 990067657,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$8O2n9finRqTeDGwNuRMQaQ$i/mt2oh6EHiYhuP+oE5eYlT/AeQhdwXXWfw0mTEXQeE',
  },
  {
    usuario: 'abastecimiento.demo',
    correo: 'abastecimiento.demo@sandbox.invalid',
    dni: '00000105',
    nombres: 'Responsable Abastecimiento',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'ABAST',
    cargoCodigo: 'RESP_ABAST',
    operadorId: 990067647,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$MKbultgdYkH7P24VX4s3Tg$c3TpSMZqDENTjAJJwpYP/FdHmac6xIwcXQgoAZmJmuQ',
  },
  {
    usuario: 'soporte.demo',
    correo: 'soporte.demo@sandbox.invalid',
    dni: '00000106',
    nombres: 'Usuario Interno TI',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'TI',
    cargoCodigo: 'RESP_TI',
    operadorId: 990067658,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$sc2wa/MF+d6T7gCZUO6PoA$upuVBuziP9OMWYUuVoTkklytPPDauvB2239vfe2Cmsk',
    vinculoInterno: {
      tipoVinculo: 'ADMINISTRATIVO',
      programaCodigo: 'DSI',
      fuenteValidacion: 'SECRETARIA_ACADEMICA',
    },
  },
  {
    usuario: 'archivero.demo',
    correo: 'archivero.demo@sandbox.invalid',
    dni: '00000107',
    nombres: 'Responsable Archivo Central',
    apellidos: 'Demo Institucional',
    rolCodigo: 'SECRETARIO',
    areaCodigo: 'AC',
    cargoCodigo: 'SECRETARIA_APOYO',
    operadorId: 990067648,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$kVn9in60KYNi4GYHrIZGiw$dnbxJnx5E2yHLBNVM2r4i2EnNkXtZ6YiEDPnOFTnUR0',
  },
  {
    usuario: 'coordinador.cont.demo',
    correo: 'coordinador.cont.demo@sandbox.invalid',
    dni: '00000108',
    nombres: 'Coordinador Contabilidad',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_CONT',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067649,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$A9zDapaoFr2CwnK3Kg4/1w$obY65dQHDPOG/oqIPdLRn76jcyWdaAbIDqylizOIPNc',
    esResponsableUnidad: true,
  },
  {
    usuario: 'coordinador.pagr.demo',
    correo: 'coordinador.pagr.demo@sandbox.invalid',
    dni: '00000109',
    nombres: 'Coordinador Producción Agropecuaria',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_PAGR',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067652,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$s9zM7tagNiRa1zIqg5Z8kQ$afAyxceBfuARVDj4gcrMDFnfLnPjxpMLgK75rYAhM1A',
    esResponsableUnidad: true,
  },
  {
    usuario: 'coordinador.mfor.demo',
    correo: 'coordinador.mfor.demo@sandbox.invalid',
    dni: '00000110',
    nombres: 'Coordinador Manejo Forestal',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_MFOR',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067651,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$CNsPhO+lIXKglkBnbqOhdA$pKBivtONcZGYu0sViQz/kzm5inhvnZA3wkROXOT0V4c',
    esResponsableUnidad: true,
  },
  {
    usuario: 'responsable.ci.demo',
    correo: 'responsable.ci.demo@sandbox.invalid',
    dni: '00000118',
    nombres: 'Lic. Responsable Centro de Idiomas',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'CI',
    cargoCodigo: 'RESP_CI',
    operadorId: 990067678,
    passwordHash: HASH_DEMO_OMARCHINO123,
    firmaHabilitada: true,
    esResponsableUnidad: true,
  },
  {
    usuario: 'jefe.ufc.demo',
    correo: 'jefe.ufc.demo@sandbox.invalid',
    dni: '00000119',
    nombres: 'Mg. Jefe Unidad Formación Continua',
    apellidos: 'Demo Institucional',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'UFC',
    cargoCodigo: 'JEFE_UFC',
    operadorId: 990067679,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
  },
  {
    usuario: 'firmante.dnie.demo',
    correo: 'luzjacobomartel@gmail.com',
    dni: '76866377',
    nombres: 'Liz',
    apellidos: 'Jacobo Martel',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_DSI',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067653,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$Xxzbsu3GSFblOWgi6+OOOA$neQBJDTzBDddBkWqyOGO5jyN8VhZfi1fYQx0C7+chF0',
  },
  {
    usuario: 'trabajador.h2.test',
    correo: 'prueba.h2@iestpsuiza.edu.pe',
    dni: '88887777',
    nombres: 'Prueba Subsanacion',
    apellidos: 'H2',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'MP',
    cargoCodigo: 'OP_MP',
    operadorId: 990067661,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$005b5Oin316pk3b30xT+VQ$baDKKxzM8Ad9manGoszCraDyXuthYEjEeIkNqoOAs2k',
  },
  {
    usuario: 'docente.inst',
    correo: 'docente.inst@iestpsuiza.edu.pe',
    dni: '88990011',
    nombres: 'Docente',
    apellidos: 'Institucional',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'SEC',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990052401,
    passwordHash: '$argon2id$v=19$m=65536,p=4,t=3$EGWFYdVz6FQVM5ZDxdI/PQ$sPsU6Jbp6YO8RFAxLsJL6JaiSPQS1RlpxYcFfxyaTO0',
  },
  {
    usuario: 'ciudadano.demo',
    correo: 'ciudadano.demo@sandbox.invalid',
    dni: '00000049',
    nombres: 'Ciudadano Administrado',
    apellidos: 'Demo Sandbox',
    rolCodigo: 'CIUDADANO',
    areaCodigo: null,
    operadorId: 990067643,
    esCiudadano: true,
  },
  {
    usuario: 'ciudadano.dsi.demo',
    correo: 'ciudadano.dsi.demo@sandbox.invalid',
    dni: '99000101',
    nombres: 'Estudiante Demo',
    apellidos: 'DSI Externo',
    rolCodigo: 'CIUDADANO',
    areaCodigo: null,
    esCiudadano: true,
  },
  {
    usuario: 'ciudadano.cont.demo',
    correo: 'ciudadano.cont.demo@sandbox.invalid',
    dni: '99000102',
    nombres: 'Estudiante Demo',
    apellidos: 'Contabilidad Externo',
    rolCodigo: 'CIUDADANO',
    areaCodigo: null,
    esCiudadano: true,
  },
  // === 7 Coordinadores faltantes para completar cobertura de las 11 carreras ===
  {
    usuario: 'coordinador.aot.demo',
    correo: 'coordinador.aot.demo@sandbox.invalid',
    dni: '00000111',
    nombres: 'Lic. Patricia Elena',
    apellidos: 'Vargas Ríos',
    telefono: '961411101',
    ubigeoDistrito: '250101',
    direccion: 'Jr. Tacna 412, Callería',
    referencia: 'A media cuadra de la Plaza de Armas de Pucallpa',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_AOT',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067671,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'AOT', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.asad.demo',
    correo: 'coordinador.asad.demo@sandbox.invalid',
    dni: '00000112',
    nombres: 'Mg. Rosa Milagros',
    apellidos: 'Paredes Panduro',
    telefono: '961411102',
    ubigeoDistrito: '250107',
    direccion: 'Av. Túpac Amaru Km 4.2, Manantay',
    referencia: 'Frente al óvalo de Manantay',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_ASAD',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067672,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'ASAD', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.cciv.demo',
    correo: 'coordinador.cciv.demo@sandbox.invalid',
    dni: '00000113',
    nombres: 'Ing. Jorge Luis',
    apellidos: 'Salazar Tello',
    telefono: '961411103',
    ubigeoDistrito: '250105',
    direccion: 'Av. Yarinacocha 645, Puerto Callao',
    referencia: 'Cerca al malecón de Yarinacocha',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_CCIV',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067673,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'CCIV', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.eind.demo',
    correo: 'coordinador.eind.demo@sandbox.invalid',
    dni: '00000114',
    nombres: 'Ing. Roberto Carlos',
    apellidos: 'Mendoza Chávez',
    telefono: '961411104',
    ubigeoDistrito: '250101',
    direccion: 'Jr. Ucayali 528, Callería',
    referencia: 'A dos cuadras del boulevard Tacna',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_EIND',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067674,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'EIND', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.enf.demo',
    correo: 'coordinador.enf.demo@sandbox.invalid',
    dni: '00000115',
    nombres: 'Lic. Carmen Sofía',
    apellidos: 'Rojas Vela',
    telefono: '961411105',
    ubigeoDistrito: '250107',
    direccion: 'Av. Bellavista 318, Manantay',
    referencia: 'Cerca al centro de salud de Manantay',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_ENF',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067675,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'ENF', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.gad.demo',
    correo: 'coordinador.gad.demo@sandbox.invalid',
    dni: '00000116',
    nombres: 'Lic. Fernando Raúl',
    apellidos: 'Cárdenas Ruiz',
    telefono: '961411106',
    ubigeoDistrito: '250101',
    direccion: 'Av. Sáenz Peña 740, Callería',
    referencia: 'Al costado de la Cámara de Comercio',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_GAD',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067676,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'GAD', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'coordinador.maut.demo',
    correo: 'coordinador.maut.demo@sandbox.invalid',
    dni: '00000117',
    nombres: 'Ing. Miguel Ángel',
    apellidos: 'Torres Pinedo',
    telefono: '961411107',
    ubigeoDistrito: '250105',
    direccion: 'Jr. Unión 290, Yarinacocha',
    referencia: 'Frente a la posta médica de Yarinacocha',
    rolCodigo: 'COORDINADOR_AREA',
    areaCodigo: 'COORD_MAUT',
    cargoCodigo: 'COORDINADOR_ACADEMICO',
    operadorId: 990067677,
    passwordHash: HASH_DEMO_OMARCHINO123,
    esResponsableUnidad: true,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'MAUT', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  // === 11 Docentes vinculados uno por cada programa de estudios ===
  {
    usuario: 'docente.aot.demo',
    correo: 'docente.aot.demo@sandbox.invalid',
    dni: '00000121',
    nombres: 'Lic. Andrea Lucía',
    apellidos: 'Lozano Arévalo',
    telefono: '961521101',
    ubigeoDistrito: '250101',
    direccion: 'Jr. Tarapacá 384, Callería',
    referencia: 'A una cuadra del reloj público',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_AOT',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067681,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'AOT', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.asad.demo',
    correo: 'docente.asad.demo@sandbox.invalid',
    dni: '00000122',
    nombres: 'Lic. Claudia Beatriz',
    apellidos: 'Sánchez Navarro',
    telefono: '961521102',
    ubigeoDistrito: '250107',
    direccion: 'Jr. Los Cedros 145, Manantay',
    referencia: 'A tres cuadras del IESTP Suiza',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_ASAD',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067682,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'ASAD', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.cciv.demo',
    correo: 'docente.cciv.demo@sandbox.invalid',
    dni: '00000123',
    nombres: 'Ing. Héctor Manuel',
    apellidos: 'Rengifo Flores',
    telefono: '961521103',
    ubigeoDistrito: '250105',
    direccion: 'Av. Aviación 512, Yarinacocha',
    referencia: 'Cerca al aeropuerto de Pucallpa',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_CCIV',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067683,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'CCIV', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.cont.demo',
    correo: 'docente.cont.demo@sandbox.invalid',
    dni: '00000124',
    nombres: 'CPC. Marco Antonio',
    apellidos: 'Gutiérrez Armas',
    telefono: '961521104',
    ubigeoDistrito: '250101',
    direccion: 'Jr. Raymondi 620, Callería',
    referencia: 'Frente a la agencia del Banco de la Nación',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_CONT',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067684,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'CONT', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.dsi.demo',
    correo: 'docente.dsi.demo@sandbox.invalid',
    dni: '00000125',
    nombres: 'Ing. Daniel Eduardo',
    apellidos: 'Pezo Vásquez',
    telefono: '961521105',
    ubigeoDistrito: '250107',
    direccion: 'Av. Túpac Amaru Km 4.8, Manantay',
    referencia: 'A media cuadra del campus del IESTP Suiza',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_DSI',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067685,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'DSI', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.eind.demo',
    correo: 'docente.eind.demo@sandbox.invalid',
    dni: '00000126',
    nombres: 'Ing. Oswaldo Javier',
    apellidos: 'Díaz Shapiama',
    telefono: '961521106',
    ubigeoDistrito: '250101',
    direccion: 'Av. Centenario Km 3.5, Callería',
    referencia: 'Cerca al parque natural de Pucallpa',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_EIND',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067686,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'EIND', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.enf.demo',
    correo: 'docente.enf.demo@sandbox.invalid',
    dni: '00000127',
    nombres: 'Lic. Fiorella Maribel',
    apellidos: 'Tuanama Ríos',
    telefono: '961521107',
    ubigeoDistrito: '250101',
    direccion: 'Jr. Agustín Cauper 430, Callería',
    referencia: 'A dos cuadras del Hospital Regional de Pucallpa',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_ENF',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067687,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'ENF', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.gad.demo',
    correo: 'docente.gad.demo@sandbox.invalid',
    dni: '00000128',
    nombres: 'Lic. Víctor Hugo',
    apellidos: 'del Águila Pérez',
    telefono: '961521108',
    ubigeoDistrito: '250107',
    direccion: 'Jr. Primavera 278, Manantay',
    referencia: 'Cerca al mercado minorista de Manantay',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_GAD',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067688,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'GAD', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.maut.demo',
    correo: 'docente.maut.demo@sandbox.invalid',
    dni: '00000129',
    nombres: 'Ing. César Augusto',
    apellidos: 'Huamán Meléndez',
    telefono: '961521109',
    ubigeoDistrito: '250105',
    direccion: 'Av. Miraflores 810, Yarinacocha',
    referencia: 'Frente al taller municipal de Yarinacocha',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_MAUT',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067689,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'MAUT', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.mfor.demo',
    correo: 'docente.mfor.demo@sandbox.invalid',
    dni: '00000130',
    nombres: 'Ing. Raúl Ernesto',
    apellidos: 'Satalaya Bardales',
    telefono: '961521110',
    ubigeoDistrito: '250105',
    direccion: 'Carretera Federico Basadre Km 6.2, Yarinacocha',
    referencia: 'A una cuadra de la estación experimental forestal',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_MFOR',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067690,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'MFOR', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
  {
    usuario: 'docente.pagr.demo',
    correo: 'docente.pagr.demo@sandbox.invalid',
    dni: '00000131',
    nombres: 'Ing. Gloria Estela',
    apellidos: 'Chávez Paima',
    telefono: '961521111',
    ubigeoDistrito: '250107',
    direccion: 'Av. Aguaytía 195, Manantay',
    referencia: 'Cerca al fundo experimental del IESTP Suiza',
    rolCodigo: 'DOCENTE',
    areaCodigo: 'COORD_PAGR',
    cargoCodigo: 'DOCENTE',
    operadorId: 990067691,
    passwordHash: HASH_DEMO_OMARCHINO123,
    vinculoInterno: { tipoVinculo: 'DOCENTE_NOMBRADO', programaCodigo: 'PAGR', fuenteValidacion: 'RRHH_ADMINISTRACION' },
  },
];

const TARIFAS_VALIDADAS_TUPA: ReadonlyArray<{ codigo: string; importe: string; concepto: string }> = [
  { codigo: 'SUZ26-006', importe: '100.00', concepto: 'Certificado de Inglés' },
  { codigo: 'SUZ26-010', importe: '400.00', concepto: 'CEPRETEC 2026' },
  { codigo: 'SUZ26-014', importe: '100.00', concepto: 'Alquiler de la Cancha de Fútbol — diario' },
  { codigo: 'SUZ26-019', importe: '15.00', concepto: 'Venta de Mangos' },
  { codigo: 'SUZ26-021', importe: '30.00', concepto: 'Venta de Patos Pichones' },
  { codigo: 'SUZ26-027', importe: '15.00', concepto: 'Venta de Porcino en Pie — kg' },
  { codigo: 'SUZ26-028', importe: '15.00', concepto: 'Venta de Ganado Vacuno' },
  { codigo: 'SUZ26-031', importe: '16.50', concepto: 'Constancia de No Adeudar — para fines de titulación' },
  { codigo: 'SUZ26-034', importe: '105.00', concepto: 'Expedición de Título' },
  { codigo: 'SUZ26-035', importe: '124.00', concepto: 'Certificado de Estudios Superiores (6 semestres)' },
  { codigo: 'SUZ26-036', importe: '16.00', concepto: 'Visación de Certificado de Estudios Superiores' },
  { codigo: 'SUZ26-044', importe: '269.00', concepto: 'Modificación de Datos del Título' },
  { codigo: 'SUZ26-045', importe: '309.00', concepto: 'Derecho de duplicado de Título' },
  { codigo: 'SUZ26-050', importe: '300.00', concepto: 'Derecho de Reincorporación (Reingreso)' },
  { codigo: 'SUZ26-051', importe: '31.00', concepto: 'Constancia de Egresado' },
  { codigo: 'SUZ26-052', importe: '42.00', concepto: 'Certificado de Bachillerato' },
  { codigo: 'SUZ26-053', importe: '23.00', concepto: 'Constancias — de título, estudios o matrícula' },
  { codigo: 'SUZ26-054', importe: '46.50', concepto: 'Convalidación entre Planes de Estudios' },
  { codigo: 'SUZ26-055', importe: '46.50', concepto: 'Convalidación por Unidades de Competencia' },
  { codigo: 'SUZ26-056', importe: '21.00', concepto: 'Devolución de Expediente' },
  { codigo: 'SUZ26-063', importe: '66.00', concepto: 'Reserva de Matrícula — ingresantes' },
  { codigo: 'SUZ26-064', importe: '66.00', concepto: 'Licencia de Estudios — estudiantes antiguos' },
  { codigo: 'SUZ26-065', importe: '309.00', concepto: 'Traslado Interno' },
  { codigo: 'SUZ26-066', importe: '412.00', concepto: 'Traslado Externo' },
  { codigo: 'SUZ26-069', importe: '10.50', concepto: 'Búsqueda y Duplicados de Boletas, Síllabus y Otros Trámites' },
  { codigo: 'SUZ26-072', importe: '515.00', concepto: 'Titulación de Otros Institutos Tecnológicos' },
];

function construirSemestresDemo(prefijo: 'DSI' | 'CONT') {
  const cursos =
    prefijo === 'DSI'
      ? [
          ['Fundamentos de Programación', 'Sistemas Operativos', 'Arquitectura de Computadoras', 'Lógica Matemática', 'Comunicación Efectiva', 'Ofimática Profesional'],
          ['Estructuras de Datos', 'Modelamiento de Base de Datos', 'Análisis y Diseño', 'Estadística Aplicada', 'Inglés Técnico', 'Metodologías de Software'],
          ['Programación Orientada a Objetos', 'Administración de BD', 'Desarrollo Web Frontend', 'Redes de Computadoras', 'Gestión de Proyectos', 'Ética Profesional'],
          ['Desarrollo Web Backend', 'Servicios API REST', 'Desarrollo Móvil', 'Seguridad Informática', 'Calidad de Software', 'Emprendimiento Digital'],
          ['Arquitectura de Software', 'Computación en la Nube', 'Inteligencia de Negocios', 'Pruebas Automatizadas', 'Gestión de TI', 'Innovación Tecnológica'],
          ['Proyecto Integrador DSI', 'Auditoría de Sistemas', 'DevOps y Despliegue', 'Legislación Informática', 'Gobierno Digital', 'Experiencias Formativas Finales'],
        ]
      : [
          ['Contabilidad General I', 'Documentación Mercantil', 'Matemática Financiera', 'Legislación Laboral', 'Comunicación Efectiva', 'Ofimática Contable'],
          ['Contabilidad General II', 'Plan Contable Empresarial', 'Estadística Aplicada', 'Legislación Tributaria I', 'Inglés Técnico', 'Economía Empresarial'],
          ['Contabilidad de Costos I', 'Legislación Tributaria II', 'Contabilidad Gubernamental I', 'Software Contable', 'Administración General', 'Ética Profesional'],
          ['Contabilidad de Costos II', 'Contabilidad Gubernamental II', 'Estados Financieros I', 'Presupuesto Público', 'Finanzas Corporativas I', 'Emprendimiento'],
          ['Estados Financieros II', 'Auditoría Financiera I', 'Tributación Aplicada', 'Finanzas Corporativas II', 'Control Interno', 'Innovación Empresarial'],
          ['Auditoría Financiera II', 'Peritaje Contable', 'Análisis e Interpretación EEFF', 'Proyecto Integrador Contable', 'Normas NIIF Aplicadas', 'Experiencias Formativas Finales'],
        ];

  const etiquetas = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const periodos = ['2021-I', '2021-II', '2022-I', '2022-II', '2023-I', '2023-II'];

  return etiquetas.map((sem, idx) => ({
    semestre: sem,
    periodo: periodos[idx],
    creditos: 22,
    horas: 480,
    promedioSemestre: 17.0,
    asignaturas: cursos[idx].map((nombre, j) => ({
      codigo: `${prefijo}-${idx + 1}0${j + 1}`,
      nombre,
      creditos: j < 3 ? 4 : 3,
      horas: j < 3 ? 90 : 70,
      nota: 17,
      estado: 'APROBADO',
    })),
  }));
}

interface RegistroAcademicoDemo {
  dni: string;
  apellidosNombres: string;
  codigoMatricula: string;
  programaEstudios: string;
  numeroActaFinal: string;
  prefijo: 'DSI' | 'CONT';
}

const REGISTROS_ACADEMICOS_DEMO: readonly RegistroAcademicoDemo[] = [
  {
    dni: '99000101',
    apellidosNombres: 'Estudiante Demo DSI Externo',
    codigoMatricula: 'MAT-2021-DSI-0101',
    programaEstudios: 'Desarrollo de Sistemas de Información',
    numeroActaFinal: 'ACT-DSI-DEMO-2026-0101',
    prefijo: 'DSI',
  },
  {
    dni: '99000102',
    apellidosNombres: 'Estudiante Demo Contabilidad Externo',
    codigoMatricula: 'MAT-2021-CONT-0102',
    programaEstudios: 'Contabilidad',
    numeroActaFinal: 'ACT-CONT-DEMO-2026-0102',
    prefijo: 'CONT',
  },
  {
    dni: '00000106',
    apellidosNombres: 'Usuario Interno TI Demo Institucional',
    codigoMatricula: 'MAT-2021-DSI-0106',
    programaEstudios: 'Desarrollo de Sistemas de Información',
    numeroActaFinal: 'ACT-DSI-DEMO-2026-0106',
    prefijo: 'DSI',
  },
  {
    dni: '00000049',
    apellidosNombres: 'Ciudadano Administrado Demo Sandbox',
    codigoMatricula: 'MAT-2021-DSI-0049',
    programaEstudios: 'Desarrollo de Sistemas de Información',
    numeroActaFinal: 'ACT-DSI-DEMO-2026-0049',
    prefijo: 'DSI',
  },
];

const VERSION_TUPA_SEED_VIGENTE = 'TUPA-2026-V1';

async function asegurarAreasOperativasTupa(pool: Pool): Promise<boolean> {
  const instRes = await pool.query<{ institucion_id: string }>(
    `SELECT institucion_id::text FROM sigd_org.institucion WHERE codigo = 'IESTP_SUIZA' AND activo = TRUE LIMIT 1`,
  );
  const instId = instRes.rows[0]?.institucion_id ?? INSTITUCION_ID_CANONICO;

  // Asegurar cargo RESP_CI si no existe (fallback ante ejecución directa sin migración 64 previa)
  await pool.query(
    `INSERT INTO sigd_org.cargo (codigo, nombre, descripcion, vigente, institucion_id)
     VALUES ('RESP_CI', 'Responsable del Centro de Idiomas',
             'Responsable académico y operativo del Centro de Idiomas', TRUE, $1::uuid)
     ON CONFLICT (codigo) DO UPDATE SET vigente = TRUE`,
    [instId],
  ).catch(() => undefined);

  const padreUfc = await pool.query<{ area_id: string }>(
    `SELECT area_id::text FROM sigd_org.area WHERE codigo IN ('UA', 'DG') AND vigente = TRUE
      ORDER BY CASE codigo WHEN 'UA' THEN 1 ELSE 2 END LIMIT 1`,
  );
  await pool.query(
    `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
     VALUES ('UFC', 'Unidad de Formación Continua', $1::uuid, $2::uuid, TRUE)
     ON CONFLICT (codigo) DO UPDATE SET vigente = TRUE`,
    [padreUfc.rows[0]?.area_id ?? null, instId],
  );

  const existenteCi = await pool.query<{ area_id: string }>(
    `SELECT area_id::text FROM sigd_org.area WHERE codigo = 'CI' LIMIT 1`,
  );
  if (existenteCi.rows.length > 0) {
    await pool.query(`UPDATE sigd_org.area SET vigente = TRUE WHERE codigo = 'CI' AND vigente = FALSE`);
    return false;
  }
  const padreCi = await pool.query<{ area_id: string; institucion_id: string | null }>(
    `SELECT area_id::text, institucion_id::text
       FROM sigd_org.area
      WHERE codigo IN ('UFC', 'UA', 'DG') AND vigente = TRUE
      ORDER BY CASE codigo WHEN 'UFC' THEN 1 WHEN 'UA' THEN 2 ELSE 3 END
      LIMIT 1`,
  );
  const res = await pool.query(
    `INSERT INTO sigd_org.area (codigo, nombre, area_padre_id, institucion_id, vigente)
     VALUES ('CI', 'Centro de Idiomas', $1::uuid, $2::uuid, TRUE)
     ON CONFLICT (codigo) DO NOTHING
     RETURNING area_id`,
    [padreCi.rows[0]?.area_id ?? null, padreCi.rows[0]?.institucion_id ?? instId],
  );
  return res.rows.length > 0;
}

/**
 * Siembra de forma estrictamente idempotente y concurrente las tarifas fijas
 * correspondientes exclusivamente a la versión vigente `TUPA-2026-V1`.
 * Reglas de seguridad financiera (P0 3.5):
 * - Si la versión activa del TUPA ya no es `TUPA-2026-V1`, no siembra nada.
 * - Si un procedimiento ya cuenta con CUALQUIER tarifa previa (VALIDADA, RECHAZADA,
 *   PROPUESTA o vencida con vigente_hasta), JAMÁS crea ni reactiva otra fila.
 * - Usa bloqueo consultivo transaccional (`pg_advisory_xact_lock`) para evitar carreras.
 */
export async function asegurarTarifasValidadasTupa(pool: Pool): Promise<number> {
  const client = await pool.connect();
  let creadas = 0;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`seed_tarifas_${VERSION_TUPA_SEED_VIGENTE}`]);

    // Verificar versión TUPA vigente exacta (si existe tabla de versionado M18)
    let versionIdActiva: string | null = null;
    const tieneVersionadoRes = await client.query<{ reg: string | null }>(
      `SELECT to_regclass('sigd_doc.tupa_catalogo_version')::text AS reg`,
    );
    if (tieneVersionadoRes.rows[0]?.reg) {
      const verRes = await client.query<{ version_id: string; codigo_version: string }>(
        `SELECT version_id::text, codigo_version
           FROM sigd_doc.tupa_catalogo_version
          WHERE vigente = TRUE AND estado = 'VIGENTE'
          LIMIT 1`,
      );
      const verActiva = verRes.rows[0];
      if (!verActiva || verActiva.codigo_version !== VERSION_TUPA_SEED_VIGENTE) {
        await client.query('COMMIT');
        return 0;
      }
      versionIdActiva = verActiva.version_id;
    }

    const mapaConceptosBase = new Map(TARIFAS_VALIDADAS_TUPA.map((t) => [t.codigo, t]));
    const listaCompleta: Array<{ codigo: string; importe: string; concepto: string }> = [
      ...TARIFAS_VALIDADAS_TUPA,
    ];
    for (const extra of obtenerTarifasFijasTupaParaSeed()) {
      if (!mapaConceptosBase.has(extra.codigo)) {
        listaCompleta.push(extra);
      }
    }

    for (const item of listaCompleta) {
      const tramiteRes = versionIdActiva
        ? await client.query<{ tipo_tramite_id: string; denominacion: string; tupa_fuente: unknown }>(
            `SELECT tipo_tramite_id::text, denominacion, tupa_fuente
               FROM sigd_doc.tipo_tramite_tupa
              WHERE codigo = $1 AND vigente = TRUE AND version_id = $2::uuid
              LIMIT 1`,
            [item.codigo, versionIdActiva],
          )
        : await client.query<{ tipo_tramite_id: string; denominacion: string; tupa_fuente: unknown }>(
            `SELECT tipo_tramite_id::text, denominacion, tupa_fuente
               FROM sigd_doc.tipo_tramite_tupa
              WHERE codigo = $1 AND vigente = TRUE
              LIMIT 1`,
            [item.codigo],
          );
      const tramite = tramiteRes.rows[0];
      if (!tramite) continue;

      // No reactivar tarifas vencidas, rechazadas o pertenecientes a decisiones previas:
      // si ya existe cualquier registro histórico o vigente para ese tipo_tramite_id, se respeta íntegramente.
      const existente = await client.query<{ id: string }>(
        `SELECT id::text
           FROM sigd_tes.tarifa
          WHERE tipo_tramite_id = $1::uuid
          LIMIT 1`,
        [tramite.tipo_tramite_id],
      );
      if (existente.rows.length > 0) continue;

      const conceptoFinal = mapaConceptosBase.has(item.codigo)
        ? item.concepto
        : (tramite.denominacion || item.concepto);
      const fuenteSerializada = JSON.stringify(tramite.tupa_fuente ?? { codigoInterno: item.codigo, importe: item.importe });
      const origenSha = crypto.createHash('sha256').update(fuenteSerializada, 'utf8').digest('hex');

      await client.query(
        `INSERT INTO sigd_tes.tarifa (
           tipo_tramite_id, importe, moneda, concepto, fuente,
           vigente_desde, estado, validada_en, origen_catalogo_sha256
         ) VALUES (
           $1::uuid, $2::numeric, 'PEN',
           $3, $4,
           DATE '2026-01-01', 'VALIDADA', now(), $5
         )`,
        [
          tramite.tipo_tramite_id,
          item.importe,
          conceptoFinal,
          `TUPA Institucional Suiza 2026 (${VERSION_TUPA_SEED_VIGENTE}) — ${item.codigo} (S/ ${item.importe})`,
          origenSha,
        ],
      );
      creadas += 1;
    }

    await client.query('COMMIT');
    return creadas;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function asegurarRegistrosAcademicosDemo(pool: Pool): Promise<number> {
  let insertados = 0;
  for (const reg of REGISTROS_ACADEMICOS_DEMO) {
    const personaRes = await pool.query<{ id_persona: string }>(
      `SELECT id_persona::text FROM sigd_auth.persona WHERE tipo = 'NATURAL' AND id_documento = $1 LIMIT 1`,
      [reg.dni],
    );
    const personaId = personaRes.rows[0]?.id_persona ?? null;
    const semestres = construirSemestresDemo(reg.prefijo);

    const res = await pool.query(
      `INSERT INTO sigd_doc.registro_estudios_superiores (
         tipo_documento_identidad, numero_documento_identidad, persona_id,
         apellidos_nombres, codigo_matricula, programa_estudios,
         plan_estudios, periodo_ingreso, periodo_egreso,
         total_semestres, semestres_aprobados, horas_academicas_totales,
         creditos_totales, promedio_final, nota_minima_aprobatoria,
         fecha_inicio, fecha_termino, culminado, aprobado,
         numero_acta_final, estado_academico, observaciones
       ) VALUES (
         'DNI', $1, $2::uuid,
         $3, $4, $5,
         'Plan Modular 2021-2023', '2021-I', '2023-II',
         6, $6::jsonb, 2880,
         132.00, 17.00, 13.00,
         DATE '2021-03-22', DATE '2023-12-15', TRUE, TRUE,
         $7, 'CULMINADO_APROBADO',
         'Registro académico sintético DEMO (6 semestres culminados y aprobados) para SUZ26-035.'
       )
       ON CONFLICT (numero_documento_identidad, numero_acta_final) DO NOTHING`,
      [
        reg.dni,
        personaId,
        reg.apellidosNombres,
        reg.codigoMatricula,
        reg.programaEstudios,
        JSON.stringify(semestres),
        reg.numeroActaFinal,
      ],
    );
    if ((res.rowCount ?? 0) > 0) insertados += 1;
  }
  return insertados;
}

async function asegurarPerfilYOperacionInstitucional(
  client: PoolClient,
  spec: CuentaDemoSpec,
  idUsuario: string,
  idPersona: string,
  institucionId: string,
): Promise<void> {
  // 1. Membresía institucional (sin degradar clasificaciones previas; fija EXTERNO_PORTAL o INTERNO_VALIDADO)
  const tipoMembresia = spec.vinculoInterno
    ? 'INTERNO_VALIDADO'
    : spec.esCiudadano
      ? 'EXTERNO_PORTAL'
      : 'INTERNO_VALIDADO';
  await client.query(
    `INSERT INTO sigd_auth.usuario_institucion (id_usuario, institucion_id, activo, tipo_membresia, clasificado_en, motivo_clasificacion)
     VALUES ($1::uuid, $2::uuid, TRUE, $3, now(), 'Configuración institucional DEMO')
     ON CONFLICT (id_usuario, institucion_id) DO UPDATE
       SET activo = TRUE,
           tipo_membresia = CASE
             WHEN sigd_auth.usuario_institucion.tipo_membresia IS NULL
               OR sigd_auth.usuario_institucion.tipo_membresia = 'SIN_CLASIFICAR'
               THEN EXCLUDED.tipo_membresia
             ELSE sigd_auth.usuario_institucion.tipo_membresia
           END`,
    [idUsuario, institucionId, tipoMembresia],
  );

  // 2. Rol y área institucional (ADMINISTRADOR opera siempre con alcance GLOBAL: area_id = NULL)
  const rolRes = await client.query<{ rol_id: string }>(
    `SELECT rol_id::text FROM sigd_org.rol_sistema WHERE codigo = $1 AND vigente = TRUE LIMIT 1`,
    [spec.rolCodigo],
  );
  const areaRes = spec.areaCodigo
    ? await client.query<{ area_id: string }>(
        `SELECT area_id::text FROM sigd_org.area WHERE codigo = $1 AND institucion_id = $2::uuid AND vigente = TRUE LIMIT 1`,
        [spec.areaCodigo, institucionId],
      )
    : { rows: [] as Array<{ area_id: string }> };
  const areaId = areaRes.rows[0]?.area_id ?? null;
  const rolAreaId = spec.rolCodigo === 'ADMINISTRADOR' ? null : areaId;

  if (rolRes.rows[0]?.rol_id) {
    if (spec.rolCodigo === 'ADMINISTRADOR') {
      // Cerrar cualquier asignación histórica de ADMINISTRADOR acotada a área para evitar duplicados de contexto
      await client.query(
        `UPDATE sigd_org.usuario_rol
            SET vigente_hasta = now()
          WHERE id_usuario = $1::uuid
            AND rol_id = $2::uuid
            AND area_id IS NOT NULL
            AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
        [idUsuario, rolRes.rows[0].rol_id],
      );
    } else if (rolAreaId !== null) {
      // Si el inventario asigna un área concreta (ej. Archivo Central AC), cerrar filas previas sin área para el mismo rol
      await client.query(
        `UPDATE sigd_org.usuario_rol
            SET vigente_hasta = now()
          WHERE id_usuario = $1::uuid
            AND rol_id = $2::uuid
            AND area_id IS NULL
            AND (vigente_hasta IS NULL OR vigente_hasta > now())`,
        [idUsuario, rolRes.rows[0].rol_id],
      );
    }

    if (spec.revocarOtrosRoles) {
      await client.query(
        `UPDATE sigd_org.usuario_rol
            SET vigente_hasta = now()
          WHERE id_usuario = $1::uuid
            AND institucion_id = $4::uuid
            AND (vigente_hasta IS NULL OR vigente_hasta > now())
            AND (rol_id <> $2::uuid OR (area_id IS DISTINCT FROM $3::uuid))`,
        [idUsuario, rolRes.rows[0].rol_id, rolAreaId, institucionId],
      );
    }

    await client.query(
      `INSERT INTO sigd_org.usuario_rol (id_usuario, rol_id, area_id, institucion_id, vigente_desde)
       SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, now()
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_org.usuario_rol
          WHERE id_usuario = $1::uuid
            AND rol_id = $2::uuid
            AND institucion_id = $4::uuid
            AND (area_id IS NOT DISTINCT FROM $3::uuid)
            AND (vigente_hasta IS NULL OR vigente_hasta > now())
       )`,
      [idUsuario, rolRes.rows[0].rol_id, rolAreaId, institucionId],
    );
  }

  // 3. Cargo, perfil_usuario (incluyendo firma_electronica_habilitada) y asignacion_personal
  const cargoRes = spec.cargoCodigo
    ? await client.query<{ cargo_id: string }>(
        `SELECT cargo_id::text FROM sigd_org.cargo WHERE codigo = $1 LIMIT 1`,
        [spec.cargoCodigo],
      )
    : { rows: [] as Array<{ cargo_id: string }> };
  const cargoId = cargoRes.rows[0]?.cargo_id ?? null;

  if (cargoId || areaId || spec.firmaHabilitada || spec.telefono || spec.direccion || spec.ubigeoDistrito) {
    await client.query(
      `INSERT INTO sigd_auth.perfil_usuario (
         id_usuario, cargo_id, area_id, firma_electronica_habilitada,
         telefono, direccion, ubigeo_distrito, referencia
       )
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8)
       ON CONFLICT (id_usuario) DO UPDATE
         SET cargo_id = COALESCE(sigd_auth.perfil_usuario.cargo_id, EXCLUDED.cargo_id),
             area_id = COALESCE(sigd_auth.perfil_usuario.area_id, EXCLUDED.area_id),
             firma_electronica_habilitada = sigd_auth.perfil_usuario.firma_electronica_habilitada OR EXCLUDED.firma_electronica_habilitada,
             telefono = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.telefono), ''), EXCLUDED.telefono),
             direccion = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.direccion), ''), EXCLUDED.direccion),
             ubigeo_distrito = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.ubigeo_distrito), ''), EXCLUDED.ubigeo_distrito),
             referencia = COALESCE(NULLIF(TRIM(sigd_auth.perfil_usuario.referencia), ''), EXCLUDED.referencia)`,
      [
        idUsuario,
        cargoId,
        areaId,
        Boolean(spec.firmaHabilitada),
        spec.telefono ?? null,
        spec.direccion ?? null,
        spec.ubigeoDistrito ?? null,
        spec.referencia ?? null,
      ],
    );
  }
  if (spec.telefono || spec.direccion || spec.ubigeoDistrito || spec.referencia) {
    await client.query(
      `UPDATE sigd_auth.persona_natural
          SET telefono = COALESCE(NULLIF(TRIM(telefono), ''), $2),
              direccion = COALESCE(NULLIF(TRIM(direccion), ''), $3),
              ubigeo_distrito = COALESCE(NULLIF(TRIM(ubigeo_distrito), ''), $4),
              referencia = COALESCE(NULLIF(TRIM(referencia), ''), $5)
        WHERE id_persona = $1::uuid`,
      [
        idPersona,
        spec.telefono ?? null,
        spec.direccion ?? null,
        spec.ubigeoDistrito ?? null,
        spec.referencia ?? null,
      ],
    ).catch(() => undefined);
  }

  let asignacionId: string | null = null;
  if (cargoId && areaId) {
    await client.query(
      `INSERT INTO sigd_org.asignacion_personal (id_usuario, cargo_id, area_id, vigente_desde, institucion_id, documento_sustento)
       SELECT $1::uuid, $2::uuid, $3::uuid, now(), $4::uuid, 'MEMO-DEMO-INST-2026'
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_org.asignacion_personal
          WHERE id_usuario = $1::uuid
            AND cargo_id = $2::uuid
            AND area_id = $3::uuid
            AND vigente_hasta IS NULL
       )`,
      [idUsuario, cargoId, areaId, institucionId],
    );

    const asigRes = await client.query<{ id_asignacion: string }>(
      `SELECT id_asignacion::text
         FROM sigd_org.asignacion_personal
        WHERE id_usuario = $1::uuid
          AND cargo_id = $2::uuid
          AND area_id = $3::uuid
          AND institucion_id = $4::uuid
          AND vigente_hasta IS NULL
        ORDER BY vigente_desde DESC
        LIMIT 1`,
      [idUsuario, cargoId, areaId, institucionId],
    );
    asignacionId = asigRes.rows[0]?.id_asignacion ?? null;
  }

  // 3b. Responsable titular de unidad orgánica (sigd_org.unidad_responsable)
  if (spec.esResponsableUnidad && areaId && asignacionId) {
    const regPorRes = await client.query<{ id_usuario: string }>(
      `SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario = 'admin.demo' LIMIT 1`,
    );
    const registradoPor = regPorRes.rows[0]?.id_usuario ?? idUsuario;
    await client.query(
      `INSERT INTO sigd_org.unidad_responsable (
         institucion_id, area_id, id_asignacion, id_usuario,
         tipo_responsabilidad, documento_sustento, observaciones,
         vigente_desde, registrado_por
       )
       SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid,
              'TITULAR', 'MEMO-DEMO-RESP-2026', 'Designación titular institucional DEMO',
              now(), $5::uuid
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_org.unidad_responsable
          WHERE institucion_id = $1::uuid
            AND area_id = $2::uuid
            AND tipo_responsabilidad = 'TITULAR'
            AND vigente_hasta IS NULL
            AND revocado_en IS NULL
       )`,
      [institucionId, areaId, asignacionId, idUsuario, registradoPor],
    );
  }

  // 4. Facultad de despacho para firma digital del Director General (director.demo y geric.firma.demo)
  if (spec.facultadDespacho && cargoId) {
    await client.query(
      `INSERT INTO sigd_org.facultad_despacho (usuario_id, cargo_id, tipo_resolucion, vigente)
       SELECT $1::uuid, $2::uuid, NULL, TRUE
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_org.facultad_despacho
          WHERE usuario_id = $1::uuid AND vigente = TRUE
       )`,
      [idUsuario, cargoId],
    );
  }

  // 5. Identidad numérica de operador para RutaDoc (movimiento_tramite / derivaciones)
  if (spec.operadorId) {
    await client.query(
      `INSERT INTO sigd_auth.operador_identidad (id_usuario, operador_id)
       VALUES ($1::uuid, $2::bigint)
       ON CONFLICT DO NOTHING`,
      [idUsuario, spec.operadorId],
    );
  }

  // 6. Apertura de Casilla Electrónica para ciudadanos y solicitantes internos
  if (spec.esCiudadano || spec.vinculoInterno) {
    const cvd = `CVD-CASILLA-${idUsuario.slice(0, 8).toUpperCase()}`;
    const cuerpo = JSON.stringify({
      tipo: 'APERTURA_CASILLA',
      usuario: spec.usuario,
      correo: spec.correo,
      mensaje: 'Casilla Electrónica Institucional habilitada conforme al TUO de la Ley N° 27444.',
    });
    const hash = crypto.createHash('sha256').update(cuerpo).digest('hex');
    await client.query(
      `INSERT INTO sigd_auth.notificacion_casilla (
         usuario_id, correo_destinatario, cut, asunto, tipo_acto, numero_documento,
         cuerpo, referencia, estado, fecha_deposito, hash_sha256, cvd
       )
       SELECT $1::uuid, $2, NULL, 'Bienvenida a su Casilla Electrónica Institucional - IESTP Suiza',
              'Apertura de Casilla Electrónica', 'CASILLA-APERTURA-2026',
              $3::jsonb, 'Ley N° 27444 / TUO', 'NO_LEIDO', now(), $4, $5
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_auth.notificacion_casilla
          WHERE usuario_id = $1::uuid AND tipo_acto = 'Apertura de Casilla Electrónica'
       )`,
      [idUsuario, spec.correo, cuerpo, hash, cvd],
    );
  }

  // 7. Vínculo institucional validado para solicitantes internos (ej. soporte.demo en SUZ26-035 interno)
  if (spec.vinculoInterno) {
    const validadorRes = await client.query<{ id_usuario: string }>(
      `SELECT id_usuario::text FROM sigd_auth.cuenta_usuario WHERE usuario IN ('director.demo', 'operador.demo') ORDER BY usuario ASC LIMIT 1`,
    );
    const validadorId = validadorRes.rows[0]?.id_usuario ?? idUsuario;
    await client.query(
      `INSERT INTO sigd_auth.vinculo_institucional (
         id_persona, institucion_id, tipo_vinculo, estado, programa_codigo,
         fecha_inicio, validado_por, validado_en, fuente_validacion, documento_sustento,
         evidencia_verificada, evidencia_referencia, evidencia_verificada_por, evidencia_verificada_en
       )
       SELECT $1::uuid, $2::uuid, $3, 'ACTIVO', $4,
              now() - interval '30 days', $5::uuid, now(), $6, 'MEMO-VINCULO-DEMO-2026',
              TRUE, 'REF-VINCULO-DEMO-2026', $5::uuid, now()
       WHERE NOT EXISTS (
         SELECT 1 FROM sigd_auth.vinculo_institucional
          WHERE id_persona = $1::uuid
            AND institucion_id = $2::uuid
            AND estado = 'ACTIVO'
       )`,
      [
        idPersona,
        institucionId,
        spec.vinculoInterno.tipoVinculo,
        spec.vinculoInterno.programaCodigo,
        validadorId,
        spec.vinculoInterno.fuenteValidacion,
      ],
    );
  }
}

/**
 * Inicialización segura e idempotente de las 23 cuentas institucionales DEMO + cuentas ciudadanas,
 * perfiles institucionales, facultades de despacho para firma digital DNIe, operador_identidad,
 * vínculos internos, historiales académicos de 6 semestres y las 22 tarifas TUPA validadas.
 * - Jamás incrusta contraseñas en texto plano en el código fuente ni en logs: usa únicamente hashes
 *   Argon2id oficiales precalculados (o `DEMO_SEED_PASSWORD` para cuentas ciudadanas auxiliares).
 * - Antes de sincronizar una cuenta existente por primera vez en una versión (`DEMO_AUTH_SYNC_VERSION`),
 *   guarda un respaldo recuperable en `sigd_auth.demo_sync_respaldo` y registra la versión en
 *   `sigd_auth.demo_sync_control` para no sobrescribir futuros cambios de contraseña del usuario.
 * - Conserva IDs, relaciones, expedientes, pagos, documentos, historiales y cuentas fuera del inventario.
 */
/**
 * Bootstrap estructural mínimo e idempotente (sin datos ficticios ni cuentas/ciudadanos/historiales DEMO):
 * asegura únicamente las áreas operativas estructurales (UFC, CI) y el catálogo de tarifas TUPA validadas.
 */
export async function inicializarEstructuraInstitucional(
  pool: Pool,
): Promise<{ areasAseguradas: boolean; tarifasValidadasCreadas: number }> {
  let areasAseguradas = false;
  let tarifasValidadasCreadas = 0;
  try {
    await asegurarAreasOperativasTupa(pool);
    areasAseguradas = true;
  } catch (error) {
    console.error('[BOOTSTRAP_ESTRUCTURA] Error asegurando áreas UFC / CI:', error instanceof Error ? error.message : error);
  }
  try {
    tarifasValidadasCreadas = await asegurarTarifasValidadasTupa(pool);
  } catch (error) {
    console.error('[BOOTSTRAP_ESTRUCTURA] Error asegurando tarifas validadas TUPA:', error instanceof Error ? error.message : error);
  }
  return { areasAseguradas, tarifasValidadasCreadas };
}

export async function inicializarCuentasDemoSeguras(
  pool: Pool,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  creadas: string[];
  existentes: string[];
  sincronizadas: string[];
  registrosAcademicosCreados: number;
  tarifasValidadasCreadas: number;
  omitido: boolean;
}> {
  if (env.SIGD_ENTORNO_OFICIAL === 'true') {
    console.log('[SEED_DEMO] Omitido: SIGD_ENTORNO_OFICIAL=true prohíbe cuentas DEMO.');
    return { creadas: [], existentes: [], sincronizadas: [], registrosAcademicosCreados: 0, tarifasValidadasCreadas: 0, omitido: true };
  }

  const passwordBase = (env.DEMO_SEED_PASSWORD ?? '').trim();
  const passwordHashFallback =
    passwordBase.length >= 12
      ? await argon2.hash(passwordBase, { type: argon2.argon2id })
      : null;

  const instRes = await pool.query<{ institucion_id: string }>(
    `SELECT institucion_id::text FROM sigd_org.institucion WHERE codigo = 'IESTP_SUIZA' AND activo = TRUE LIMIT 1`,
  );
  const institucionId = instRes.rows[0]?.institucion_id ?? INSTITUCION_ID_CANONICO;

  // Asegurar áreas UFC y CI ANTES de crear/asignar cuentas responsables para dichas áreas
  try {
    await asegurarAreasOperativasTupa(pool);
  } catch (error) {
    console.error('[SEED_DEMO] Error asegurando áreas UFC / CI previas al seed:', error instanceof Error ? error.message : error);
  }

  const tablasSyncRes = await pool
    .query<{ respaldo: string | null; control: string | null }>(
      `SELECT to_regclass('sigd_auth.demo_sync_respaldo')::text AS respaldo,
              to_regclass('sigd_auth.demo_sync_control')::text AS control`,
    )
    .catch(() => ({ rows: [{ respaldo: null, control: null }] }));
  const tieneTablasSync = Boolean(tablasSyncRes.rows[0]?.respaldo && tablasSyncRes.rows[0]?.control);

  const creadas: string[] = [];
  const existentes: string[] = [];
  const sincronizadas: string[] = [];

  const incluirCiudadanosDemo = env.SIGD_SEED_DEMO_OPERATIVO === 'true';
  const cuentas: CuentaDemoSpec[] = CUENTAS_DEMO_SINTETICAS
    .filter((c) => incluirCiudadanosDemo || !c.esCiudadano)
    .map((c) => {
      if (c.usuario === 'ciudadano.dsi.demo' && env.DEMO_CITIZEN_REAL_EMAIL?.trim()) {
        return { ...c, correo: env.DEMO_CITIZEN_REAL_EMAIL.trim().toLowerCase() };
      }
      return c;
    });

  for (const spec of cuentas) {
    const hashEfectivo = spec.passwordHash ?? passwordHashFallback;
    if (!hashEfectivo) {
      // Cuentas auxiliares sin hash precalculado requieren DEMO_SEED_PASSWORD (>= 12 caracteres)
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const yaExiste = await client.query<{
        id_usuario: string;
        id_persona: string;
        usuario: string;
        correo: string;
        password_hash: string;
        activo: boolean;
      }>(
        `SELECT id_usuario::text, id_persona::text, usuario, correo, password_hash, activo
           FROM sigd_auth.cuenta_usuario
          WHERE LOWER(usuario) = LOWER($1)
          LIMIT 1
          FOR UPDATE`,
        [spec.usuario],
      );

      let idUsuario: string | undefined;
      let idPersona: string;

      if (yaExiste.rows.length > 0) {
        const cuentaActual = yaExiste.rows[0];
        idUsuario = cuentaActual.id_usuario;
        idPersona = cuentaActual.id_persona;
        existentes.push(spec.usuario);

        // Sincronización controlada, con respaldo recuperable e idempotente por versión (solo cuentas con hash del inventario)
        if (spec.passwordHash) {
          let yaAplicada = false;
          if (tieneTablasSync) {
            const ctrlRes = await client.query<{ ok: boolean }>(
              `SELECT TRUE AS ok
                 FROM sigd_auth.demo_sync_control
                WHERE LOWER(usuario) = LOWER($1) AND sync_version = $2
                LIMIT 1`,
              [spec.usuario, DEMO_AUTH_SYNC_VERSION],
            );
            yaAplicada = ctrlRes.rows.length > 0;
          }

          if (!yaAplicada) {
            if (tieneTablasSync) {
              const rolesPreviosRes = await client.query<{ roles: unknown }>(
                `SELECT COALESCE(
                   jsonb_agg(jsonb_build_object('rol', r.codigo, 'areaId', ur.area_id)),
                   '[]'::jsonb
                 ) AS roles
                   FROM sigd_org.usuario_rol ur
                   JOIN sigd_org.rol_sistema r ON r.rol_id = ur.rol_id
                  WHERE ur.id_usuario = $1::uuid
                    AND (ur.vigente_hasta IS NULL OR ur.vigente_hasta > now())`,
                [idUsuario],
              );

              await client.query(
                `INSERT INTO sigd_auth.demo_sync_respaldo (
                   sync_version, id_usuario, usuario, correo_anterior,
                   password_hash_anterior, activo_anterior, roles_anteriores
                 ) VALUES ($1, $2::uuid, $3, $4, $5, $6, $7::jsonb)`,
                [
                  DEMO_AUTH_SYNC_VERSION,
                  idUsuario,
                  cuentaActual.usuario,
                  cuentaActual.correo,
                  cuentaActual.password_hash,
                  cuentaActual.activo,
                  JSON.stringify(rolesPreviosRes.rows[0]?.roles ?? []),
                ],
              );
            }

            let correoFinal = cuentaActual.correo;
            if (cuentaActual.correo.toLowerCase() !== spec.correo.toLowerCase()) {
              const correoOcupado = await client.query<{ id_usuario: string }>(
                `SELECT id_usuario::text
                   FROM sigd_auth.cuenta_usuario
                  WHERE LOWER(correo) = LOWER($1) AND id_usuario <> $2::uuid
                  LIMIT 1`,
                [spec.correo, idUsuario],
              );
              if (correoOcupado.rows.length === 0) {
                correoFinal = spec.correo;
              }
            }

            await client.query(
              `UPDATE sigd_auth.cuenta_usuario
                  SET password_hash = $2,
                      correo = $3,
                      activo = TRUE
                WHERE id_usuario = $1::uuid`,
              [idUsuario, spec.passwordHash, correoFinal],
            );

            if (tieneTablasSync) {
              await client.query(
                `INSERT INTO sigd_auth.demo_sync_control (usuario, sync_version, id_usuario)
                 VALUES ($1, $2, $3::uuid)
                 ON CONFLICT (usuario, sync_version) DO NOTHING`,
                [spec.usuario, DEMO_AUTH_SYNC_VERSION, idUsuario],
              );
            }
            sincronizadas.push(spec.usuario);
          }
        }
      } else {
        let correoEfectivo = spec.correo;
        const correoOcupado = await client.query<{ usuario: string }>(
          `SELECT usuario FROM sigd_auth.cuenta_usuario WHERE LOWER(correo) = LOWER($1) LIMIT 1`,
          [correoEfectivo],
        );
        if (correoOcupado.rows.length > 0) {
          correoEfectivo = `${spec.usuario}.cuenta@sandbox.invalid`;
        }

        const personaRes = await client.query<{ id_persona: string }>(
          `INSERT INTO sigd_auth.persona (tipo, id_documento)
           VALUES ('NATURAL', $1)
           ON CONFLICT (tipo, id_documento) DO UPDATE SET id_documento = EXCLUDED.id_documento
           RETURNING id_persona::text`,
          [spec.dni],
        );
        idPersona = personaRes.rows[0].id_persona;

        await client.query(
          `INSERT INTO sigd_auth.persona_natural (id_persona, nombres, apellidos, nombre_completo, correo)
           VALUES ($1::uuid, $2, $3, $4, $5)
           ON CONFLICT (id_persona) DO NOTHING`,
          [idPersona, spec.nombres, spec.apellidos, `${spec.nombres} ${spec.apellidos}`, correoEfectivo],
        );

        const cuentaRes = await client.query<{ id_usuario: string }>(
          `INSERT INTO sigd_auth.cuenta_usuario (id_persona, usuario, correo, password_hash, activo)
           VALUES ($1::uuid, $2, $3, $4, TRUE)
           ON CONFLICT (usuario) DO NOTHING
           RETURNING id_usuario::text`,
          [idPersona, spec.usuario, correoEfectivo, hashEfectivo],
        );

        idUsuario = cuentaRes.rows[0]?.id_usuario;
        if (idUsuario) {
          creadas.push(spec.usuario);
          if (tieneTablasSync && spec.passwordHash) {
            await client.query(
              `INSERT INTO sigd_auth.demo_sync_control (usuario, sync_version, id_usuario)
               VALUES ($1, $2, $3::uuid)
               ON CONFLICT (usuario, sync_version) DO NOTHING`,
              [spec.usuario, DEMO_AUTH_SYNC_VERSION, idUsuario],
            );
          }
        } else {
          existentes.push(spec.usuario);
        }
      }

      if (idUsuario) {
        await asegurarPerfilYOperacionInstitucional(client, spec, idUsuario, idPersona, institucionId);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      console.error(`[SEED_DEMO] Error inicializando ${spec.usuario}:`, error instanceof Error ? error.message : error);
    } finally {
      client.release();
    }
  }

  let registrosAcademicosCreados = 0;
  let tarifasValidadasCreadas = 0;
  if (env.SIGD_DEMO_HISTORIAL_AUTO === 'true') {
    try {
      registrosAcademicosCreados = await asegurarRegistrosAcademicosDemo(pool);
    } catch (error) {
      console.error('[SEED_DEMO] Error sembrando registros académicos DEMO:', error instanceof Error ? error.message : error);
    }
  } else {
    console.log('[SEED_DEMO] Historiales académicos sintéticos automáticos desactivados (SIGD_DEMO_HISTORIAL_AUTO != true).');
  }
  try {
    tarifasValidadasCreadas = await asegurarTarifasValidadasTupa(pool);
  } catch (error) {
    console.error('[SEED_DEMO] Error asegurando tarifas validadas TUPA:', error instanceof Error ? error.message : error);
  }

  console.log(
    `[SEED_DEMO] Completado. Creadas: ${creadas.length}, Existentes: ${existentes.length}, Sincronizadas (${DEMO_AUTH_SYNC_VERSION}): ${sincronizadas.length}, Historiales 6 sem.: ${registrosAcademicosCreados}, Tarifas TUPA creadas: ${tarifasValidadasCreadas}.`,
  );
  return { creadas, existentes, sincronizadas, registrosAcademicosCreados, tarifasValidadasCreadas, omitido: false };
}

// Ejecución CLI directa: `npm run seed:demo`
const esEjecucionDirecta =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('seed-demo-seguro.ts') || process.argv[1].endsWith('seed-demo-seguro.js'));

if (esEjecucionDirecta) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('[SEED_DEMO] Se requiere DATABASE_URL.');
    process.exit(1);
  }
  const pool = crearPool(databaseUrl);
  inicializarCuentasDemoSeguras(pool)
    .then(() => pool.end())
    .catch((err) => {
      console.error('[SEED_DEMO] Fallo fatal:', err);
      return pool.end().finally(() => process.exit(1));
    });
}
