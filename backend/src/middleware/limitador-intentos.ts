/**
 * Limitador de intentos fallidos en memoria (sin dependencias).
 * Tras `max` fallos dentro de `ventanaMs`, la clave queda bloqueada `bloqueoMs`.
 *
 * Límite conocido: el estado vive en el proceso. Con varias instancias del
 * backend cada una cuenta por separado; para despliegue multi-instancia
 * migrar a Redis (REDIS_URL ya está configurable en el proyecto).
 */
interface Registro {
  cuenta: number;
  desde: number;
  bloqueadoHasta: number;
}

export class LimitadorIntentos {
  private readonly registros = new Map<string, Registro>();

  constructor(
    private readonly max: number,
    private readonly ventanaMs: number,
    private readonly bloqueoMs: number,
  ) {
    const limpieza = setInterval(() => this.purgar(), 60_000);
    limpieza.unref(); // no mantiene vivo el proceso (tests, cierre limpio)
  }

  /** Segundos que faltan para poder reintentar; 0 si no está bloqueada. */
  segundosRestantes(clave: string, ahora = Date.now()): number {
    const r = this.registros.get(clave);
    if (!r || r.bloqueadoHasta <= ahora) return 0;
    return Math.ceil((r.bloqueadoHasta - ahora) / 1000);
  }

  registrarFallo(clave: string, ahora = Date.now()): void {
    let r = this.registros.get(clave);
    if (!r || ahora - r.desde > this.ventanaMs) {
      r = { cuenta: 0, desde: ahora, bloqueadoHasta: 0 };
    }
    r.cuenta += 1;
    if (r.cuenta >= this.max) {
      r.bloqueadoHasta = ahora + this.bloqueoMs;
      r.cuenta = 0;
      r.desde = ahora;
    }
    this.registros.set(clave, r);
  }

  reiniciar(clave: string): void {
    this.registros.delete(clave);
  }

  private purgar(ahora = Date.now()): void {
    for (const [clave, r] of this.registros) {
      if (r.bloqueadoHasta <= ahora && ahora - r.desde > this.ventanaMs) {
        this.registros.delete(clave);
      }
    }
  }
}