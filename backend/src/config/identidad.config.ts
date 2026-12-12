import { z } from 'zod';

const esquemaIdentidadConfig = z.object({
  SIGD_IDENTIDAD_MODELO_ACTIVO: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  SIGD_IDENTIDAD_INSTITUCION_CODIGO: z.string().trim().min(2).default('IESTP_SUIZA'),
});

export interface ConfiguracionModeloIdentidad {
  modeloIdentidadActivado: boolean;
  institucionCodigoPorDefecto: string;
}

/**
 * Separa explícitamente la existencia física de tablas (Migración 41)
 * de la activación operativa efectiva del modelo institucional.
 * Por defecto permanece desactivado (`false`) hasta completar la transición controlada.
 */
export function obtenerConfiguracionIdentidad(
  env: NodeJS.ProcessEnv = process.env,
): ConfiguracionModeloIdentidad {
  const parsed = esquemaIdentidadConfig.safeParse({
    SIGD_IDENTIDAD_MODELO_ACTIVO: env.SIGD_IDENTIDAD_MODELO_ACTIVO,
    SIGD_IDENTIDAD_INSTITUCION_CODIGO: env.SIGD_IDENTIDAD_INSTITUCION_CODIGO,
  });

  if (!parsed.success) {
    return {
      modeloIdentidadActivado: false,
      institucionCodigoPorDefecto: 'IESTP_SUIZA',
    };
  }

  return {
    modeloIdentidadActivado: parsed.data.SIGD_IDENTIDAD_MODELO_ACTIVO,
    institucionCodigoPorDefecto: parsed.data.SIGD_IDENTIDAD_INSTITUCION_CODIGO,
  };
}

export function esModeloIdentidadActivado(env: NodeJS.ProcessEnv = process.env): boolean {
  return obtenerConfiguracionIdentidad(env).modeloIdentidadActivado;
}
