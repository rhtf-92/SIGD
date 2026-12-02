export function mensajeErrorCasilla(error: unknown, alternativo: string): string {
  return error instanceof Error && error.message ? error.message : alternativo;
}
