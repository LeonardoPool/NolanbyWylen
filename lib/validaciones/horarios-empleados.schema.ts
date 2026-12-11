import { z } from "zod";

const HORA_HH_MM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const FECHA_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const horaOpcionalSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => v === null || HORA_HH_MM_REGEX.test(v), {
    message: "Formato de hora inválido (HH:mm).",
  });

const fechaOpcionalSchema = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((v) => (v && v.length > 0 ? v : null))
  .refine((v) => v === null || FECHA_YMD_REGEX.test(v), {
    message: "Formato de fecha inválido (YYYY-MM-DD).",
  });

export const guardarHorarioIndividualSchema = z
  .object({
    id: z.string().uuid().optional().nullable(),
    empleado_id: z.string().uuid({ message: "Empleado inválido." }),
    nombre: z
      .string()
      .trim()
      .min(2, "Ingresa un nombre descriptivo para el horario.")
      .max(120, "Máximo 120 caracteres."),
    hora_entrada: z.string().regex(HORA_HH_MM_REGEX, "Hora de entrada inválida (HH:mm)."),
    hora_salida: z.string().regex(HORA_HH_MM_REGEX, "Hora de salida inválida (HH:mm)."),
    hora_inicio_comida: horaOpcionalSchema,
    hora_regreso_comida: horaOpcionalSchema,
    dias_laborales: z
      .array(z.number().int().min(0).max(6))
      .min(1, "Selecciona al menos un día laboral.")
      .max(7),
    dias_descanso: z.array(z.number().int().min(0).max(6)).max(6),
    dias_segundo_horario: z.array(z.number().int().min(0).max(6)).max(6).default([]),
    hora_entrada_segundo_horario: horaOpcionalSchema,
    hora_salida_segundo_horario: horaOpcionalSchema,
    tolerancia_segundo_horario_minutos: z.number().int().min(0).max(120).optional().nullable(),
    tolerancia_entrada_minutos: z.number().int().min(0).max(120),
    duracion_jornada_minutos: z.number().int().min(60).max(1440),
    minutos_minimos_horas_extra: z.number().int().min(0).max(180),
    fecha_inicio_vigencia: z
      .string()
      .regex(FECHA_YMD_REGEX, "Fecha de inicio de vigencia inválida (YYYY-MM-DD)."),
    fecha_fin_vigencia: fechaOpcionalSchema,
    activo: z.boolean().default(true),
    observaciones: z
      .string()
      .trim()
      .max(500, "Las observaciones no deben exceder 500 caracteres.")
      .optional()
      .nullable()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .superRefine((data, ctx) => {
    if (data.hora_salida <= data.hora_entrada) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hora_salida"],
        message: "La hora de salida debe ser posterior a la hora de entrada.",
      });
    }

    const tieneIniComida = Boolean(data.hora_inicio_comida);
    const tieneFinComida = Boolean(data.hora_regreso_comida);
    if (tieneIniComida !== tieneFinComida) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hora_regreso_comida"],
        message: "Indica tanto el inicio como el regreso de comida, o deja ambos vacíos.",
      });
    } else if (
      data.hora_inicio_comida &&
      data.hora_regreso_comida &&
      data.hora_regreso_comida <= data.hora_inicio_comida
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hora_regreso_comida"],
        message: "El regreso de comida debe ser posterior al inicio de comida.",
      });
    }

    if (data.fecha_fin_vigencia && data.fecha_fin_vigencia < data.fecha_inicio_vigencia) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fecha_fin_vigencia"],
        message: "La fecha fin de vigencia no puede ser anterior a la fecha de inicio.",
      });
    }

    const setLab = new Set(data.dias_laborales);
    const setDesc = new Set(data.dias_descanso);
    const setSeg = new Set(data.dias_segundo_horario);

    for (const d of setDesc) {
      if (setLab.has(d) || setSeg.has(d)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["dias_descanso"],
          message: "Un día no puede ser laboral y descanso simultáneamente.",
        });
        break;
      }
    }

    for (const d of setSeg) {
      if (setLab.has(d)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["dias_segundo_horario"],
          message: "Un día no puede pertenecer al horario principal y al segundo horario a la vez.",
        });
        break;
      }
    }

    if (data.dias_segundo_horario.length > 0) {
      if (!data.hora_entrada_segundo_horario || !data.hora_salida_segundo_horario) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["hora_entrada_segundo_horario"],
          message: "Define entrada y salida para el segundo horario.",
        });
      } else if (data.hora_salida_segundo_horario <= data.hora_entrada_segundo_horario) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["hora_salida_segundo_horario"],
          message: "La salida del segundo horario debe ser posterior a la entrada.",
        });
      }
    }
  });

export type GuardarHorarioIndividualInput = z.infer<typeof guardarHorarioIndividualSchema>;

export const cambiarEstadoHorarioSchema = z.object({
  id: z.string().uuid("Identificador de horario inválido."),
  activo: z.boolean(),
});

export const registrarSalidaManualJornadaSchema = z.object({
  empleadoId: z.string().uuid("Empleado inválido."),
  fecha: z.string().regex(FECHA_YMD_REGEX, "Fecha inválida (YYYY-MM-DD)."),
  motivo: z
    .string()
    .trim()
    .min(5, "El motivo debe contener al menos 5 caracteres.")
    .max(400, "El motivo no debe exceder 400 caracteres.")
    .optional(),
});
