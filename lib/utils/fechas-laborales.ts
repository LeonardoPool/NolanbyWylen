/**
 * Motor Centralizado de Fechas y Tiempos para NOLAN by WYLEN
 * Zona horaria legal y operativa estricta: America/Merida (UTC-6).
 *
 * REGLA CRÍTICA DE ARQUITECTURA:
 * En Vercel o entornos serverless el runtime opera en UTC. A partir de las 18:00 hrs
 * locales de Mérida ya es el día siguiente en UTC. Todas las comparaciones y fechas
 * de negocio DEBEN calcularse explícitamente en 'America/Merida' mediante Intl.DateTimeFormat.
 */

export const ZONA_HORARIA_MERIDA = "America/Merida";

const formateadorFecha = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_HORARIA_MERIDA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const formateadorHora = new Intl.DateTimeFormat("es-MX", {
  timeZone: ZONA_HORARIA_MERIDA,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const formateadorPartes = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONA_HORARIA_MERIDA,
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
  hourCycle: "h23",
});

/**
 * Calcula el desfase exacto en milisegundos entre UTC y la zona IANA America/Merida
 * para un instante dado (ej. -21600000 ms para UTC-6).
 */
function obtenerDesfaseMeridaMs(instanteUtcMs: number): number {
  const partes = formateadorPartes.formatToParts(new Date(instanteUtcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const p of partes) {
    if (p.type === "year") year = Number(p.value);
    else if (p.type === "month") month = Number(p.value);
    else if (p.type === "day") day = Number(p.value);
    else if (p.type === "hour") hour = Number(p.value);
    else if (p.type === "minute") minute = Number(p.value);
    else if (p.type === "second") second = Number(p.value);
  }

  if (hour === 24) hour = 0;

  const horaLocalComoUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const instanteSinMs = Math.floor(instanteUtcMs / 1000) * 1000;
  return horaLocalComoUtcMs - instanteSinMs;
}

/**
 * Convierte una fecha/hora de pared en America/Merida a timestamp UTC exacto en milisegundos
 * usando exclusivamente la definición IANA de Intl.DateTimeFormat (sin desfases manuales fijos).
 */
function meridaWallClockAUtcMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0
): number {
  const aproximacionUtcMs = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  const desfase1 = obtenerDesfaseMeridaMs(aproximacionUtcMs);
  const candidatoUtcMs = aproximacionUtcMs - desfase1;
  const desfase2 = obtenerDesfaseMeridaMs(candidatoUtcMs);
  return aproximacionUtcMs - desfase2;
}

/**
 * Devuelve la fecha actual en America/Merida en formato ISO calendario: YYYY-MM-DD.
 */
export function obtenerFechaHoyMerida(fechaBase?: Date | string | number): string {
  const d = fechaBase ? new Date(fechaBase) : new Date();
  // 'en-CA' produce formato ISO YYYY-MM-DD directamente
  return formateadorFecha.format(d);
}

/**
 * Devuelve la hora y minutos en America/Merida en formato 24h: HH:mm.
 */
export function obtenerHoraMerida(fechaBase?: Date | string | number): string {
  const d = fechaBase ? new Date(fechaBase) : new Date();
  return formateadorHora.format(d);
}

/**
 * Devuelve los minutos transcurridos desde las 00:00 del día en America/Merida.
 * Reemplaza de forma segura a Date.getHours() * 60 + Date.getMinutes().
 */
export function obtenerMinutosDelDiaMerida(fechaBase: Date | string | number): number {
  const d = typeof fechaBase === "object" ? fechaBase : new Date(fechaBase);
  const partes = formateadorPartes.formatToParts(d);
  let horas = 0;
  let minutos = 0;

  for (const p of partes) {
    if (p.type === "hour") horas = parseInt(p.value, 10);
    if (p.type === "minute") minutos = parseInt(p.value, 10);
  }

  // Ajuste en caso de formato 24
  if (horas === 24) horas = 0;
  return horas * 60 + minutos;
}

/**
 * Compara dos fechas en formato calendario YYYY-MM-DD.
 * Devuelve:
 *   < 0 si fechaA es anterior a fechaB
 *   0 si son iguales
 *   > 0 si fechaA es posterior a fechaB
 */
export function compararFechasCalendario(fechaA: string, fechaB: string): number {
  return fechaA.localeCompare(fechaB);
}

/**
 * Verifica si una fecha calendario YYYY-MM-DD es anterior al día de hoy en America/Merida.
 */
export function esFechaPasadaMerida(fechaStr: string, fechaReferencia?: string): boolean {
  const hoy = fechaReferencia || obtenerFechaHoyMerida();
  return compararFechasCalendario(fechaStr, hoy) < 0;
}

/**
 * Calcula la diferencia en días naturales entre dos fechas YYYY-MM-DD (ambas inclusive o exclusivas).
 */
export function calcularDiasEntreFechas(fechaInicio: string, fechaFin: string): number {
  // Parsing seguro sin desplazamiento horario: Año, Mes (0-indexed), Día
  const [y1, m1, d1] = fechaInicio.split("-").map(Number);
  const [y2, m2, d2] = fechaFin.split("-").map(Number);

  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);

  const diffMs = t2 - t1;
  return Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
}

/**
 * Suma o resta días a una fecha calendario YYYY-MM-DD.
 */
export function sumarDiasAFecha(fechaStr: string, dias: number): string {
  const [y, m, d] = fechaStr.split("-").map(Number);
  const dateUtc = new Date(Date.UTC(y, m - 1, d + dias));
  return dateUtc.toISOString().slice(0, 10);
}

/**
 * Devuelve el instante UTC exacto correspondiente a las 00:00:00.000 de una fecha
 * calendario YYYY-MM-DD en la zona horaria IANA America/Merida.
 */
export function obtenerInicioDiaMeridaEnUtc(fechaYmd?: string): string {
  const dia = fechaYmd || obtenerFechaHoyMerida();
  const [y, m, d] = dia.split("-").map(Number);
  return new Date(meridaWallClockAUtcMs(y, m, d, 0, 0, 0, 0)).toISOString();
}

/**
 * Calcula los límites UTC exactos para un rango de fechas calendario inclusive [fechaInicioYmd, fechaFinYmd]
 * en America/Merida.
 *
 * - inicioUtc: 00:00:00.000 de fechaInicioYmd en America/Merida.
 * - finExclusivoUtc: 00:00:00.000 del día siguiente a fechaFinYmd en America/Merida
 *   (recomendado para consultas PostgreSQL con `.gte(..., inicioUtc).lt(..., finExclusivoUtc)`).
 * - finUtc: 23:59:59.999 de fechaFinYmd en America/Merida (compatibilidad con consultas inclusive).
 */
export function obtenerRangoFechasMeridaEnUtc(
  fechaInicioYmd: string,
  fechaFinYmd: string
): { inicioUtc: string; finUtc: string; finExclusivoUtc: string } {
  const inicioUtc = obtenerInicioDiaMeridaEnUtc(fechaInicioYmd);
  const siguienteDia = sumarDiasAFecha(fechaFinYmd, 1);
  const finExclusivoUtc = obtenerInicioDiaMeridaEnUtc(siguienteDia);
  const finUtc = new Date(Date.parse(finExclusivoUtc) - 1).toISOString();

  return {
    inicioUtc,
    finUtc,
    finExclusivoUtc,
  };
}

/**
 * Obtiene el rango exacto de inicio y fin del día en UTC correspondiente a las
 * 00:00:00.000 y 23:59:59.999 de America/Merida (calculado dinámicamente vía IANA).
 */
export function obtenerRangoDiaMeridaEnUtc(
  fechaYmd?: string
): { inicioUtc: string; finUtc: string; finExclusivoUtc: string } {
  const dia = fechaYmd || obtenerFechaHoyMerida();
  return obtenerRangoFechasMeridaEnUtc(dia, dia);
}

/**
 * Calcula los límites calendario y UTC exactos de un mes completo (1..12) en America/Merida.
 */
export function obtenerRangoMesMeridaEnUtc(
  anio: number,
  mes: number
): {
  primerDiaMes: string;
  ultimoDiaMes: string;
  diasEnMes: number;
  inicioUtc: string;
  finUtc: string;
  finExclusivoUtc: string;
} {
  const mesStr = String(mes).padStart(2, "0");
  const primerDiaMes = `${anio}-${mesStr}-01`;
  const diasEnMes = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const ultimoDiaMes = `${anio}-${mesStr}-${String(diasEnMes).padStart(2, "0")}`;
  const { inicioUtc, finUtc, finExclusivoUtc } = obtenerRangoFechasMeridaEnUtc(
    primerDiaMes,
    ultimoDiaMes
  );

  return {
    primerDiaMes,
    ultimoDiaMes,
    diasEnMes,
    inicioUtc,
    finUtc,
    finExclusivoUtc,
  };
}

/**
 * Convierte una fecha YYYY-MM-DD y hora HH:mm (o HH:mm:ss) ingresadas en horario local
 * America/Merida a un ISO String en UTC usando la definición IANA de la zona horaria.
 */
export function convertirFechaHoraMeridaAUtc(fechaYmd: string, horaHhMm: string): string {
  const [y, m, d] = fechaYmd.split("-").map(Number);
  const [h, min, sec] = horaHhMm.split(":").map(Number);
  return new Date(meridaWallClockAUtcMs(y, m, d, h || 0, min || 0, sec || 0, 0)).toISOString();
}

/**
 * Formatea una fecha/hora ISO en hora legible en America/Merida (ej. "08:30 a. m." o "06:15 p. m.").
 * Garantiza que sin importar la zona horaria del navegador, servidor o dispositivo móvil,
 * se muestre siempre la hora real de Mérida, Yucatán.
 */
export function formatearHoraMerida(
  isoStr?: string | null,
  opciones: { hour12?: boolean } = { hour12: true }
): string {
  if (!isoStr) return "--:--";
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return "--:--";
    return d.toLocaleTimeString("es-MX", {
      timeZone: ZONA_HORARIA_MERIDA,
      hour: "2-digit",
      minute: "2-digit",
      hour12: opciones.hour12 ?? true,
    });
  } catch {
    return "--:--";
  }
}

/**
 * Formatea una fecha/hora ISO o YYYY-MM-DD en fecha legible en America/Merida (ej. "28 nov 2026").
 */
export function formatearFechaCortaMerida(isoStr?: string | null): string {
  if (!isoStr) return "—";
  try {
    if (isoStr.length === 10 && isoStr.includes("-")) {
      const [y, m, d] = isoStr.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).toLocaleDateString("es-MX", {
        timeZone: ZONA_HORARIA_MERIDA,
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
    }
    const d = new Date(isoStr);
    return d.toLocaleDateString("es-MX", {
      timeZone: ZONA_HORARIA_MERIDA,
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

/**
 * Calcula rangos de fechas de calendario laboral (quincenas, semanas, meses, hoy)
 * estrictamente anclados a la fecha actual de America/Merida.
 * Previene el error común de desplazamiento horario donde a partir de las 18:00 hrs
 * locales de Mérida los servidores en UTC ya evalúan el día de mañana.
 */
export function obtenerRangoPeriodoMerida(
  tipo:
    | "hoy"
    | "semana_actual"
    | "quincena_actual"
    | "quincena_anterior"
    | "mes_actual"
    | "mes_anterior" = "quincena_actual"
): { fechaInicio: string; fechaFin: string } {
  const hoyStr = obtenerFechaHoyMerida(); // YYYY-MM-DD en America/Merida
  const [anio, mes, dia] = hoyStr.split("-").map(Number);

  if (tipo === "hoy") {
    return { fechaInicio: hoyStr, fechaFin: hoyStr };
  }

  if (tipo === "semana_actual") {
    const dateUtc = new Date(Date.UTC(anio, mes - 1, dia, 12, 0, 0));
    const dayOfWeek = dateUtc.getUTCDay(); // 0=Dom, 1=Lun, ..., 6=Sáb
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const lunesStr = sumarDiasAFecha(hoyStr, diffToMonday);
    const domingoStr = sumarDiasAFecha(lunesStr, 6);
    return { fechaInicio: lunesStr, fechaFin: domingoStr };
  }

  if (tipo === "quincena_actual") {
    const mesStr = String(mes).padStart(2, "0");
    if (dia <= 15) {
      return {
        fechaInicio: `${anio}-${mesStr}-01`,
        fechaFin: `${anio}-${mesStr}-15`,
      };
    } else {
      const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
      return {
        fechaInicio: `${anio}-${mesStr}-16`,
        fechaFin: `${anio}-${mesStr}-${ultimoDia}`,
      };
    }
  }

  if (tipo === "quincena_anterior") {
    if (dia <= 15) {
      let prevAnio = anio;
      let prevMes = mes - 1;
      if (prevMes === 0) {
        prevMes = 12;
        prevAnio -= 1;
      }
      const prevMesStr = String(prevMes).padStart(2, "0");
      const ultimoDia = new Date(Date.UTC(prevAnio, prevMes, 0)).getUTCDate();
      return {
        fechaInicio: `${prevAnio}-${prevMesStr}-16`,
        fechaFin: `${prevAnio}-${prevMesStr}-${ultimoDia}`,
      };
    } else {
      const mesStr = String(mes).padStart(2, "0");
      return {
        fechaInicio: `${anio}-${mesStr}-01`,
        fechaFin: `${anio}-${mesStr}-15`,
      };
    }
  }

  if (tipo === "mes_actual") {
    const mesStr = String(mes).padStart(2, "0");
    const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
    return {
      fechaInicio: `${anio}-${mesStr}-01`,
      fechaFin: `${anio}-${mesStr}-${ultimoDia}`,
    };
  }

  if (tipo === "mes_anterior") {
    let prevAnio = anio;
    let prevMes = mes - 1;
    if (prevMes === 0) {
      prevMes = 12;
      prevAnio -= 1;
    }
    const prevMesStr = String(prevMes).padStart(2, "0");
    const ultimoDia = new Date(Date.UTC(prevAnio, prevMes, 0)).getUTCDate();
    return {
      fechaInicio: `${prevAnio}-${prevMesStr}-01`,
      fechaFin: `${prevAnio}-${prevMesStr}-${ultimoDia}`,
    };
  }

  return { fechaInicio: hoyStr, fechaFin: hoyStr };
}

/**
 * Opciones para formatear horas decimales.
 */
export interface FormatoHorasDecimalesOptions {
  /** Si es true, añade el signo '+' cuando el valor es positivo (> 0). */
  mostrarSignoPositivo?: boolean;
  /** Valor retornado si el valor es nulo, indefinido o NaN (por defecto "—" o "0 h 00 min"). */
  valorVacio?: string;
  /** Formatear minutos con 2 dígitos (ej: "05 min" vs "5 min"). Por defecto false: "5 h 13 min". */
  padMinutos?: boolean;
}

/**
 * Convierte un número decimal de horas (ej: 5.22, 6.3, 9.6, 10.5, 0.08)
 * a formato legible "HH h MM min" o "+HH h MM min".
 *
 * Reglas de conversión:
 * - Horas: parte entera del valor absoluto.
 * - Minutos: parte decimal multiplicada por 60 y redondeada al entero más cercano.
 * - Manejo de desborde de 60 minutos: traslada el excedente a horas.
 * - Soporta números negativos, nulos, indefinidos o 0.
 *
 * Ejemplos:
 * 5.22 -> "5 h 13 min"
 * 6.3  -> "6 h 18 min"
 * 9.6  -> "9 h 36 min"
 * 10.5 -> "10 h 30 min"
 * 3.6  -> "3 h 36 min"
 * 0.15 -> "0 h 09 min" (si padMinutos) o "0 h 9 min"
 * 0.08 -> "0 h 05 min" (si padMinutos) o "0 h 5 min"
 */
export function formatearHorasDecimales(
  horasDecimales: number | null | undefined,
  opciones: FormatoHorasDecimalesOptions = {}
): string {
  const {
    mostrarSignoPositivo = false,
    valorVacio = "—",
    padMinutos = false,
  } = opciones;

  if (horasDecimales === null || horasDecimales === undefined || Number.isNaN(horasDecimales)) {
    return valorVacio;
  }

  const esNegativo = horasDecimales < 0;
  const valorAbsoluto = Math.abs(horasDecimales);

  let horasEnteras = Math.floor(valorAbsoluto);
  const fraccionDecimal = valorAbsoluto - horasEnteras;
  let minutos = Math.round(fraccionDecimal * 60);

  // Manejo de desborde si el redondeo produce 60 minutos
  if (minutos >= 60) {
    horasEnteras += 1;
    minutos -= 60;
  }

  const minutosStr = padMinutos ? String(minutos).padStart(2, "0") : String(minutos);
  const textoBase = `${horasEnteras} h ${minutosStr} min`;

  if (esNegativo) {
    return `-${textoBase}`;
  }

  if (mostrarSignoPositivo && horasDecimales > 0) {
    return `+${textoBase}`;
  }

  return textoBase;
}

/**
 * Convierte una cantidad de minutos enteros a formato "HH h MM min" o "+HH h MM min".
 * Proporciona máxima precisión para acumulados sin sufrir desvíos por redondeo intermedio.
 */
export function formatearMinutosAHoras(
  minutosTotales: number | null | undefined,
  opciones: FormatoHorasDecimalesOptions = {}
): string {
  const {
    mostrarSignoPositivo = false,
    valorVacio = "—",
    padMinutos = false,
  } = opciones;

  if (minutosTotales === null || minutosTotales === undefined || Number.isNaN(minutosTotales)) {
    return valorVacio;
  }

  const esNegativo = minutosTotales < 0;
  const valorAbsoluto = Math.abs(Math.round(minutosTotales));
  const horasEnteras = Math.floor(valorAbsoluto / 60);
  const minutos = valorAbsoluto % 60;

  const minutosStr = padMinutos ? String(minutos).padStart(2, "0") : String(minutos);
  const textoBase = `${horasEnteras} h ${minutosStr} min`;

  if (esNegativo) {
    return `-${textoBase}`;
  }

  if (mostrarSignoPositivo && minutosTotales > 0) {
    return `+${textoBase}`;
  }

  return textoBase;
}




