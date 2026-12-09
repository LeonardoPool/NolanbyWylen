import { z } from "zod";

const PREFIJO_SINTETICO_REGEX = /^(EMP_|FACE_)/i;
const SOLO_DIGITOS_REGEX = /^\d+$/;

/**
 * Validación estricta de PIN biométrico físico literal.
 * - Siempre se conserva como cadena de texto (`string`), jamás se convierte a número.
 * - `"001"`, `"01"` y `"1"` son valores distintos y se preservan exactamente.
 * - Rechaza vacíos, espacios en blanco y prefijos sintéticos heredados (`EMP_`, `FACE_`).
 */
export const codigoBiometricoLiteralSchema = z
  .string()
  .min(1, "El PIN biométrico es obligatorio.")
  .max(50, "El PIN biométrico no puede exceder 50 caracteres.")
  .refine((val) => val === val.trim(), {
    message: "El PIN biométrico no debe tener espacios al inicio ni al final.",
  })
  .refine((val) => !/\s/.test(val), {
    message: "El PIN biométrico no puede contener espacios en blanco.",
  })
  .refine((val) => !PREFIJO_SINTETICO_REGEX.test(val), {
    message:
      "Los prefijos sintéticos EMP_ y FACE_ no están permitidos como PIN físico de dispositivo.",
  });

const observacionesOpcionalesSchema = z
  .string()
  .trim()
  .max(500, "Las observaciones no pueden exceder 500 caracteres.")
  .optional()
  .nullable()
  .transform((val) => (val && val.length > 0 ? val : null));

const motivoBajaSchema = z
  .string()
  .trim()
  .min(5, "El motivo de baja debe tener al menos 5 caracteres.")
  .max(500, "El motivo de baja no puede exceder 500 caracteres.");

const confirmacionFisicaSchema = z.literal(true, {
  error: "Debes confirmar que verificaste físicamente el PIN en el dispositivo.",
});

export const crearVinculacionBiometricaSchema = z.object({
  empleadoId: z.string().uuid("Selecciona un empleado válido."),
  dispositivoId: z.string().uuid("Selecciona un dispositivo válido."),
  codigoBiometrico: codigoBiometricoLiteralSchema,
  confirmacionFisica: confirmacionFisicaSchema,
  observaciones: observacionesOpcionalesSchema,
});

export const desactivarVinculacionBiometricaSchema = z.object({
  vinculacionId: z.string().uuid("Identificador de vinculación inválido."),
  motivoBaja: motivoBajaSchema,
});

export const reemplazarVinculacionBiometricaSchema = z.object({
  vinculacionId: z.string().uuid("Identificador de vinculación inválido."),
  motivoBaja: motivoBajaSchema,
  nuevoCodigoBiometrico: codigoBiometricoLiteralSchema,
  nuevoEmpleadoId: z.string().uuid("Empleado sustituto inválido.").optional().nullable(),
  nuevoDispositivoId: z.string().uuid("Dispositivo sustituto inválido.").optional().nullable(),
  confirmacionFisica: confirmacionFisicaSchema,
  observaciones: observacionesOpcionalesSchema,
});

export type CrearVinculacionBiometricaInput = z.input<
  typeof crearVinculacionBiometricaSchema
>;
export type DesactivarVinculacionBiometricaInput = z.input<
  typeof desactivarVinculacionBiometricaSchema
>;
export type ReemplazarVinculacionBiometricaInput = z.input<
  typeof reemplazarVinculacionBiometricaSchema
>;

/**
 * Detecta advertencias visuales no bloqueantes cuando en el mismo dispositivo ya existe
 * otro PIN activo que difiere únicamente en ceros iniciales respecto al PIN capturado
 * (por ejemplo, "001" vs "1"). Nunca los equipara ni bloquea su distinción literal.
 */
export function detectarSimilaresConCerosIniciales(
  pinCandidato: string,
  codigosActivosEnDispositivo: readonly string[]
): string[] {
  if (!SOLO_DIGITOS_REGEX.test(pinCandidato)) {
    return [];
  }

  const claveNumericaCandidato = pinCandidato.replace(/^0+/, "") || "0";

  return codigosActivosEnDispositivo.filter((existente) => {
    if (existente === pinCandidato) {
      return false;
    }
    if (!SOLO_DIGITOS_REGEX.test(existente)) {
      return false;
    }
    const claveNumericaExistente = existente.replace(/^0+/, "") || "0";
    return claveNumericaExistente === claveNumericaCandidato;
  });
}

