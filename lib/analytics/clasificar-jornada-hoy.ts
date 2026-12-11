import {
  convertirHoraAMinutos,
  evaluarConfiguracionPorDiaSemana,
  procesarJornadaDiaria,
  type EventoAsistenciaSimple,
  type HorarioLaboralConfig,
} from "../lft/calculo-horas";
import {
  indexarHorariosPorEmpleado,
  resolverHorarioEfectivoEmpleado,
  type HorarioIndividualEmpleado,
  type OrigenHorarioEfectivo,
} from "../horarios/resolver-horario";

export interface EmpleadoAnalyticsBase {
  id: string;
  numero_empleado: string;
  nombre: string;
  apellidos: string;
  puesto: string;
  fecha_ingreso?: string | null;
}

export interface ItemSinChecarHoy {
  empleadoId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  puesto: string;
  horaEntradaProgramada: string;
  toleranciaMinutos: number;
  origenHorario: OrigenHorarioEfectivo;
  nombreHorario: string;
  enViajeAutorizado: boolean;
}

export interface ItemPresenteEnTaller {
  empleadoId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  puesto: string;
  horaEntrada: string; // ISO string
  metodoRegistro: string;
  enDescansoActualmente: boolean;
  esRetardo: boolean;
  minutosRetardo: number;
  horarioAsignado: string;
  origenHorario: OrigenHorarioEfectivo;
}

export interface ItemEnDescanso {
  empleadoId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  puesto: string;
  horaInicioDescanso: string; // ISO string
  horaEntrada: string | null; // ISO string
  metodoRegistro: string;
  horarioAsignado: string;
  origenHorario: OrigenHorarioEfectivo;
}

export interface ItemHorasExtrasHoy {
  empleadoId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  puesto: string;
  horarioAsignado: string;
  origenHorario: OrigenHorarioEfectivo;
  horasExtra: number;
  minutosExtra: number;
  horaEntrada: string | null; // ISO string
  horaSalida: string | null; // ISO string
}

export interface ItemRetardoHoy {
  empleadoId: string;
  numeroEmpleado: string;
  nombreCompleto: string;
  puesto: string;
  horaEntradaProgramada: string;
  toleranciaMinutos: number;
  horaEntradaReal: string; // ISO string
  minutosRetardo: number;
  origenHorario: OrigenHorarioEfectivo;
  nombreHorario: string;
}

export interface DetalleTarjetasAnalyticsHoy {
  sinChecarHoy: ItemSinChecarHoy[];
  presentesEnTaller: ItemPresenteEnTaller[];
  enDescanso: ItemEnDescanso[];
  horasExtrasHoy: ItemHorasExtrasHoy[];
  retardosHoy: ItemRetardoHoy[];
}

export interface ResultadoClasificacionHoy {
  detalleTarjetas: DetalleTarjetasAnalyticsHoy;
  conteos: {
    totalActivos: number;
    presentesHoy: number; // === detalleTarjetas.presentesEnTaller.length (todas las jornadas abiertas)
    laborandoEnSedeHoy: number; // presentes sin contar los que están en descanso (para gráfica donut sin doble conteo)
    enDescansoHoy: number; // === detalleTarjetas.enDescanso.length
    salieronHoy: number;
    sinChecarHoy: number; // === detalleTarjetas.sinChecarHoy.length
    enViajeHoy: number;
    entradasATiempo: number;
    retardosHoy: number; // === detalleTarjetas.retardosHoy.length
    tasaPuntualidad: number;
    horasOrdinariasHoy: number;
    horasExtraHoy: number;
    empleadosConHorasExtrasHoy: number; // === detalleTarjetas.horasExtrasHoy.length
  };
}

/**
 * Clasificación única y compartida para todas las tarjetas y modales de Analytics del día actual.
 * Garantiza que cada contador mostrado en las tarjetas coincida exactamente con la longitud y
 * contenido de su listado desplegable, respetando horarios individuales vigentes.
 */
export function clasificarPersonalHoy(params: {
  empleadosActivos: EmpleadoAnalyticsBase[];
  eventosHoyPorEmpleado: Map<string, EventoAsistenciaSimple[]>;
  incidenciasAprobadasHoyIds: Set<string>;
  empleadosEnViajeIds: Set<string>;
  horariosIndividuales: HorarioIndividualEmpleado[];
  horarioGeneral: HorarioLaboralConfig | null;
  hoyStr: string; // YYYY-MM-DD (America/Merida)
  minutosActualesMerida: number; // 0..1439
}): ResultadoClasificacionHoy {
  const {
    empleadosActivos,
    eventosHoyPorEmpleado,
    incidenciasAprobadasHoyIds,
    empleadosEnViajeIds,
    horariosIndividuales,
    horarioGeneral,
    hoyStr,
    minutosActualesMerida,
  } = params;

  const [anio, mes, dia] = hoyStr.split("-").map(Number);
  const diaSemanaHoy = new Date(Date.UTC(anio, mes - 1, dia, 12, 0, 0)).getUTCDay();
  const mapaHorarios = indexarHorariosPorEmpleado(horariosIndividuales);

  const sinChecarHoy: ItemSinChecarHoy[] = [];
  const presentesEnTaller: ItemPresenteEnTaller[] = [];
  const enDescanso: ItemEnDescanso[] = [];
  const horasExtrasHoy: ItemHorasExtrasHoy[] = [];
  const retardosHoy: ItemRetardoHoy[] = [];

  let salieronHoy = 0;
  let enViajeHoy = 0;
  let entradasATiempo = 0;
  let horasOrdinariasHoyTotal = 0;
  let horasExtraHoyTotal = 0;

  for (const emp of empleadosActivos) {
    const nombreCompleto = `${emp.nombre} ${emp.apellidos}`.trim();
    const horariosEmp = mapaHorarios.get(emp.id) || [];
    const horarioEfectivo = resolverHorarioEfectivoEmpleado({
      empleadoId: emp.id,
      fecha: hoyStr,
      horariosIndividuales: horariosEmp,
      horarioGeneral,
    });

    const infoRegimenDia = horarioEfectivo.config
      ? evaluarConfiguracionPorDiaSemana(diaSemanaHoy, horarioEfectivo.config)
      : null;

    const horarioAsignadoStr = !infoRegimenDia
      ? "Sin horario asignado"
      : infoRegimenDia.esDescanso
      ? "Descanso programado"
      : `${infoRegimenDia.horaEntrada} – ${infoRegimenDia.horaSalida}`;

    const eventosEmp = eventosHoyPorEmpleado.get(emp.id) || [];
    const jornada = procesarJornadaDiaria(
      eventosEmp,
      hoyStr,
      horarioEfectivo.config,
      hoyStr
    );

    const tieneEntradaValida = Boolean(jornada.entrada);
    const tieneSalidaValida = Boolean(jornada.salida);
    const estaEnDescanso =
      Boolean(jornada.inicioDescanso) && !jornada.finDescanso && !tieneSalidaValida;

    if (tieneEntradaValida) {
      if (empleadosEnViajeIds.has(emp.id)) {
        enViajeHoy += 1;
      }

      if (!tieneSalidaValida) {
        // B. PRESENTES EN EL TALLER: jornada iniciada sin salida final registrada
        presentesEnTaller.push({
          empleadoId: emp.id,
          numeroEmpleado: emp.numero_empleado,
          nombreCompleto,
          puesto: emp.puesto,
          horaEntrada: jornada.entrada!.fechaHora,
          metodoRegistro: jornada.entrada!.metodoRegistro,
          enDescansoActualmente: estaEnDescanso,
          esRetardo: jornada.esRetardo,
          minutosRetardo: jornada.minutosRetardo,
          horarioAsignado: horarioAsignadoStr,
          origenHorario: horarioEfectivo.origen,
        });

        // C. EN DESCANSO: inicio de descanso sin regreso y sin salida final
        if (estaEnDescanso && jornada.inicioDescanso) {
          enDescanso.push({
            empleadoId: emp.id,
            numeroEmpleado: emp.numero_empleado,
            nombreCompleto,
            puesto: emp.puesto,
            horaInicioDescanso: jornada.inicioDescanso.fechaHora,
            horaEntrada: jornada.entrada!.fechaHora,
            metodoRegistro: jornada.inicioDescanso.metodoRegistro,
            horarioAsignado: horarioAsignadoStr,
            origenHorario: horarioEfectivo.origen,
          });
        }
      } else {
        salieronHoy += 1;
      }

      // E. RETARDOS HOY: primera entrada válida posterior a horario + tolerancia
      if (jornada.esRetardo && infoRegimenDia) {
        retardosHoy.push({
          empleadoId: emp.id,
          numeroEmpleado: emp.numero_empleado,
          nombreCompleto,
          puesto: emp.puesto,
          horaEntradaProgramada: infoRegimenDia.horaEntrada,
          toleranciaMinutos: infoRegimenDia.toleranciaMinutos,
          horaEntradaReal: jornada.entrada!.fechaHora,
          minutosRetardo: jornada.minutosRetardo,
          origenHorario: horarioEfectivo.origen,
          nombreHorario: horarioEfectivo.nombreHorario,
        });
      } else {
        entradasATiempo += 1;
      }

      // D. HORAS EXTRAS HOY: tiempo extraordinario real acumulado hoy (respetando horario individual/general)
      const horasExtraEmp = jornada.horasExtra ?? jornada.horasExtraDobles + jornada.horasExtraTriples;
      horasOrdinariasHoyTotal += jornada.horasOrdinarias;
      horasExtraHoyTotal += horasExtraEmp;

      if (horasExtraEmp > 0) {
        horasExtrasHoy.push({
          empleadoId: emp.id,
          numeroEmpleado: emp.numero_empleado,
          nombreCompleto,
          puesto: emp.puesto,
          horarioAsignado: horarioAsignadoStr,
          origenHorario: horarioEfectivo.origen,
          horasExtra: horasExtraEmp,
          minutosExtra: Math.round(horasExtraEmp * 60),
          horaEntrada: jornada.entrada?.fechaHora || null,
          horaSalida: jornada.salida?.fechaHora || null,
        });
      }
    } else {
      // A. SIN CHECAR HOY:
      // - Debe tener horario asignado y no ser día de descanso
      // - No debe tener incidencia aprobada hoy (vacaciones/permiso/incapacidad)
      // - Fecha de ingreso <= hoy
      // - Su jornada programada ya debe haber comenzado (hora actual >= horaEntradaProgramada)
      const yaIngreso = !emp.fecha_ingreso || emp.fecha_ingreso <= hoyStr;
      const tieneIncidencia = incidenciasAprobadasHoyIds.has(emp.id);

      if (yaIngreso && !tieneIncidencia && infoRegimenDia && !infoRegimenDia.esDescanso) {
        const inicioTurnoMin = convertirHoraAMinutos(infoRegimenDia.horaEntrada);
        if (minutosActualesMerida >= inicioTurnoMin) {
          sinChecarHoy.push({
            empleadoId: emp.id,
            numeroEmpleado: emp.numero_empleado,
            nombreCompleto,
            puesto: emp.puesto,
            horaEntradaProgramada: infoRegimenDia.horaEntrada,
            toleranciaMinutos: infoRegimenDia.toleranciaMinutos,
            origenHorario: horarioEfectivo.origen,
            nombreHorario: horarioEfectivo.nombreHorario,
            enViajeAutorizado: empleadosEnViajeIds.has(emp.id),
          });
        }
      }
    }
  }

  // Ordenamientos claros para la visualización en tablas
  sinChecarHoy.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, "es"));
  presentesEnTaller.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, "es"));
  enDescanso.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, "es"));
  horasExtrasHoy.sort((a, b) => b.minutosExtra - a.minutosExtra);
  retardosHoy.sort((a, b) => b.minutosRetardo - a.minutosRetardo);

  const totalEntradas = entradasATiempo + retardosHoy.length;
  const tasaPuntualidad =
    totalEntradas > 0 ? Math.round((entradasATiempo / totalEntradas) * 100) : 100;

  return {
    detalleTarjetas: {
      sinChecarHoy,
      presentesEnTaller,
      enDescanso,
      horasExtrasHoy,
      retardosHoy,
    },
    conteos: {
      totalActivos: empleadosActivos.length,
      presentesHoy: presentesEnTaller.length,
      laborandoEnSedeHoy: Math.max(0, presentesEnTaller.length - enDescanso.length),
      enDescansoHoy: enDescanso.length,
      salieronHoy,
      sinChecarHoy: sinChecarHoy.length,
      enViajeHoy,
      entradasATiempo,
      retardosHoy: retardosHoy.length,
      tasaPuntualidad,
      horasOrdinariasHoy: parseFloat(horasOrdinariasHoyTotal.toFixed(2)),
      horasExtraHoy: parseFloat(horasExtraHoyTotal.toFixed(2)),
      empleadosConHorasExtrasHoy: horasExtrasHoy.length,
    },
  };
}
