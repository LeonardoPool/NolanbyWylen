import { z } from "zod";

export const ESTADOS_EVENTO_INTERVENCION = [
  "RECIBIDO",
  "ERROR_PROCESAMIENTO",
  "PENDIENTE_REVISION",
  "PENDIENTE_CONFIGURACION",
] as const;

export const ESTADOS_EVENTO_REPROCESABLES = [
  "RECIBIDO",
  "ERROR_PROCESAMIENTO",
  "PENDIENTE_CONFIGURACION",
] as const;

export const ACCIONES_RESOLUCION_EVENTO = [
  "APROBAR_PROYECCION",
  "DESCARTAR_DUPLICADO",
  "RECHAZAR",
] as const;

export const TIPOS_EVENTO_OVERRIDE = [
  "ENTRADA",
  "SALIDA",
  "INICIO_DESCANSO",
  "FIN_DESCANSO",
] as const;

export const MAX_EVENTOS_REPROCESO = 50;
export const DEFAULT_PAGE_SIZE_EVENTOS = 25;
export const MAX_PAGE_SIZE_EVENTOS = 100;

const FECHA_SOLO_DIA_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FECHA_ISO_TZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function parseFechaFiltroValida(valor: string): number | null {
  if (FECHA_SOLO_DIA_REGEX.test(valor)) {
    const ms = Date.parse(`${valor}T00:00:00-06:00`);
    return Number.isNaN(ms) ? null : ms;
  }
  if (FECHA_ISO_TZ_REGEX.test(valor)) {
    const ms = Date.parse(valor);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export function normalizarFechaFiltroInicio(valor: string): string {
  if (FECHA_SOLO_DIA_REGEX.test(valor)) {
    return `${valor}T00:00:00-06:00`;
  }
  return valor;
}

export function normalizarFechaFiltroFin(valor: string): string {
  if (FECHA_SOLO_DIA_REGEX.test(valor)) {
    return `${valor}T23:59:59.999-06:00`;
  }
  return valor;
}

const fechaFiltroSchema = z
  .string()
  .trim()
  .refine((v) => parseFechaFiltroValida(v) !== null, {
    message: "Fecha inválida. Usa formato YYYY-MM-DD o ISO-8601 con zona horaria.",
  });

/**
 * Filtro literal de PIN biométrico: conserva ceros iniciales (`"1"`, `"01"`, `"001"` son distintos).
 * Jamás realiza coerción numérica ni elimina ceros a la izquierda.
 */
const codigoBiometricoFiltroSchema = z
  .string()
  .max(50, "El filtro de PIN biométrico no puede exceder 50 caracteres.")
  .refine((v) => v.length === 0 || !/\s/.test(v), {
    message: "El filtro de PIN biométrico no puede contener espacios en blanco.",
  })
  .optional()
  .nullable()
  .transform((v) => (typeof v === "string" && v.length > 0 ? v : null));

export const consultarEventosBiometricosSchema = z
  .object({
    pagina: z
      .number()
      .int("La página debe ser un número entero.")
      .min(1, "La página debe ser mayor o igual a 1.")
      .default(1),
    tamanoPagina: z
      .number()
      .int("El tamaño de página debe ser un número entero.")
      .min(1, "El tamaño de página debe ser al menos 1.")
      .max(MAX_PAGE_SIZE_EVENTOS, `El tamaño de página no puede exceder ${MAX_PAGE_SIZE_EVENTOS}.`)
      .default(DEFAULT_PAGE_SIZE_EVENTOS),
    estados: z
      .array(z.enum(ESTADOS_EVENTO_INTERVENCION))
      .min(1, "Selecciona al menos un estado de consulta.")
      .optional(),
    dispositivoId: z
      .string()
      .uuid("Identificador de dispositivo inválido.")
      .optional()
      .nullable()
      .transform((v) => v ?? null),
    codigoBiometrico: codigoBiometricoFiltroSchema,
    fechaDesde: fechaFiltroSchema
      .optional()
      .nullable()
      .transform((v) => v ?? null),
    fechaHasta: fechaFiltroSchema
      .optional()
      .nullable()
      .transform((v) => v ?? null),
  })
  .superRefine((data, ctx) => {
    if (data.fechaDesde && data.fechaHasta) {
      const inicioMs = Date.parse(normalizarFechaFiltroInicio(data.fechaDesde));
      const finMs = Date.parse(normalizarFechaFiltroFin(data.fechaHasta));
      if (inicioMs > finMs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["fechaHasta"],
          message: "La fecha final no puede ser anterior a la fecha inicial.",
        });
      }
    }
  });

export const reprocesarEventosBiometricosSchema = z.object({
  eventoIds: z
    .array(z.string().uuid("Uno o más identificadores de evento no son UUID válidos."))
    .min(1, "Debes indicar al menos un evento biométrico para reprocesar.")
    .max(
      MAX_EVENTOS_REPROCESO,
      `Solo se permite reprocesar un máximo de ${MAX_EVENTOS_REPROCESO} eventos por operación.`
    ),
  permitirReprocesoConfig: z.boolean().optional().default(false),
});

export const resolverEventoBiometricoAdminSchema = z
  .object({
    eventoId: z.string().uuid("Identificador de evento biométrico inválido."),
    accion: z.enum(ACCIONES_RESOLUCION_EVENTO, {
      error: "Acción de resolución inválida.",
    }),
    motivo: z
      .string()
      .trim()
      .min(5, "El motivo de resolución debe tener al menos 5 caracteres.")
      .max(500, "El motivo de resolución no puede exceder 500 caracteres."),
    empleadoOverrideId: z
      .string()
      .uuid("Identificador de empleado inválido.")
      .optional()
      .nullable()
      .transform((v) => v ?? null),
    tipoEventoOverride: z
      .enum(TIPOS_EVENTO_OVERRIDE, {
        error: "Tipo de evento override inválido.",
      })
      .optional()
      .nullable()
      .transform((v) => v ?? null),
  })
  .strict();

export type EstadoEventoIntervencion = (typeof ESTADOS_EVENTO_INTERVENCION)[number];
export type AccionResolucionEvento = (typeof ACCIONES_RESOLUCION_EVENTO)[number];
export type TipoEventoOverride = (typeof TIPOS_EVENTO_OVERRIDE)[number];

export type ConsultarEventosBiometricosInput = z.input<
  typeof consultarEventosBiometricosSchema
>;
export type ReprocesarEventosBiometricosInput = z.input<
  typeof reprocesarEventosBiometricosSchema
>;
export type ResolverEventoBiometricoAdminInput = z.input<
  typeof resolverEventoBiometricoAdminSchema
>;
