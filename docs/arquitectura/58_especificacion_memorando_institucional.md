# Especificación Técnica: Memorando Institucional (Fase 5A)

**PROYECTO:** Sistema Integral de Gestión Documentaria (SIGD) — IESTP «Suiza»  
**ESTADO:** Propuesta técnica pendiente de aprobación formal institucional  
**BASE NORMATIVA DE REFERENCIA (2026):** D.S. N.º 011-2026-PCM  
**RAMA:** `B_GERIC`

---

## 1. Referencia Oficial y Denominación del Año 2026

Conforme al Decreto Supremo N.º 011-2026-PCM, la denominación oficial del año fiscal 2026 en la República del Perú es:

> **«Año de la Esperanza y el Fortalecimiento de la Democracia»**

*Regla estricta:* Queda prohibido el uso de lemas de años anteriores (como la denominación del Bicentenario). Toda plantilla documental generada para el ejercicio fiscal 2026 debe consignar invariablemente esta leyenda oficial centrada e inmediatamente posterior al membrete institucional.

---

## 2. Membrete e Identidad Institucional Oficial

El membrete formal utiliza los datos canónicos del instituto sin inventar cargos, domicilios ni sellos:

- **Institución:** Instituto de Educación Superior Tecnológico Público "Suiza" (IESTP "Suiza").
- **Dependencia Sectorial:** Dirección Regional de Educación de Ucayali (DRE Ucayali) / Ministerio de Educación (MINEDU).
- **Domicilio Oficial:** Av. Túpac Amaru s/n, Km. 4.200, Pucallpa, Provincia de Coronel Portillo, Departamento de Ucayali.
- **Escudo Institucional:** Archivo oficial en formato PNG incrustado proporcionalmente en caja de $42 \times 42\text{ pt}$ en el margen superior izquierdo.
- **Tipografía y Maquetación:** Hoja A4 exacta ($210 \times 297\text{ mm}$), márgenes uniformes de $25\text{ mm}$ en los cuatro costados, fuentes normalizadas Helvetica/Helvetica-Bold, interlineado $1.35$ a $1.45$, partición silábica métrica por glifo para cadenas largas (hashes, URLs, CUTs) y control tipográfico de líneas viudas y huérfanas provisto por `DocuCore` (`a4Generator.service.ts` e `institucionalPdf.helper.ts`).

---

## 3. Anatomía y Estructura del Memorando (Caso Piloto: SDA → CI)

### 3.1 Estructura Visual Formal

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [ESCUDO PNG]   INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO "SUIZA"   │
│                 SUBDIRECCIÓN ACADÉMICA · DIRECCIÓN REGIONAL DE UCAYALI       │
│                     Av. Túpac Amaru s/n, Pucallpa – Ucayali                  │
├──────────────────────────────────────────────────────────────────────────────┤
│           "Año de la Esperanza y el Fortalecimiento de la Democracia"         │
├──────────────────────────────────────────────────────────────────────────────┤
│                     MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA                │
├──────────────────────────────────────────────────────────────────────────────┤
│ A          : JEFE(A) DEL CENTRO DE IDIOMAS                                   │
│ DE         : SUBDIRECTOR(A) ACADÉMICO(A)                                     │
│ ASUNTO     : Remisión de expediente para evaluación técnica de suficiencia   │
│              en idioma inglés (Procedimiento TUPA p1-fila-06)                │
│ REFERENCIA : Expediente EXP-2026-000149 (CUT: 2026-000149)                   │
│ FECHA      : Pucallpa, 20 de noviembre de 2026                               │
├──────────────────────────────────────────────────────────────────────────────┤
│ Por medio del presente me dirijo a usted a fin de remitir los actuados co-   │
│ rrespondientes al expediente de la referencia, presentado por el administra- │
│ do solicitando la expedición de Certificado de Suficiencia de Idioma Inglés. │
│                                                                              │
│ Habiéndose verificado la calificación preliminar y la cancelación del aran-  │
│ cel en Tesorería, se remite a su despacho para la evaluación técnica respec- │
│ tiva y emisión del dictamen correspondiente con arreglo a sus facultades.    │
│                                                                              │
│ Atentamente,                                                                 │
├──────────────────────────────────────────────────────────────────────────────┤
│                   ────────────────────────────────────────                   │
│                        SUBDIRECCIÓN ACADÉMICA                                │
│                   IESTP "SUIZA" - PUCALLPA, UCAYALI                          │
├──────────────────────────────────────────────────────────────────────────────┤
│ ┌──────────┐  DOCUMENTO FIRMADO DIGITALMENTE                                 │
│ │ [QR CVD] │  CVD: CVD-2026-A1B2C3D4E5F67890                                 │
│ └──────────┘  Validez legal: https://sigd.iestpsuiza.edu.pe/validador-cvd    │
│ ──────────────────────────────────────────────────────────────────────────── │
│ SIGD · Memorando N.º 000001-2026-IESTP-SUIZA/SDA               Página 1 de 1 │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Ciclo de Vida del Documento y Reglas de Transición

El documento interno sigue una máquina de estados estricta y trazable:

$$\text{BORRADOR} \longrightarrow \text{PENDIENTE\_FIRMA} \longrightarrow \text{FIRMADO} \longrightarrow \text{EMITIDO}$$
$$\text{Cualquiera excepto BORRADOR} \longrightarrow \text{ANULADO}$$

### 4.1 Definición de Estados

| Estado | Correlativo Oficial | Archivo Almacenado | Modificación Permitida | Descripción Operativa |
| :--- | :---: | :---: | :---: | :--- |
| **`BORRADOR`** | **NO** (`NULL`) | Opcional (preliminar) | Sí | El documento se encuentra en elaboración o revisión. No consume número de la serie anual para no generar huecos si se descarta. |
| **`PENDIENTE_FIRMA`** | **SÍ** (Definitivo) | Sí (con CVD y QR) | No (Contenido sellado) | Correlativo asignado atómicamente. Documento listo para suscripción digital PAdES con DNIe. |
| **`FIRMADO`** | **SÍ** (Definitivo) | Sí (PAdES firmado) | No | Firma digital estampada criptográficamente con certificado digital válido. |
| **`EMITIDO`** | **SÍ** (Definitivo) | Sí (Definitivo) | No | Documento puesto a disposición formal del área destinataria y notificado. |
| **`ANULADO`** | **SÍ** (Conservado) | Sí (Inmutable) | No | Documento dejado sin efecto administrativo. Conserva de por vida su número oficial, motivo, autor y fecha de anulación. El número **jamás** se reutiliza. |

---

## 5. Arquitectura de Numeración Concurrente e Idempotencia

### 5.1 Desacoplamiento de Siglas y Códigos de Organigrama
- La tabla `sigd_doc.sigla_documental_area` almacena las siglas documentales oficiales (`SDA`, `CI`, `DIR`, `SEC-ACAD`, etc.) independientemente de la clave jerárquica de `sigd_org.area`.
- Se incorpora la bandera `aprobado_oficial` (por defecto `false` para propuestas técnicas).

### 5.2 Reserva Atómica del Correlativo
1. La función `sigd_doc.fn_asignar_siguiente_correlativo_documental(tipo, anio, area)` opera en modo `SECURITY DEFINER`.
2. **Configuración segura de `search_path` (conforme a documentación oficial PostgreSQL):** Se fija `SET search_path = pg_catalog, sigd_doc, pg_temp;`. Los esquemas confiables (`pg_catalog`, `sigd_doc`) van al frente para garantizar la resolución inmutable de funciones, operadores y tablas, y `pg_temp` se lista explícitamente al final para evitar que PostgreSQL lo sitúe implícitamente al inicio.
3. Ejecuta un `INSERT ... ON CONFLICT DO NOTHING` sobre `sigd_doc.secuencia_documental_unidad`.
4. Ejecuta un `UPDATE ... RETURNING ultimo_correlativo` adquiriendo un **bloqueo pesimista de fila (Row Lock)** exclusivo en PostgreSQL.
5. El bloqueo se libera inmediatamente con el `COMMIT` de la reserva (duración inferior a $2\text{ ms}$).
6. **Regla de rendimiento:** Queda terminantemente prohibido mantener abierta la transacción de base de datos mientras se generan PDFs pesados, se suben archivos a MinIO/S3 o se espera el PIN del DNIe del usuario.

### 5.3 Idempotencia
- La columna `clave_idempotencia VARCHAR(100)` con índice único condicional previene que reintentos de red, desconexiones o doble clic emitan documentos duplicados.

---

## 6. Flujo de Firma Digital, CVD y PDF

Para garantizar que la firma digital PAdES-BES no sea invalidada, se aplica la siguiente secuencia estricta:

```
[1. Borrador Aprobado]
          │
          ▼
[2. Reserva Atómica de Correlativo] ─── Asigna número oficial permanente
          │
          ▼
[3. Renderizado PDF A4] ────────────── Con número oficial y denominación 2026
          │
          ▼
[4. Estampa CVD + QR] ──────────────── cvdStamp.service.ts incorpora CVD y QR
          │
          ▼
[5. Firma Digital DNIe] ────────────── dnieFirma.service.ts ejecuta PAdES-BES
          │                            (¡Cero modificaciones al PDF posterior a la firma!)
          ▼
[6. Almacenamiento en MinIO] ───────── Upload seguro a bucket sigd-expedientes
          │
          ▼
[7. Registro WORM y Auditoría] ─────── Actualiza hash SHA-256 firmado y bitácora
```

*Aclaración de validez legal:* El código QR y el Código de Verificación Digital (CVD) constituyen un mecanismo de cotejo e integridad en línea (D.S. 070-2013-PCM); **no sustituyen ni equivalen a una firma digital criptográfica**, la cual reside en los metadatos de firma PAdES del archivo PDF conforme a la Ley N.º 27269.

---

## 7. Integración con RutaDoc: Actuación vs. Derivación

### 7.1 Caso A: Actuación Documental Interna (Sin Traslado de Custodia)
- Se utiliza cuando la Subdirección Académica emite un memorando de registro, coordinación o requerimiento sin ceder la responsabilidad del expediente.
- El expediente permanece en la bandeja de `SDA` en estado `EN_REVISION`.
- Se registra la actuación foliada en `sigd_tra.expediente_documento_folio` y un evento en `sigd_audit.bitacora_auditoria`.
- **Cero alteración de la FSM de RutaDoc.** No se insertan movimientos de custodia ficticios.

### 7.2 Caso B: Derivación Sustentada con Memorando
- Se utiliza cuando la Subdirección Académica remite físicamente el expediente al Centro de Idiomas (`CI`) para su evaluación técnica.
- Se invoca la transición existente `DERIVACION` hacia el área `CI`.
- El memorando oficial se consigna en el payload de derivación (`documento_relacionado = 'MEMORANDO N.º 000001-2026-IESTP-SUIZA/SDA'`).
- El evento WORM se persiste en `sigd_rut.movimiento_tramite_2026` asociando el documento como sustento de la remisión.

---

## 8. Autorización Institucional: Guardias del Servicio Backend

> [!IMPORTANT]
> **La función SQL no sustituye la autorización del backend.**  
> La función `fn_asignar_siguiente_correlativo_documental` opera exclusivamente como mecanismo de atomicidad de secuencias numéricas. La lógica de negocio, control de acceso y validación institucional residen indispensablemente en la capa de servicios de backend.

El futuro servicio de emisión de documentos internos (`DocuCore`) deberá comprobar de forma obligatoria e inexcusable las siguientes 6 guardias antes de solicitar cualquier correlativo o emitir un documento:

1. **Identidad Institucional del Emisor:**  
   Validar que el usuario que solicita la emisión cuente con sesión JWT válida, cuenta activa y vínculo laboral vigente en `sigd_auth.cuenta_usuario` y `OrganiCore`.
2. **Área Correspondiente:**  
   Verificar que el usuario esté formalmente adscrito al área emisora (`area_emisora_id`) a través de sus asignaciones de organigrama vigentes.
3. **Habilitación para Emitir Memorandos:**  
   Comprobar que el rol o perfil institucional del usuario otorgue facultades de redacción y emisión de documentos de tipo `MEM` (evitando que roles no autorizados o externos emitan documentos internos).
4. **Competencia del Funcionario Firmante:**  
   Comprobar la titularidad, encargatura o delegación formal del funcionario firmante para suscribir actos oficiales a nombre de la unidad orgánica.
5. **Sigla Documental Aprobada:**  
   Comprobar que en `sigd_doc.sigla_documental_area`, la sigla emisora tenga estrictamente `aprobado_oficial = true`.  
   *Regla prohibitiva:* **Queda terminantemente prohibido emitir documentos oficiales utilizando siglas pendientes de aprobación (`aprobado_oficial = false`).** Toda propuesta técnica de sigla (como las siglas piloto actuales `SDA`, `CI`, `DIR`) debe ser ratificada formalmente por acto resolutivo institucional antes de permitir la emisión formal de documentos numerados.
6. **Estado y Existencia del Expediente Relacionado:**  
   Si el documento se vincula a un trámite (`expediente_id IS NOT NULL`), verificar que el expediente exista en `sigd_tra.expediente`, no se encuentre anulado o concluido, y que el área emisora tenga competencia o custodia sobre el mismo en la FSM de RutaDoc.

