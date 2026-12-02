import { z } from "zod";

/**
 * OrganiCore - Administración de usuarios institucionales
 * Alineado al esquema real PostgreSQL 18 (sigd_auth + sigd_org).
 */

export const estadoUsuarioSchema = z.preprocess(
  (val) => (typeof val === "string" ? val.trim().toUpperCase() : val),
  z.enum(["ACTIVO", "INACTIVO", "BLOQUEADO"]),
);

export const correoInstitucionalSchema = z
  .string()
  .trim()
  .email("El correo electrónico no tiene un formato válido");

/**
 * GET /api/v1/admin/usuarios
 */
export const listarUsuariosQuerySchema = z.object({
  busqueda: z
    .string()
    .trim()
    .max(150, "La búsqueda no puede superar los 150 caracteres")
    .optional(),

  areaId: z.string().uuid("El ID del área no es válido").optional(),
  area: z.string().trim().max(150).optional(),

  sedeId: z.string().trim().max(100).optional(),
  sede: z.string().trim().max(150).optional(),

  rolId: z.string().uuid("El ID del rol no es válido").optional(),
  rol: z.string().trim().max(100).optional(),

  estado: estadoUsuarioSchema.optional(),

  pagina: z.coerce
    .number()
    .int()
    .positive("La página debe ser mayor que cero")
    .default(1),

  limite: z.coerce
    .number()
    .int()
    .min(1, "El límite mínimo es 1")
    .max(100, "El límite máximo es 100")
    .default(20),
});

/**
 * POST /api/v1/admin/usuarios
 */
export const crearUsuarioAdminSchema = z.object({
  tipoDocumentoId: z.coerce
    .number()
    .int()
    .positive("El tipo de documento es obligatorio")
    .default(1),

  numeroDocumento: z
    .string()
    .trim()
    .min(8, "El documento debe tener al menos 8 caracteres")
    .max(20, "El documento no puede superar los 20 caracteres"),

  nombres: z
    .string()
    .trim()
    .min(2, "Los nombres son obligatorios")
    .max(120, "Los nombres no pueden superar los 120 caracteres"),

  apellidoPaterno: z
    .string()
    .trim()
    .min(2, "El apellido paterno es obligatorio")
    .max(120, "El apellido paterno no puede superar los 120 caracteres")
    .optional(),

  apellidoMaterno: z
    .string()
    .trim()
    .max(120, "El apellido materno no puede superar los 120 caracteres")
    .optional()
    .nullable(),

  apellidos: z.string().trim().max(240).optional(),

  telefono: z
    .string()
    .trim()
    .max(20, "El teléfono no puede superar los 20 caracteres")
    .optional()
    .nullable(),

  correo: correoInstitucionalSchema,

  username: z
    .string()
    .trim()
    .min(3, "El usuario debe tener al menos 3 caracteres")
    .max(50, "El usuario no puede superar los 50 caracteres")
    .regex(
      /^[a-zA-Z0-9._-]+$/,
      "El usuario solo puede contener letras, números, punto, guion y guion bajo",
    )
    .optional(),

  usuario: z
    .string()
    .trim()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),

  passwordInicial: z
    .string()
    .min(8, "La contraseña inicial debe tener al menos 8 caracteres")
    .max(128, "La contraseña no puede superar los 128 caracteres")
    .optional(),

  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(128, "La contraseña no puede superar los 128 caracteres")
    .optional(),

  areaId: z.string().uuid("El ID del área no es válido").optional().nullable(),
  cargoId: z.string().uuid("El ID del cargo no es válido").optional().nullable(),
  puestoLaboralId: z.string().uuid().optional().nullable(),

  area: z.string().trim().max(150).optional().nullable(),
  cargo: z.string().trim().max(150).optional().nullable(),

  rolId: z.string().uuid("El ID del rol no es válido").optional(),
  rol: z.string().trim().max(100).optional(),
});

/**
 * PUT /api/v1/admin/usuarios/:id
 */
const actualizarUsuarioAdminBaseSchema = z.object({
  nombres: z.string().trim().min(2).max(120).optional(),
  apellidoPaterno: z.string().trim().min(2).max(120).optional(),
  apellidoMaterno: z.string().trim().max(120).optional().nullable(),
  apellidos: z.string().trim().max(240).optional(),
  telefono: z.string().trim().max(20).optional().nullable(),
  correo: correoInstitucionalSchema.optional(),
  areaId: z.string().uuid("El ID del área no es válido").optional().nullable(),
  cargoId: z.string().uuid("El ID del cargo no es válido").optional().nullable(),
  puestoLaboralId: z.string().uuid().optional().nullable(),
  area: z.string().trim().max(150).optional().nullable(),
  sede: z.string().trim().max(150).optional().nullable(),
  cargo: z.string().trim().max(150).optional().nullable(),
  rolId: z.string().uuid("El ID del rol no es válido").optional(),
  rol: z.string().trim().max(100).optional(),
  estado: estadoUsuarioSchema.optional(),
  activo: z.boolean().optional(),
  password: z.string().min(8).max(128).optional(),
});

export const actualizarUsuarioAdminSchema =
  actualizarUsuarioAdminBaseSchema.refine(
    (datos: z.infer<typeof actualizarUsuarioAdminBaseSchema>) =>
      Object.keys(datos).length > 0,
    {
      message: "Debe enviar al menos un campo para actualizar",
    },
  );

/**
 * Parámetro :id del usuario (UUID en sigd_auth.cuenta_usuario.id_usuario).
 */
export const usuarioIdParamSchema = z.object({
  id: z.string().uuid("El ID del usuario debe ser un UUID válido"),
});

export type EstadoUsuario = z.infer<typeof estadoUsuarioSchema>;
export type ListarUsuariosQuery = z.infer<typeof listarUsuariosQuerySchema>;
export type CrearUsuarioAdminDTO = z.infer<typeof crearUsuarioAdminSchema>;
export type ActualizarUsuarioAdminDTO = z.infer<typeof actualizarUsuarioAdminSchema>;
export type UsuarioIdParam = z.infer<typeof usuarioIdParamSchema>;
