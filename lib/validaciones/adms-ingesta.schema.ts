import { z } from "zod";
import type { Json } from "@/types/database.types";

/**
 * Tamaño máximo permitido para el cuerpo HTTP de /api/checador/adms/ingesta (64 KiB).
 */
export const ADMS_MAX_PAYLOAD_BYTES = 65_536;

/**
 * Ventana máxima permitida de desfase para X-Request-Timestamp (segundos).
 */
export const ADMS_MAX_TIMESTAMP_DRIFT_SECONDS = 300;

/**
 * Valores exactos permitidos por chk_ebc_estado_interpretado en public.eventos_biometricos_crudos.
 */
export const ESTADOS_INTERPRETADOS_T1 = [
  "ENTRADA",
  "SALIDA",
  "INICIO_DESCANSO",
  "FIN_DESCANSO",
  "ESTADO_DESCONOCIDO",
  "ERROR_PARSEO",
] as const;

export type EstadoInterpretadoT1 = (typeof ESTADOS_INTERPRETADOS_T1)[number];

const ISO_DATETIME_CON_OFFSET_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|([+-])(\d{2}):(\d{2}))$/;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;
const PG_INT32_MAX = 2_147_483_647;

function esFechaIsoConOffsetValida(valor: string): boolean {
  const match = ISO_DATETIME_CON_OFFSET_REGEX.exec(valor);
  if (!match) {
    return false;
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }

  if (match[7] !== "Z") {
    const offsetHour = Number.parseInt(match[9], 10);
    const offsetMinute = Number.parseInt(match[10], 10);
    if (offsetHour > 23 || offsetMinute > 59) {
      return false;
    }
  }

  const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute ||
    d.getUTCSeconds() !== second
  ) {
    return false;
  }

  return !Number.isNaN(Date.parse(valor));
}

const isoDatetimeConOffsetSchema = z
  .string()
  .refine(esFechaIsoConOffsetValida, {
    message: "Debe ser una fecha/hora ISO-8601 válida con zona horaria explícita",
  });

const jsonValueSchema: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().refine(Number.isFinite, { message: "Número JSON no finito" }),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ])
);

/**
 * Esquema estricto para los 15 parámetros exactos de public.ingestar_evento_biometrico_crudo.
 * Conserva p_codigo_biometrico_recibido de forma literal (sin normalizar '001' vs '1').
 */
export const admsIngestaPayloadSchema = z
  .object({
    p_origen_event_uuid: z.string().uuid(),
    p_numero_serie: z
      .string()
      .min(1)
      .max(100)
      .refine((v) => v.trim().length > 0, {
        message: "p_numero_serie no puede estar vacío",
      })
      .refine((v) => v.trim().toUpperCase() !== "UNKNOWN", {
        message: "p_numero_serie no puede ser UNKNOWN",
      }),
    // Preservado literalmente: jamás normalizar '001' <-> '1' ni convertir a entero.
    p_codigo_biometrico_recibido: z.string().max(50).nullable(),
    p_codigo_estado_original: z.string().max(20).nullable(),
    p_estado_interpretado: z.enum(ESTADOS_INTERPRETADOS_T1),
    p_fecha_hora_dispositivo: z.string().max(30).nullable(),
    p_fecha_hora_utc: isoDatetimeConOffsetSchema.nullable(),
    p_zona_horaria_referencia: z
      .string()
      .min(1)
      .max(64)
      .refine((v) => v.trim().length > 0, {
        message: "p_zona_horaria_referencia no puede estar vacía",
      }),
    p_recibido_en_receptor_utc: isoDatetimeConOffsetSchema,
    p_clave_marcaje: z.string().max(200).nullable(),
    p_linea_original: z.string().min(1).max(4096),
    p_payload_original: z.record(z.string(), jsonValueSchema),
    p_origen_mensaje_id: z
      .number()
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER)
      .nullable()
      .optional(),
    p_origen_numero_linea: z
      .number()
      .int()
      .positive()
      .max(PG_INT32_MAX)
      .nullable()
      .optional(),
    p_origen_mensaje_sha256: z
      .string()
      .regex(SHA256_HEX_REGEX, {
        message: "p_origen_mensaje_sha256 debe ser un hash SHA-256 hexadecimal de 64 caracteres",
      })
      .nullable()
      .optional(),
  })
  .strict();

export type AdmsIngestaPayload = z.infer<typeof admsIngestaPayloadSchema>;

/**
 * Validación de los encabezados requeridos para /api/checador/adms/ingesta.
 */
export const admsIngestaHeadersSchema = z.object({
  deviceSn: z
    .string()
    .min(1)
    .max(100)
    .refine((v) => v.trim().length > 0 && v.trim().toUpperCase() !== "UNKNOWN"),
  bearerToken: z
    .string()
    .min(32)
    .max(256)
    .refine((v) => !/\s/.test(v)),
  requestTimestampSec: z.number().int().positive(),
  idempotencyKey: z.string().uuid(),
});

export type AdmsIngestaHeaders = z.infer<typeof admsIngestaHeadersSchema>;

