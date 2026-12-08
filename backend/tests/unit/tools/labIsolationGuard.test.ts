import { describe, expect, it } from 'vitest';
import { validarAislamientoLaboratorio } from '../../../src/tools/lab/labIsolationGuard.js';

function crearEnvLabValido(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgres://postgres:secret@172.20.157.19:5432/sigd_lab',
    S3_BUCKET: 'sigd-lab-expedientes',
    S3_BUCKET_DOCUMENTOS: 'sigd-lab-documentos',
    MEMORANDO_STORAGE_DIR: 'C:\\WorkSpace\\SIGD\\backend\\.lab-storage\\documentos-internos',
    REDIS_URL: 'redis://127.0.0.1:6379/2',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_SECURE: 'false',
    PORT: '3001',
    FRONTEND_PORT: '5174',
  };
}

describe('labIsolationGuard — validación fail-closed de aislamiento', () => {
  it('acepta configuración estrictamente aislada de laboratorio', () => {
    const res = validarAislamientoLaboratorio(crearEnvLabValido(), { exigirPuertosLab: true });
    expect(res.databaseName).toBe('sigd_lab');
    expect(res.s3BucketExpedientes).toBe('sigd-lab-expedientes');
    expect(res.s3BucketDocumentos).toBe('sigd-lab-documentos');
    expect(res.redisDb).toBe(2);
    expect(res.smtpHost).toBe('127.0.0.1');
    expect(res.smtpPort).toBe(1025);
  });

  it('rechaza sigd_prueba o cualquier BD distinta de sigd_lab', () => {
    const env = {
      ...crearEnvLabValido(),
      DATABASE_URL: 'postgres://postgres:secret@172.20.157.19:5432/sigd_prueba',
    };
    expect(() => validarAislamientoLaboratorio(env)).toThrow(/sigd_prueba/);
  });

  it('rechaza buckets operativos sigd-expedientes y sigd-documentos', () => {
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), S3_BUCKET: 'sigd-expedientes' }),
    ).toThrow(/sigd-expedientes/);
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), S3_BUCKET_DOCUMENTOS: 'sigd-documentos' }),
    ).toThrow(/sigd-documentos/);
  });

  it('rechaza Redis DB 0 (operativo) o sin índice lógico dedicado', () => {
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), REDIS_URL: 'redis://127.0.0.1:6379/0' }),
    ).toThrow(/REDIS_URL/);
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), REDIS_URL: 'redis://127.0.0.1:6379' }),
    ).toThrow(/REDIS_URL/);
  });

  it('rechaza almacenamiento real backend/storage', () => {
    expect(() =>
      validarAislamientoLaboratorio({
        ...crearEnvLabValido(),
        MEMORANDO_STORAGE_DIR: 'C:\\WorkSpace\\SIGD\\backend\\storage\\documentos-internos',
      }),
    ).toThrow(/MEMORANDO_STORAGE_DIR/);
  });

  it('rechaza configuraciones SMTP externas o con TLS productivo', () => {
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465', SMTP_SECURE: 'true' }),
    ).toThrow(/SMTP_HOST/);
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), SMTP_PORT: '587' }),
    ).toThrow(/SMTP_PORT/);
  });

  it('rechaza NODE_ENV=production y puertos operativos 3000/5173', () => {
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), NODE_ENV: 'production' }),
    ).toThrow(/NODE_ENV=production/);
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), PORT: '3000' }, { exigirPuertosLab: true }),
    ).toThrow(/3000/);
    expect(() =>
      validarAislamientoLaboratorio({ ...crearEnvLabValido(), FRONTEND_PORT: '5173' }, { exigirPuertosLab: true }),
    ).toThrow(/5173/);
  });

  it('permite Gmail real solo con LAB_ALLOW_REAL_GMAIL=true, SIGD_LAB_MODE=true y credenciales válidas en entorno no productivo', () => {
    const res = validarAislamientoLaboratorio({
      ...crearEnvLabValido(),
      SIGD_LAB_MODE: 'true',
      LAB_ALLOW_REAL_GMAIL: 'true',
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_USER: 'sistemaestudiantil01@gmail.com',
      SMTP_PASSWORD: 'abcd efgh ijkl mnop',
    });
    expect(res.smtpHost).toBe('smtp.gmail.com');
    expect(res.smtpPort).toBe(465);
  });

  it('rechaza LAB_ALLOW_REAL_GMAIL=true si falta SIGD_LAB_MODE=true, credenciales o se usa otro host externo', () => {
    expect(() =>
      validarAislamientoLaboratorio({
        ...crearEnvLabValido(),
        LAB_ALLOW_REAL_GMAIL: 'true',
        SMTP_HOST: 'smtp.gmail.com',
        SMTP_PORT: '465',
        SMTP_SECURE: 'true',
        SMTP_USER: 'sistemaestudiantil01@gmail.com',
        SMTP_PASSWORD: 'abcdefghijklmnop',
      }),
    ).toThrow(/LAB_ALLOW_REAL_GMAIL/);

    expect(() =>
      validarAislamientoLaboratorio({
        ...crearEnvLabValido(),
        SIGD_LAB_MODE: 'true',
        LAB_ALLOW_REAL_GMAIL: 'true',
        SMTP_HOST: 'smtp.gmail.com',
        SMTP_PORT: '465',
        SMTP_SECURE: 'true',
      }),
    ).toThrow(/SMTP_PASSWORD/);

    expect(() =>
      validarAislamientoLaboratorio({
        ...crearEnvLabValido(),
        SIGD_LAB_MODE: 'true',
        LAB_ALLOW_REAL_GMAIL: 'true',
        SMTP_HOST: 'smtp.otro.com',
        SMTP_PORT: '465',
        SMTP_SECURE: 'true',
        SMTP_USER: 'user@otro.com',
        SMTP_PASSWORD: 'secret',
      }),
    ).toThrow(/SMTP_HOST/);
  });
});
