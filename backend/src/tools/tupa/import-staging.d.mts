export function importarStaging(
  cliente: unknown,
  valor: unknown,
  opciones?: { aplicar?: boolean; permitirAprobadosPrototipo?: boolean },
): Promise<{
  modo: string;
  entradasValidas: number;
  insertadas: number;
  omitidas: number;
}>;
