/**
 * Motor de Cálculo Laboral conforme a la Ley Federal del Trabajo (LFT) de México
 * Cumplimiento del Art. 132 fr. XXXIV, Arts. 60, 61, 66, 67 y 68.
 */

import {
  obtenerFechaHoyMerida,
  obtenerMinutosDelDiaMerida,
} from "../utils/fechas-laborales";

export interface EventoAsistenciaSimple {
  tipoEvento: "ENTRADA" | "INICIO_DESCANSO" | "FIN_DESCANSO" | "SALIDA";
  fechaHora: string; // ISO string
  metodoRegistro: string;
  fotoUrl?: string | null;
  motivoAjuste?: string | null;
  origenMarcaje?: string | null;
  validacionIdentidad?: string | null;
  modeloDispositivo?: string | null;
  numeroSerieDispositivo?: string | null;
  similitudFacial?: number | null;
  pruebaDeVida?: boolean | null;
}

export interface JornadaDiariaCalculada {
  fecha: string; // YYYY-MM-DD
  entrada: EventoAsistenciaSimple | null;
  inicioDescanso: EventoAsistenciaSimple | null;
  finDescanso: EventoAsistenciaSimple | null;
  salida: EventoAsistenciaSimple | null;
  minutosTrabajadosEfectivos: number;
  horasEfectivas?: number; // Horas efectivas totales trabajadas (Bruto - Descanso)
  minutosDescanso: number;
  horasOrdinarias: number;
  horasExtra?: number; // Horas extras totales realizadas posterior al horario laboral
  horasExtraDobles: number;
  horasExtraTriples: number;
  esRetardo: boolean;
  minutosRetardo: number;
  estadoJornada: "COMPLETA" | "EN_CURSO" | "INCOMPLETA" | "SIN_REGISTROS";
  sinHorarioAsignado?: boolean;
  origenHorario?: "INDIVIDUAL" | "GENERAL" | "SIN_HORARIO";
  nombreHorario?: string;
}

export interface ResumenSemanalLFT {
  horasEfectivasTotales?: number;
  horasOrdinariasTotales: number;
  horasExtraTotales?: number; // Total horas extras realizadas
  horasExtraDoblesTotales: number;
  horasExtraTriplesTotales: number;
  totalRetardos: number;
  diasLaborados: number;
  // Campos en minutos enteros para precisión matemática sin pérdida por redondeo previo
  minutosEfectivosTotales?: number;
  minutosOrdinariosTotales?: number;
  minutosExtraTotales?: number;
  minutosRetardoTotales?: number;
  totalIncompletas?: number;
  totalInasistencias?: number;
  empleadosConRetardo?: number;
}

export interface HorarioLaboralConfig {
  semanal: {
    dias: number[]; // Ej. [1, 2, 3, 4, 5] (0=Domingo, 1=Lunes .. 6=Sábado)
    horaEntrada: string; // e.g. "08:00"
    horaSalida: string; // e.g. "18:00"
    toleranciaEntradaMinutos: number; // e.g. 15
  };
  finDeSemana: {
    sabadoLaborable: boolean; // true si el bloque secundario/fin de semana está activo
    dias?: number[]; // Días asignados al horario secundario/fin de semana (ej. [6])
    horaEntradaSabado: string; // e.g. "09:00"
    horaSalidaSabado: string; // e.g. "14:00"
    toleranciaSabadoMinutos: number; // e.g. 15
    diaDescansoSemanal: number; // Día principal de descanso LFT (ej. 0 = Domingo)
    diasDescanso?: number[]; // Todos los días de descanso seleccionados (ej. [0] o [6, 0])
  };
  horasExtras: {
    minutosMinimosToleranciaSalida: number; // 15 minutos de umbral para activar horas extras
  };
}

export const HORARIO_LABORAL_DEFAULT: HorarioLaboralConfig = {
  semanal: {
    dias: [1, 2, 3, 4, 5], // Lunes a Viernes
    horaEntrada: "08:00",
    horaSalida: "18:00",
    toleranciaEntradaMinutos: 15,
  },
  finDeSemana: {
    sabadoLaborable: true,
    dias: [6], // Sábado
    horaEntradaSabado: "09:00",
    horaSalidaSabado: "14:00",
    toleranciaSabadoMinutos: 15,
    diaDescansoSemanal: 0, // Domingo
    diasDescanso: [0],
  },
  horasExtras: {
    minutosMinimosToleranciaSalida: 15,
  },
};

export function convertirHoraAMinutos(horaStr: string): number {
  if (!horaStr || !horaStr.includes(":")) return 9 * 60;
  const [h, m] = horaStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Obtiene los días asignados al segundo horario (fin de semana / turno reducido).
 */
export function obtenerDiasSegundoHorario(config: HorarioLaboralConfig): number[] {
  if (!config.finDeSemana.sabadoLaborable) return [];
  if (Array.isArray(config.finDeSemana.dias)) {
    return config.finDeSemana.dias;
  }
  return [6]; // Por compatibilidad con configuraciones previas, Sábado (6)
}

/**
 * Obtiene todos los días de la semana (0..6) que fungen como descanso / inhábiles.
 */
export function obtenerDiasDescanso(config: HorarioLaboralConfig): number[] {
  const diasSemanal = Array.isArray(config.semanal.dias) ? config.semanal.dias : [1, 2, 3, 4, 5];
  const diasEspecial = obtenerDiasSegundoHorario(config);
  const activos = new Set([...diasSemanal, ...diasEspecial]);
  const descansos: number[] = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    if (!activos.has(d)) descansos.push(d);
  }
  return descansos;
}

/**
 * Evalúa de forma inteligente qué régimen horario aplica para un día de la semana (0=Domingo .. 6=Sábado).
 */
export function evaluarConfiguracionPorDiaSemana(
  diaSemana: number,
  config: HorarioLaboralConfig = HORARIO_LABORAL_DEFAULT
): {
  tipo: "SEMANAL" | "FIN_DE_SEMANA" | "DESCANSO";
  esDescanso: boolean;
  horaEntrada: string;
  horaSalida: string;
  toleranciaMinutos: number;
} {
  const diasSemanal = Array.isArray(config.semanal.dias) ? config.semanal.dias : [1, 2, 3, 4, 5];
  const diasEspecial = obtenerDiasSegundoHorario(config);

  if (diasSemanal.includes(diaSemana)) {
    return {
      tipo: "SEMANAL",
      esDescanso: false,
      horaEntrada: config.semanal.horaEntrada,
      horaSalida: config.semanal.horaSalida,
      toleranciaMinutos: config.semanal.toleranciaEntradaMinutos,
    };
  }

  if (diasEspecial.includes(diaSemana)) {
    return {
      tipo: "FIN_DE_SEMANA",
      esDescanso: false,
      horaEntrada: config.finDeSemana.horaEntradaSabado,
      horaSalida: config.finDeSemana.horaSalidaSabado,
      toleranciaMinutos: config.finDeSemana.toleranciaSabadoMinutos,
    };
  }

  return {
    tipo: "DESCANSO",
    esDescanso: true,
    horaEntrada: config.semanal.horaEntrada,
    horaSalida: config.semanal.horaSalida,
    toleranciaMinutos: config.semanal.toleranciaEntradaMinutos,
  };
}

/**
 * Formatea un arreglo de días (0=Dom..6=Sáb) a texto legible en español (ej. "Lun a Vie", "Sáb", "Dom").
 */
export function formatearResumenDias(dias: number[]): string {
  if (!dias || dias.length === 0) return "Ninguno";
  const ordenLaboral = [1, 2, 3, 4, 5, 6, 0];
  const nombresCortos: Record<number, string> = {
    1: "Lun",
    2: "Mar",
    3: "Mié",
    4: "Jue",
    5: "Vie",
    6: "Sáb",
    0: "Dom",
  };
  const nombresLargos: Record<number, string> = {
    1: "Lunes",
    2: "Martes",
    3: "Miércoles",
    4: "Jueves",
    5: "Viernes",
    6: "Sábado",
    0: "Domingo",
  };

  const ordenados = ordenLaboral.filter((d) => dias.includes(d));
  if (ordenados.length === 1) return nombresLargos[ordenados[0]];

  const clave = ordenados.join(",");
  if (clave === "1,2,3,4,5") return "Lun a Vie";
  if (clave === "1,2,3,4,5,6") return "Lun a Sáb";
  if (clave === "1,2,3,4,5,6,0") return "Lun a Dom";
  if (clave === "6,0") return "Sáb y Dom";

  if (ordenados.length === 2) {
    return `${nombresCortos[ordenados[0]]} y ${nombresCortos[ordenados[1]]}`;
  }

  return ordenados.map((d) => nombresCortos[d]).join(", ");
}

const TOPE_HORAS_DOBLES_SEMANAL = 9; // LFT Art. 66 y 68: Máximo 9 horas extras a la semana al 200%

/**
 * Agrupa una lista cronológica de eventos de asistencia por día para un empleado
 * y aplica las reglas oficiales de horario semanal, fin de semana y horas extras (15 min umbral).
 */
export function procesarJornadaDiaria(
  eventosDelDia: EventoAsistenciaSimple[],
  fechaDiaStr: string,
  configHorario: HorarioLaboralConfig | null = HORARIO_LABORAL_DEFAULT,
  fechaReferenciaMerida?: string
): JornadaDiariaCalculada {
  let entrada: EventoAsistenciaSimple | null = null;
  let inicioDescanso: EventoAsistenciaSimple | null = null;
  let finDescanso: EventoAsistenciaSimple | null = null;
  let salida: EventoAsistenciaSimple | null = null;

  // Regla 4 y 5: Filtrar estrictamente eventos con timestamp válido que pertenezcan a `fechaDiaStr`
  // en America/Merida para evitar mezclar marcajes de días diferentes.
  const eventosValidosDelDia = eventosDelDia.filter((ev) => {
    if (!ev || !ev.fechaHora) return false;
    const ms = new Date(ev.fechaHora).getTime();
    if (!Number.isFinite(ms)) return false;
    return obtenerFechaHoyMerida(ev.fechaHora) === fechaDiaStr;
  });

  // Ordenar cronológicamente
  const ordenados = [...eventosValidosDelDia].sort(
    (a, b) => new Date(a.fechaHora).getTime() - new Date(b.fechaHora).getTime()
  );

  for (const ev of ordenados) {
    if (ev.tipoEvento === "ENTRADA" && !entrada) entrada = ev;
    else if (ev.tipoEvento === "INICIO_DESCANSO" && !inicioDescanso) inicioDescanso = ev;
    else if (ev.tipoEvento === "FIN_DESCANSO" && !finDescanso) finDescanso = ev;
    else if (ev.tipoEvento === "SALIDA") salida = ev; // Si hay varias salidas válidas ese día, toma la última
  }

  // Evaluar de forma inteligente qué régimen aplica para el día de la semana
  const [anio, mes, dia] = fechaDiaStr.split("-").map(Number);
  const diaObj = new Date(Date.UTC(anio, mes - 1, dia, 12, 0, 0));
  const diaSemana = diaObj.getUTCDay(); // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado

  const sinHorarioAsignado = configHorario === null;
  const infoRegimenDia = configHorario
    ? evaluarConfiguracionPorDiaSemana(diaSemana, configHorario)
    : null;
  const horaEntradaProgramadaMin = infoRegimenDia
    ? convertirHoraAMinutos(infoRegimenDia.horaEntrada)
    : 0;
  const horaSalidaProgramadaMin = infoRegimenDia
    ? convertirHoraAMinutos(infoRegimenDia.horaSalida)
    : 0;
  const toleranciaEntradaMin = infoRegimenDia ? infoRegimenDia.toleranciaMinutos : 0;
  const esDiaDescanso = infoRegimenDia ? infoRegimenDia.esDescanso : false;

  // Regla 1: Si no hay entrada válida, 0 horas efectivas y 0 extras (sin importar otros eventos huérfanos)
  if (!entrada) {
    return {
      fecha: fechaDiaStr,
      entrada: null,
      inicioDescanso: null,
      finDescanso: null,
      salida: null,
      minutosTrabajadosEfectivos: 0,
      horasEfectivas: 0,
      minutosDescanso: 0,
      horasOrdinarias: 0,
      horasExtra: 0,
      horasExtraDobles: 0,
      horasExtraTriples: 0,
      esRetardo: false,
      minutosRetardo: 0,
      estadoJornada: "SIN_REGISTROS",
      sinHorarioAsignado,
    };
  }

  // Evaluar retardo en zona horaria America/Merida frente al horario programado
  const minutosEntrada = obtenerMinutosDelDiaMerida(entrada.fechaHora);
  const limiteTolerancia = horaEntradaProgramadaMin + toleranciaEntradaMin;
  const esRetardo =
    !sinHorarioAsignado && !esDiaDescanso && minutosEntrada > limiteTolerancia;
  const minutosRetardo = esRetardo ? Math.max(0, minutosEntrada - horaEntradaProgramadaMin) : 0;

  const hoyMerida = fechaReferenciaMerida || obtenerFechaHoyMerida();

  // Reglas 3, 5 y 6: Si no existe salida válida, NO inventar hora de finalización ni generar horas ficticias.
  // Si el día ya pasó es jornada INCOMPLETA (0 h); si es hoy es jornada abierta EN_CURSO (0 h hasta cierre).
  if (!salida) {
    let minutosDescansoRegistrados = 0;
    if (inicioDescanso && finDescanso) {
      const tIniDesc = new Date(inicioDescanso.fechaHora).getTime();
      const tFinDesc = new Date(finDescanso.fechaHora).getTime();
      if (Number.isFinite(tIniDesc) && Number.isFinite(tFinDesc) && tFinDesc > tIniDesc) {
        minutosDescansoRegistrados = Math.min(1440, Math.floor((tFinDesc - tIniDesc) / (1000 * 60)));
      }
    }

    const estadoAbierto: "EN_CURSO" | "INCOMPLETA" =
      fechaDiaStr === hoyMerida ? "EN_CURSO" : "INCOMPLETA";

    return {
      fecha: fechaDiaStr,
      entrada,
      inicioDescanso,
      finDescanso,
      salida: null,
      minutosTrabajadosEfectivos: 0,
      horasEfectivas: 0,
      minutosDescanso: minutosDescansoRegistrados,
      horasOrdinarias: 0,
      horasExtra: 0,
      horasExtraDobles: 0,
      horasExtraTriples: 0,
      esRetardo,
      minutosRetardo,
      estadoJornada: estadoAbierto,
      sinHorarioAsignado,
    };
  }

  // Reglas 7 y 9: Validar intervalo real [entrada, salida] dentro del mismo día sin duraciones negativas ni absurdas
  const tEntrada = new Date(entrada.fechaHora).getTime();
  const tSalida = new Date(salida.fechaHora).getTime();
  if (!Number.isFinite(tEntrada) || !Number.isFinite(tSalida) || tSalida <= tEntrada) {
    return {
      fecha: fechaDiaStr,
      entrada,
      inicioDescanso,
      finDescanso,
      salida,
      minutosTrabajadosEfectivos: 0,
      horasEfectivas: 0,
      minutosDescanso: 0,
      horasOrdinarias: 0,
      horasExtra: 0,
      horasExtraDobles: 0,
      horasExtraTriples: 0,
      esRetardo,
      minutosRetardo,
      estadoJornada: "INCOMPLETA",
      sinHorarioAsignado,
    };
  }

  const msBrutos = tSalida - tEntrada;
  const minutosBrutos = Math.min(1440, Math.max(0, Math.floor(msBrutos / (1000 * 60))));

  // Regla 8: Descontar únicamente descansos válidos contenidos dentro de la jornada [entrada, salida]
  let minutosDescanso = 0;
  if (inicioDescanso && finDescanso) {
    const tIniDesc = new Date(inicioDescanso.fechaHora).getTime();
    const tFinDesc = new Date(finDescanso.fechaHora).getTime();
    if (
      Number.isFinite(tIniDesc) &&
      Number.isFinite(tFinDesc) &&
      tFinDesc > tIniDesc &&
      tIniDesc >= tEntrada &&
      tFinDesc <= tSalida
    ) {
      minutosDescanso = Math.min(minutosBrutos, Math.floor((tFinDesc - tIniDesc) / (1000 * 60)));
    }
  }

  // Tiempo efectivo trabajado (Bruto - Descanso)
  const minutosEfectivos = Math.max(0, minutosBrutos - minutosDescanso);
  const horasEfectivas = parseFloat((minutosEfectivos / 60).toFixed(2));

  // EVALUACIÓN DE HORAS EXTRAS (respetando horario efectivo y umbral configurado)
  let minutosExtraDia = 0;

  if (!sinHorarioAsignado && configHorario) {
    if (esDiaDescanso) {
      // Si laboró en su día de descanso oficial, todas las horas efectivas son extraordinarias
      minutosExtraDia = minutosEfectivos;
    } else {
      const minutosSalida = obtenerMinutosDelDiaMerida(salida.fechaHora);
      const diferenciaSobreSalida = minutosSalida - horaSalidaProgramadaMin;
      const umbralExtras = Math.max(
        0,
        configHorario.horasExtras?.minutosMinimosToleranciaSalida ?? 15
      );

      if (diferenciaSobreSalida > 0 && diferenciaSobreSalida >= umbralExtras) {
        minutosExtraDia = Math.min(minutosEfectivos, diferenciaSobreSalida);
      } else {
        minutosExtraDia = 0;
      }
    }
  }

  // Minutos ordinarios: el tiempo efectivo dentro del horario estipulado
  const minutosOrdinarios = Math.max(0, minutosEfectivos - minutosExtraDia);
  const horasOrdinarias = parseFloat((minutosOrdinarios / 60).toFixed(2));
  const horasExtraDia = parseFloat((minutosExtraDia / 60).toFixed(2));

  // LFT Art. 66: Las primeras 3 horas extras de un día son dobles; cualquier exceso diario pasa a triple
  const horasExtraDoblesDia = Math.min(horasExtraDia, 3);
  const horasExtraTriplesDia = parseFloat(Math.max(0, horasExtraDia - 3).toFixed(2));

  const tieneDescansosCompletos = (inicioDescanso && finDescanso) || (!inicioDescanso && !finDescanso);
  const estadoJornada: "COMPLETA" | "INCOMPLETA" =
    entrada && salida && tieneDescansosCompletos ? "COMPLETA" : "INCOMPLETA";

  return {
    fecha: fechaDiaStr,
    entrada,
    inicioDescanso,
    finDescanso,
    salida,
    minutosTrabajadosEfectivos: minutosEfectivos,
    horasEfectivas,
    minutosDescanso,
    horasOrdinarias,
    horasExtra: horasExtraDia,
    horasExtraDobles: horasExtraDoblesDia,
    horasExtraTriples: horasExtraTriplesDia,
    esRetardo,
    minutosRetardo,
    estadoJornada,
    sinHorarioAsignado,
  };
}

/**
 * Consolida jornadas de un período y aplica el tope semanal de 9 horas extras dobles (LFT Art. 68)
 */
export function consolidarPeriodoLFT(
  jornadas: JornadaDiariaCalculada[]
): {
  jornadasAjustadas: JornadaDiariaCalculada[];
  resumen: ResumenSemanalLFT;
} {
  let acumuladorHorasDoblesSemana = 0;
  let totalEfectivas = 0;
  let totalOrdinarias = 0;
  let totalDobles = 0;
  let totalTriples = 0;
  let totalRetardos = 0;
  let diasLaborados = 0;
  let minutosEfectivosTotales = 0;
  let minutosOrdinariosTotales = 0;
  let minutosExtraTotales = 0;
  let minutosRetardoTotales = 0;
  let totalIncompletas = 0;

  const jornadasAjustadas = jornadas.map((j) => {
    if (j.estadoJornada === "SIN_REGISTROS") return j;

    diasLaborados += 1;
    totalEfectivas += j.horasEfectivas || 0;
    totalOrdinarias += j.horasOrdinarias;
    minutosEfectivosTotales += j.minutosTrabajadosEfectivos || 0;

    if (j.estadoJornada === "INCOMPLETA") {
      totalIncompletas += 1;
    }

    if (j.esRetardo) {
      totalRetardos += 1;
      minutosRetardoTotales += j.minutosRetardo || 0;
    }

    let doblesFinal = j.horasExtraDobles;
    let triplesFinal = j.horasExtraTriples;

    // Verificar si se rebasa el tope semanal de 9 horas extras dobles
    if (acumuladorHorasDoblesSemana + doblesFinal > TOPE_HORAS_DOBLES_SEMANAL) {
      const espacioDisponible = Math.max(0, TOPE_HORAS_DOBLES_SEMANAL - acumuladorHorasDoblesSemana);
      const excedenteATriples = doblesFinal - espacioDisponible;
      doblesFinal = espacioDisponible;
      triplesFinal = parseFloat((triplesFinal + excedenteATriples).toFixed(2));
      acumuladorHorasDoblesSemana = TOPE_HORAS_DOBLES_SEMANAL;
    } else {
      acumuladorHorasDoblesSemana += doblesFinal;
    }

    totalDobles += doblesFinal;
    totalTriples += triplesFinal;

    const totalExtrasDia = parseFloat((doblesFinal + triplesFinal).toFixed(2));
    const minutosExtrasDia = Math.round(totalExtrasDia * 60);
    minutosExtraTotales += minutosExtrasDia;
    const minutosOrdDia = Math.max(0, (j.minutosTrabajadosEfectivos || 0) - minutosExtrasDia);
    minutosOrdinariosTotales += minutosOrdDia;

    return {
      ...j,
      horasExtra: totalExtrasDia,
      horasExtraDobles: parseFloat(doblesFinal.toFixed(2)),
      horasExtraTriples: parseFloat(triplesFinal.toFixed(2)),
    };
  });

  return {
    jornadasAjustadas,
    resumen: {
      horasEfectivasTotales: parseFloat((minutosEfectivosTotales / 60).toFixed(2)),
      horasOrdinariasTotales: parseFloat((minutosOrdinariosTotales / 60).toFixed(2)),
      horasExtraTotales: parseFloat((totalDobles + totalTriples).toFixed(2)),
      horasExtraDoblesTotales: parseFloat(totalDobles.toFixed(2)),
      horasExtraTriplesTotales: parseFloat(totalTriples.toFixed(2)),
      totalRetardos,
      diasLaborados,
      minutosEfectivosTotales,
      minutosOrdinariosTotales,
      minutosExtraTotales,
      minutosRetardoTotales,
      totalIncompletas,
    },
  };
}
