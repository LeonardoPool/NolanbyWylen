"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database, Json } from "@/types/database.types";
import {
  procesarJornadaDiaria,
  consolidarPeriodoLFT,
  convertirHoraAMinutos,
  evaluarConfiguracionPorDiaSemana,
  type EventoAsistenciaSimple,
  type JornadaDiariaCalculada,
  type ResumenSemanalLFT,
} from "@/lib/lft/calculo-horas";
import {
  obtenerFechaHoyMerida,
  obtenerRangoFechasMeridaEnUtc,
  convertirFechaHoraMeridaAUtc,
  compararFechasCalendario,
  obtenerMinutosDelDiaMerida,
} from "@/lib/utils/fechas-laborales";
import { obtenerHorarioLaboralConfig } from "@/features/configuracion/actions";
import { obtenerHorariosIndividuales } from "@/features/horarios/actions";
import {
  indexarHorariosPorEmpleado,
  resolverHorarioEfectivoEmpleado,
} from "@/lib/horarios/resolver-horario";
import { extraerMetadatosOrigenAsistencia } from "@/lib/asistencias/origen-marcaje";
import { registrarSalidaManualJornadaSchema } from "@/lib/validaciones/horarios-empleados.schema";

export type { ResumenSemanalLFT };

export type AsistenciaRow = Database["public"]["Tables"]["asistencias"]["Row"];
export type EmpleadoRow = Database["public"]["Tables"]["empleados"]["Row"];

export interface JornadaEmpleadoCompleta extends JornadaDiariaCalculada {
  empleado: {
    id: string;
    numero_empleado: string;
    nombre: string;
    apellidos: string;
    puesto: string;
  };
}

export interface RespuestaAsistenciasPeriodo {
  success: boolean;
  jornadas: JornadaEmpleadoCompleta[];
  resumen: ResumenSemanalLFT;
  error?: string;
}

/**
 * Consulta y calcula las jornadas de asistencia agrupadas por día y trabajador
 * conforme a la normativa laboral (LFT).
 */
export async function obtenerAsistenciasPeriodo(filtros: {
  fechaInicio: string; // YYYY-MM-DD
  fechaFin: string; // YYYY-MM-DD
  empleadoId?: string;
}): Promise<RespuestaAsistenciasPeriodo> {
  const { fechaInicio, fechaFin, empleadoId } = filtros;
  const adminClient = createAdminClient();

  try {
    const { inicioUtc, finExclusivoUtc } = obtenerRangoFechasMeridaEnUtc(fechaInicio, fechaFin);
    let query = adminClient
      .from("asistencias")
      .select(`
        id,
        empleado_id,
        fecha_hora,
        tipo_evento_original,
        metodo_registro,
        metadatos_origen,
        justificacion,
        empleados (
          id,
          numero_empleado,
          nombre,
          apellidos,
          puesto,
          activo
        )
      `)
      .gte("fecha_hora", inicioUtc)
      .lt("fecha_hora", finExclusivoUtc)
      .neq("estado", "ANULADA")
      .order("fecha_hora", { ascending: true });

    if (empleadoId && empleadoId !== "todos") {
      query = query.eq("empleado_id", empleadoId);
    }

    const { data: asistenciasRaw, error } = await query;

    if (error || !asistenciasRaw) {
      return {
        success: false,
        jornadas: [],
        resumen: {
          horasEfectivasTotales: 0,
          horasOrdinariasTotales: 0,
          horasExtraDoblesTotales: 0,
          horasExtraTriplesTotales: 0,
          totalRetardos: 0,
          diasLaborados: 0,
        },
        error: error?.message || "No se pudieron obtener las asistencias.",
      };
    }

    // Agrupar eventos por: `${empleado_id}_${YYYY-MM-DD}`
    const agrupado = new Map<
      string,
      {
        empleado: {
          id: string;
          numero_empleado: string;
          nombre: string;
          apellidos: string;
          puesto: string;
        };
        fechaStr: string;
        eventos: EventoAsistenciaSimple[];
      }
    >();

    for (const raw of asistenciasRaw as any[]) {
      const emp = raw.empleados;
      if (!emp) continue;

      // Conversión estricta a fecha calendario America/Merida (UTC-6)
      const fechaDia = obtenerFechaHoyMerida(raw.fecha_hora);
      const key = `${raw.empleado_id}_${fechaDia}`;

      if (!agrupado.has(key)) {
        agrupado.set(key, {
          empleado: {
            id: emp.id,
            numero_empleado: emp.numero_empleado,
            nombre: emp.nombre,
            apellidos: emp.apellidos,
            puesto: emp.puesto,
          },
          fechaStr: fechaDia,
          eventos: [],
        });
      }

      const metaOrigen = extraerMetadatosOrigenAsistencia(raw.metadatos_origen, raw.justificacion);
      agrupado.get(key)!.eventos.push({
        tipoEvento: raw.tipo_evento_original,
        fechaHora: raw.fecha_hora,
        metodoRegistro: raw.metodo_registro,
        ...metaOrigen,
      });
    }

    // Consultar configuración dinámica del horario general y horarios individuales vigentes
    const [horarioConfig, horariosIndRes] = await Promise.all([
      obtenerHorarioLaboralConfig(),
      obtenerHorariosIndividuales(empleadoId && empleadoId !== "todos" ? empleadoId : undefined),
    ]);
    const mapaHorariosInd = indexarHorariosPorEmpleado(horariosIndRes.horarios);
    const hoyStr = obtenerFechaHoyMerida();

    // Procesar jornadas diarias con cálculo LFT resolviendo el horario efectivo por empleado y fecha
    const jornadasSinConsolidar: JornadaEmpleadoCompleta[] = [];
    agrupado.forEach(({ empleado, fechaStr, eventos }) => {
      const horarioResuelto = resolverHorarioEfectivoEmpleado({
        empleadoId: empleado.id,
        fecha: fechaStr,
        horariosIndividuales: mapaHorariosInd.get(empleado.id) || [],
        horarioGeneral: horarioConfig,
      });
      const jornadaCalculada = procesarJornadaDiaria(
        eventos,
        fechaStr,
        horarioResuelto.config,
        hoyStr
      );
      jornadasSinConsolidar.push({
        ...jornadaCalculada,
        origenHorario: horarioResuelto.origen,
        nombreHorario: horarioResuelto.nombreHorario,
        empleado,
      });
    });

    // Consolidar horas extras dobles/triples respetando el tope de 9h semanales
    const { jornadasAjustadas, resumen } = consolidarPeriodoLFT(jornadasSinConsolidar);

    // Contabilizar empleados únicos involucrados en retardos
    const idsConRetardo = new Set<string>();
    jornadasAjustadas.forEach((j) => {
      const jComp = j as JornadaEmpleadoCompleta;
      if (jComp.esRetardo && jComp.empleado?.id) {
        idsConRetardo.add(jComp.empleado.id);
      }
    });
    resumen.empleadosConRetardo = idsConRetardo.size;

    // Calcular inasistencias reales:
    // Días laborables programados pasados (<= hoy) donde un empleado activo NO registró asistencia
    // y tampoco tiene vacaciones, permiso o incapacidad autorizada (respetando horario individual).
    const fechaLimiteInasistencia = fechaFin < hoyStr ? fechaFin : hoyStr;

    // Obtener catálogo de empleados activos para el cálculo de inasistencias
    let empleadosParaInasistenciasQuery = adminClient
      .from("empleados")
      .select("id, nombre, apellidos, fecha_ingreso")
      .eq("activo", true);

    if (empleadoId && empleadoId !== "todos") {
      empleadosParaInasistenciasQuery = empleadosParaInasistenciasQuery.eq("id", empleadoId);
    }

    const { data: empleadosActivos } = await empleadosParaInasistenciasQuery;

    // Consultar incidencias aprobadas (vacaciones, permisos, incapacidades, faltas justificadas)
    const { data: incidenciasAprobadas } = await adminClient
      .from("incidencias_empleado")
      .select("empleado_id, fecha_inicio, fecha_fin, tipo")
      .eq("estado", "APROBADA")
      .lte("fecha_inicio", fechaFin)
      .gte("fecha_fin", fechaInicio);

    const mapaIncidenciasEmpleadoDia = new Set<string>();
    if (incidenciasAprobadas) {
      for (const inc of incidenciasAprobadas) {
        let cur = new Date(`${inc.fecha_inicio}T12:00:00.000Z`);
        const finDate = new Date(`${inc.fecha_fin}T12:00:00.000Z`);
        while (cur <= finDate) {
          const dStr = cur.toISOString().slice(0, 10);
          mapaIncidenciasEmpleadoDia.add(`${inc.empleado_id}_${dStr}`);
          cur.setUTCDate(cur.getUTCDate() + 1);
        }
      }
    }

    let totalInasistencias = 0;
    if (empleadosActivos && fechaInicio <= fechaLimiteInasistencia) {
      // Iterar fechas desde fechaInicio hasta fechaLimiteInasistencia
      let fCur = new Date(`${fechaInicio}T12:00:00.000Z`);
      const fFin = new Date(`${fechaLimiteInasistencia}T12:00:00.000Z`);

      while (fCur <= fFin) {
        const fStr = fCur.toISOString().slice(0, 10);
        const diaSem = fCur.getUTCDay();

        for (const emp of empleadosActivos) {
          // Verificar si el empleado ya había ingresado
          if (emp.fecha_ingreso && emp.fecha_ingreso > fStr) {
            continue;
          }
          const horarioEmpDia = resolverHorarioEfectivoEmpleado({
            empleadoId: emp.id,
            fecha: fStr,
            horariosIndividuales: mapaHorariosInd.get(emp.id) || [],
            horarioGeneral: horarioConfig,
          });
          if (!horarioEmpDia.config) continue;

          const infoDia = evaluarConfiguracionPorDiaSemana(diaSem, horarioEmpDia.config);
          if (infoDia.esDescanso) continue;

          const claveDia = `${emp.id}_${fStr}`;
          const tieneMarcaje = agrupado.has(claveDia);
          const tieneJustificacion = mapaIncidenciasEmpleadoDia.has(claveDia);

          if (!tieneMarcaje && !tieneJustificacion) {
            totalInasistencias += 1;
          }
        }
        fCur.setUTCDate(fCur.getUTCDate() + 1);
      }
    }

    resumen.totalInasistencias = totalInasistencias;

    // Ordenar de más reciente a más antiguo
    const jornadasFinales = (jornadasAjustadas as JornadaEmpleadoCompleta[]).sort(
      (a, b) => new Date(b.fecha).getTime() - new Date(a.fecha).getTime()
    );

    return {
      success: true,
      jornadas: jornadasFinales,
      resumen,
    };
  } catch (err) {
    return {
      success: false,
      jornadas: [],
      resumen: {
        horasEfectivasTotales: 0,
        horasOrdinariasTotales: 0,
        horasExtraDoblesTotales: 0,
        horasExtraTriplesTotales: 0,
        totalRetardos: 0,
        diasLaborados: 0,
      },
      error: err instanceof Error ? err.message : "Error al procesar asistencias.",
    };
  }
}

/**
 * Registra un marcaje manual o justificación administrativa.
 * Exige motivo obligatorio para cumplir con el pilar de Trazabilidad LFT.
 */
export async function registrarMarcajeManual(formData: FormData): Promise<{
  success: boolean;
  message?: string;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Sesión no válida o expirada." };
  }

  // Validar rol administrador
  const { data: perfil } = await supabase
    .from("perfiles")
    .select("rol, nombre, apellidos")
    .eq("id", user.id)
    .single();

  if (perfil?.rol !== "ADMINISTRADOR") {
    return {
      success: false,
      error: "Solo un administrador autorizado puede realizar marcajes manuales.",
    };
  }

  const empleado_id = String(formData.get("empleado_id") || "").trim();
  const fecha = String(formData.get("fecha") || "").trim(); // YYYY-MM-DD
  const hora = String(formData.get("hora") || "").trim(); // HH:mm
  const tipo_evento = String(formData.get("tipo_evento") || "").trim();
  const motivo_ajuste = String(formData.get("motivo_ajuste") || "").trim();

  if (!empleado_id || !fecha || !hora || !tipo_evento) {
    return { success: false, error: "Todos los campos de fecha, hora y tipo de evento son obligatorios." };
  }

  // Validar formato estricto de fecha YYYY-MM-DD y hora HH:mm
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(hora)) {
    return { success: false, error: "Formato de fecha u hora inválido (se espera YYYY-MM-DD y HH:mm en horario de Mérida)." };
  }

  // Validar que no sea fecha futura en America/Merida
  const hoyMerida = obtenerFechaHoyMerida();
  if (compararFechasCalendario(fecha, hoyMerida) > 0) {
    return { success: false, error: "No es posible registrar marcajes con fechas futuras a la fecha actual de Mérida." };
  }

  // Si la fecha es el día de hoy, validar que la hora no sea posterior a la hora actual de Mérida
  if (fecha === hoyMerida) {
    const minutosMarcaje = convertirHoraAMinutos(hora);
    const minutosActualesMerida = obtenerMinutosDelDiaMerida(new Date());
    if (minutosMarcaje > minutosActualesMerida) {
      return {
        success: false,
        error: "No es posible registrar un marcaje para una hora posterior a la hora actual en Mérida, Yucatán.",
      };
    }
  }

  // Trazabilidad LFT: El motivo es estrictamente obligatorio
  if (!motivo_ajuste || motivo_ajuste.length < 5) {
    return {
      success: false,
      error: "La normativa laboral exige ingresar un motivo justificado para cualquier corrección manual (mínimo 5 caracteres).",
    };
  }

  const fechaHoraStr = convertirFechaHoraMeridaAUtc(fecha, hora);
  const adminClient = createAdminClient();

  try {
    // Generar hash de inmutabilidad
    const hashString = `${empleado_id}:${tipo_evento}:${fechaHoraStr}:MANUAL`;
    const hashEvento = crypto.createHash("sha256").update(hashString).digest("hex");

    const metadatos = {
      origen: "ADMINISTRATIVO_MANUAL",
      motivo_ajuste,
      autor_id: user.id,
      autor_nombre: `${perfil.nombre} ${perfil.apellidos}`.trim(),
      fecha_ajuste: new Date().toISOString(),
    };

    const { data: nuevaAsistencia, error: insertError } = await adminClient
      .from("asistencias")
      .insert({
        empleado_id,
        fecha_hora: fechaHoraStr,
        tipo_evento_original: tipo_evento as any,
        metodo_registro: "MANUAL",
        justificacion: motivo_ajuste,
        metadatos_origen: metadatos as unknown as Json,
        hash_evento: hashEvento,
        estado: "REGISTRADA",
      })
      .select("*")
      .single();

    if (insertError) {
      return {
        success: false,
        error: insertError.message || "No se pudo guardar el marcaje manual en la base de datos.",
      };
    }

    // Auditoría estricta
    await adminClient.from("registros_auditoria").insert({
      perfil_id: user.id,
      accion: "AJUSTE_ASISTENCIA_MANUAL",
      tabla_afectada: "asistencias",
      registro_afectado_id: nuevaAsistencia.id,
      valores_previos: null,
      valores_nuevos: {
        empleado_id,
        tipo_evento,
        fecha_hora: fechaHoraStr,
        motivo_ajuste,
        autor: perfil.nombre,
      } as unknown as Json,
    });

    revalidatePath("/asistencias");
    revalidatePath("/analytics");
    revalidatePath("/dashboard");
    revalidatePath("/reportes");

    return {
      success: true,
      message: "Marcaje manual registrado correctamente con trazabilidad de auditoría.",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error inesperado al registrar el marcaje.",
    };
  }
}

/**
 * Devuelve el contexto administrativo y reloj oficial del servidor en America/Merida
 * para controlar la visibilidad segura de acciones administrativas en /asistencias.
 */
export async function obtenerContextoAdminAsistencias(): Promise<{
  esAdmin: boolean;
  hoyMerida: string;
  minutosActualesMerida: number;
}> {
  const ahora = new Date();
  const hoyMerida = obtenerFechaHoyMerida(ahora);
  const minutosActualesMerida = obtenerMinutosDelDiaMerida(ahora);

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return { esAdmin: false, hoyMerida, minutosActualesMerida };
    }

    const { data: perfil } = await supabase
      .from("perfiles")
      .select("rol, activo")
      .eq("id", user.id)
      .single();

    return {
      esAdmin: Boolean(perfil?.activo && perfil.rol === "ADMINISTRADOR"),
      hoyMerida,
      minutosActualesMerida,
    };
  } catch {
    return { esAdmin: false, hoyMerida, minutosActualesMerida };
  }
}

/**
 * Registra la salida manual de una jornada abierta a partir de las 18:30 (America/Merida)
 * utilizando la hora oficial del servidor y bloqueo atómico en PostgreSQL para impedir
 * duplicidades o cierres simultáneos por dos administradores.
 */
export async function registrarSalidaManualJornada(params: {
  empleadoId: string;
  fecha: string;
  motivo?: string;
}): Promise<{
  success: boolean;
  asistenciaId?: string;
  fechaHora?: string;
  message?: string;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { success: false, error: "Sesión no válida o expirada." };
  }

  const { data: perfil, error: perfilErr } = await supabase
    .from("perfiles")
    .select("rol, activo")
    .eq("id", user.id)
    .single();

  if (perfilErr || !perfil?.activo || perfil.rol !== "ADMINISTRADOR") {
    return {
      success: false,
      error: "Solo un administrador activo autorizado puede registrar salidas manuales.",
    };
  }

  const parsed = registrarSalidaManualJornadaSchema.safeParse(params);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Datos inválidos para registrar salida.",
    };
  }

  // Validación previa en servidor (reforzada atómicamente en PostgreSQL por la RPC)
  const ahora = new Date();
  const hoyMerida = obtenerFechaHoyMerida(ahora);
  const minutosActuales = obtenerMinutosDelDiaMerida(ahora);

  if (parsed.data.fecha !== hoyMerida) {
    return {
      success: false,
      error: "Esta acción rápida aplica únicamente a jornadas abiertas del día actual.",
    };
  }

  if (minutosActuales < 18 * 60 + 30) {
    return {
      success: false,
      error: "El registro rápido de salida manual está habilitado a partir de las 6:30 p. m. (hora de Mérida).",
    };
  }

  const adminClient = createAdminClient();
  try {
    const { data, error } = await adminClient.rpc("registrar_salida_manual_jornada", {
      p_empleado_id: parsed.data.empleadoId,
      p_fecha_merida: parsed.data.fecha,
      p_perfil_admin_id: user.id,
      p_motivo:
        parsed.data.motivo ||
        "Cierre manual administrativo de jornada abierta (posterior a 18:30)",
    });

    if (error) {
      const code = (error.code || "").toUpperCase();
      const msg = error.message || "";
      if (
        code === "PGRST202" ||
        code === "42883" ||
        msg.toLowerCase().includes("could not find the function")
      ) {
        return {
          success: false,
          error:
            "La función de cierre manual aún no está aplicada en Supabase. Aplica la migración 20261211000001.",
        };
      }
      if (msg.includes("SALIDA_YA_REGISTRADA")) {
        return {
          success: false,
          error: "Esta jornada ya cuenta con una salida final registrada.",
        };
      }
      if (msg.includes("SIN_ENTRADA_VALIDA")) {
        return {
          success: false,
          error: "No existe una entrada válida para el empleado en esta fecha.",
        };
      }
      if (msg.includes("HORA_NO_ALCANZADA")) {
        return {
          success: false,
          error: "El registro rápido de salida solo está habilitado a partir de las 6:30 p. m.",
        };
      }
      return {
        success: false,
        error: msg || "No se pudo registrar la salida manual.",
      };
    }

    const row = Array.isArray(data) ? data[0] : data;

    revalidatePath("/asistencias");
    revalidatePath("/analytics");
    revalidatePath("/dashboard");
    revalidatePath("/reportes");

    return {
      success: true,
      asistenciaId: row?.asistencia_id,
      fechaHora: row?.fecha_hora,
      message: "Salida manual registrada correctamente con hora oficial del servidor.",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error inesperado al registrar la salida.",
    };
  }
}
