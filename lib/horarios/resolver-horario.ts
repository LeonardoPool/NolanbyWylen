import type { HorarioLaboralConfig } from "../lft/calculo-horas";

export interface HorarioIndividualEmpleado {
  id: string;
  empleado_id: string;
  nombre: string;
  hora_entrada: string;
  hora_salida: string;
  hora_inicio_comida: string | null;
  hora_regreso_comida: string | null;
  dias_laborales: number[];
  dias_descanso: number[];
  dias_segundo_horario: number[];
  hora_entrada_segundo_horario: string | null;
  hora_salida_segundo_horario: string | null;
  tolerancia_segundo_horario_minutos: number | null;
  tolerancia_entrada_minutos: number;
  duracion_jornada_minutos: number;
  minutos_minimos_horas_extra: number;
  fecha_inicio_vigencia: string; // YYYY-MM-DD
  fecha_fin_vigencia: string | null; // YYYY-MM-DD | null
  activo: boolean;
  observaciones: string | null;
  creado_por_perfil_id: string;
  actualizado_por_perfil_id: string | null;
  created_at: string;
  updated_at: string;
}

export type OrigenHorarioEfectivo = "INDIVIDUAL" | "GENERAL" | "SIN_HORARIO";

export interface HorarioEfectivoResuelto {
  origen: OrigenHorarioEfectivo;
  horarioIndividualId: string | null;
  nombreHorario: string;
  config: HorarioLaboralConfig | null;
  horaInicioComida: string | null;
  horaRegresoComida: string | null;
  duracionJornadaMinutos: number | null;
}

/**
 * Convierte una fila de `public.horarios_empleados` en la estructura `HorarioLaboralConfig`
 * utilizada por el motor LFT, Analytics y Reportes.
 */
export function convertirHorarioIndividualAConfig(
  h: HorarioIndividualEmpleado
): HorarioLaboralConfig {
  const diasSegundo = Array.isArray(h.dias_segundo_horario) ? h.dias_segundo_horario : [];
  const tieneSegundo =
    diasSegundo.length > 0 &&
    Boolean(h.hora_entrada_segundo_horario) &&
    Boolean(h.hora_salida_segundo_horario);

  const diasDescanso = Array.isArray(h.dias_descanso) ? h.dias_descanso : [];
  const diaDescansoPrincipal = diasDescanso.length > 0 ? diasDescanso[0] : 0;

  return {
    semanal: {
      dias: Array.isArray(h.dias_laborales) ? h.dias_laborales : [1, 2, 3, 4, 5],
      horaEntrada: h.hora_entrada,
      horaSalida: h.hora_salida,
      toleranciaEntradaMinutos: h.tolerancia_entrada_minutos,
    },
    finDeSemana: {
      sabadoLaborable: tieneSegundo,
      dias: tieneSegundo ? diasSegundo : [],
      horaEntradaSabado: h.hora_entrada_segundo_horario || h.hora_entrada,
      horaSalidaSabado: h.hora_salida_segundo_horario || h.hora_salida,
      toleranciaSabadoMinutos:
        h.tolerancia_segundo_horario_minutos ?? h.tolerancia_entrada_minutos,
      diaDescansoSemanal: diaDescansoPrincipal,
      diasDescanso,
    },
    horasExtras: {
      minutosMinimosToleranciaSalida: h.minutos_minimos_horas_extra,
    },
  };
}

/**
 * Verifica si una asignación de horario individual está vigente en una fecha calendario YYYY-MM-DD.
 */
export function esHorarioIndividualVigenteEnFecha(
  horario: Pick<
    HorarioIndividualEmpleado,
    "activo" | "fecha_inicio_vigencia" | "fecha_fin_vigencia"
  >,
  fechaYmd: string
): boolean {
  if (!horario.activo) return false;
  if (horario.fecha_inicio_vigencia > fechaYmd) return false;
  if (horario.fecha_fin_vigencia && fechaYmd > horario.fecha_fin_vigencia) return false;
  return true;
}

/**
 * Resolución centralizada del horario efectivo de un empleado en una fecha calendario específica.
 *
 * Orden de prioridad estricto:
 * 1. Horario individual activo y vigente en `fecha` para `empleadoId`.
 * 2. Horario general de la empresa (`horarioGeneral`).
 * 3. Sin horario asignado (`origen: "SIN_HORARIO"`, `config: null`) para evitar cálculos erróneos.
 *
 * Al evaluarse por fecha calendario, un cambio futuro de horario nunca altera jornadas históricas.
 */
export function resolverHorarioEfectivoEmpleado(params: {
  empleadoId: string;
  fecha: string; // YYYY-MM-DD
  horariosIndividuales: HorarioIndividualEmpleado[];
  horarioGeneral: HorarioLaboralConfig | null;
}): HorarioEfectivoResuelto {
  const { empleadoId, fecha, horariosIndividuales, horarioGeneral } = params;

  // 1. Buscar horario individual vigente en la fecha indicada (si hubiera más de uno, prioriza el de inicio más reciente)
  const candidatos = horariosIndividuales
    .filter(
      (h) =>
        h.empleado_id === empleadoId && esHorarioIndividualVigenteEnFecha(h, fecha)
    )
    .sort((a, b) => b.fecha_inicio_vigencia.localeCompare(a.fecha_inicio_vigencia));

  if (candidatos.length > 0) {
    const seleccionado = candidatos[0];
    return {
      origen: "INDIVIDUAL",
      horarioIndividualId: seleccionado.id,
      nombreHorario: seleccionado.nombre || "Horario individual",
      config: convertirHorarioIndividualAConfig(seleccionado),
      horaInicioComida: seleccionado.hora_inicio_comida,
      horaRegresoComida: seleccionado.hora_regreso_comida,
      duracionJornadaMinutos: seleccionado.duracion_jornada_minutos,
    };
  }

  // 2. Respaldo: horario general de la empresa
  if (horarioGeneral) {
    return {
      origen: "GENERAL",
      horarioIndividualId: null,
      nombreHorario: "Horario general",
      config: horarioGeneral,
      horaInicioComida: null,
      horaRegresoComida: null,
      duracionJornadaMinutos: null,
    };
  }

  // 3. Sin horario configurado
  return {
    origen: "SIN_HORARIO",
    horarioIndividualId: null,
    nombreHorario: "Sin horario asignado",
    config: null,
    horaInicioComida: null,
    horaRegresoComida: null,
    duracionJornadaMinutos: null,
  };
}

/**
 * Construye un índice en memoria por `empleado_id` para evitar filtrados O(N*M) en reportes y periodos largos.
 */
export function indexarHorariosPorEmpleado(
  horarios: HorarioIndividualEmpleado[]
): Map<string, HorarioIndividualEmpleado[]> {
  const mapa = new Map<string, HorarioIndividualEmpleado[]>();
  for (const h of horarios) {
    const arr = mapa.get(h.empleado_id);
    if (arr) {
      arr.push(h);
    } else {
      mapa.set(h.empleado_id, [h]);
    }
  }
  return mapa;
}
