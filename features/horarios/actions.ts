"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database.types";
import type { HorarioIndividualEmpleado } from "@/lib/horarios/resolver-horario";
import {
  guardarHorarioIndividualSchema,
  cambiarEstadoHorarioSchema,
  type GuardarHorarioIndividualInput,
} from "@/lib/validaciones/horarios-empleados.schema";

function esErrorTablaNoAplicada(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = (err.code || "").toUpperCase();
  const msg = (err.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("horarios_empleados") &&
      (msg.includes("does not exist") || msg.includes("could not find the table"))
  );
}

async function verificarAdminActivo(): Promise<
  | { ok: true; userId: string; nombreCompleto: string }
  | { ok: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { ok: false, error: "Sesión no válida o expirada." };
  }

  const { data: perfil, error } = await supabase
    .from("perfiles")
    .select("rol, activo, nombre, apellidos")
    .eq("id", user.id)
    .single();

  if (error || !perfil?.activo || perfil.rol !== "ADMINISTRADOR") {
    return {
      ok: false,
      error: "Solo un administrador activo autorizado puede gestionar horarios individuales.",
    };
  }

  return {
    ok: true,
    userId: user.id,
    nombreCompleto: `${perfil.nombre} ${perfil.apellidos}`.trim(),
  };
}

/**
 * Consulta los horarios individuales registrados en `public.horarios_empleados`.
 * Si la migración aún no se ha aplicado en la base de datos, devuelve lista vacía
 * con `migracionPendiente: true` sin interrumpir el resto del sistema.
 */
export async function obtenerHorariosIndividuales(empleadoId?: string): Promise<{
  success: boolean;
  horarios: HorarioIndividualEmpleado[];
  migracionPendiente?: boolean;
  error?: string;
}> {
  try {
    const adminClient = createAdminClient();
    let query = adminClient
      .from("horarios_empleados")
      .select("*")
      .order("activo", { ascending: false })
      .order("fecha_inicio_vigencia", { ascending: false });

    if (empleadoId) {
      query = query.eq("empleado_id", empleadoId);
    }

    const { data, error } = await query;

    if (error) {
      if (esErrorTablaNoAplicada(error)) {
        return {
          success: true,
          horarios: [],
          migracionPendiente: true,
        };
      }
      return {
        success: false,
        horarios: [],
        error: error.message || "No se pudieron consultar los horarios individuales.",
      };
    }

    return {
      success: true,
      horarios: (data || []) as HorarioIndividualEmpleado[],
    };
  } catch (err) {
    return {
      success: false,
      horarios: [],
      error: err instanceof Error ? err.message : "Error inesperado al consultar horarios.",
    };
  }
}

/**
 * Crea o actualiza un horario individual para un empleado con validación de administrador,
 * control de vigencia sin traslapes y registro en `registros_auditoria`.
 */
export async function guardarHorarioIndividual(
  input: GuardarHorarioIndividualInput
): Promise<{
  success: boolean;
  horario?: HorarioIndividualEmpleado;
  message?: string;
  error?: string;
}> {
  const adminCheck = await verificarAdminActivo();
  if (!adminCheck.ok) {
    return { success: false, error: adminCheck.error };
  }

  const parsed = guardarHorarioIndividualSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Los datos del horario individual son inválidos.",
    };
  }

  const v = parsed.data;
  const adminClient = createAdminClient();

  try {
    const diasLaboralesUnicos = Array.from(new Set(v.dias_laborales)).sort((a, b) => a - b);
    const diasSegundoUnicos = Array.from(new Set(v.dias_segundo_horario)).sort((a, b) => a - b);
    const diasDescansoUnicos = Array.from(new Set(v.dias_descanso)).sort((a, b) => a - b);

    if (v.id) {
      // Actualización controlada
      const { data: previo, error: errPrev } = await adminClient
        .from("horarios_empleados")
        .select("*")
        .eq("id", v.id)
        .single();

      if (errPrev || !previo) {
        if (esErrorTablaNoAplicada(errPrev)) {
          return {
            success: false,
            error:
              "La tabla de horarios individuales aún no existe en la base de datos. Aplica la migración 20261211000001.",
          };
        }
        return { success: false, error: "No se encontró el horario individual a modificar." };
      }

      const { data: actualizado, error: errUpd } = await adminClient
        .from("horarios_empleados")
        .update({
          nombre: v.nombre,
          hora_entrada: v.hora_entrada,
          hora_salida: v.hora_salida,
          hora_inicio_comida: v.hora_inicio_comida,
          hora_regreso_comida: v.hora_regreso_comida,
          dias_laborales: diasLaboralesUnicos,
          dias_descanso: diasDescansoUnicos,
          dias_segundo_horario: diasSegundoUnicos,
          hora_entrada_segundo_horario:
            diasSegundoUnicos.length > 0 ? v.hora_entrada_segundo_horario : null,
          hora_salida_segundo_horario:
            diasSegundoUnicos.length > 0 ? v.hora_salida_segundo_horario : null,
          tolerancia_segundo_horario_minutos:
            diasSegundoUnicos.length > 0 ? v.tolerancia_segundo_horario_minutos ?? v.tolerancia_entrada_minutos : null,
          tolerancia_entrada_minutos: v.tolerancia_entrada_minutos,
          duracion_jornada_minutos: v.duracion_jornada_minutos,
          minutos_minimos_horas_extra: v.minutos_minimos_horas_extra,
          fecha_inicio_vigencia: v.fecha_inicio_vigencia,
          fecha_fin_vigencia: v.fecha_fin_vigencia,
          activo: v.activo,
          observaciones: v.observaciones,
          actualizado_por_perfil_id: adminCheck.userId,
        })
        .eq("id", v.id)
        .select("*")
        .single();

      if (errUpd || !actualizado) {
        const msg = errUpd?.message || "";
        if (msg.includes("TRASLAPE_VIGENCIA_HORARIO")) {
          return {
            success: false,
            error:
              "Ya existe otro horario individual activo para este empleado cuyo periodo de vigencia se traslapa.",
          };
        }
        return {
          success: false,
          error: msg || "No se pudo actualizar el horario individual.",
        };
      }

      await adminClient.from("registros_auditoria").insert({
        perfil_id: adminCheck.userId,
        accion: "ACTUALIZACION_HORARIO_INDIVIDUAL",
        tabla_afectada: "horarios_empleados",
        registro_afectado_id: actualizado.id,
        valores_previos: previo as unknown as Json,
        valores_nuevos: actualizado as unknown as Json,
      });

      revalidatePath("/empleados");
      revalidatePath("/configuracion");
      revalidatePath("/asistencias");
      revalidatePath("/analytics");
      revalidatePath("/reportes");
      revalidatePath("/dashboard");

      return {
        success: true,
        horario: actualizado as HorarioIndividualEmpleado,
        message: "Horario individual actualizado correctamente.",
      };
    }

    // Alta nueva
    const { data: creado, error: errIns } = await adminClient
      .from("horarios_empleados")
      .insert({
        empleado_id: v.empleado_id,
        nombre: v.nombre,
        hora_entrada: v.hora_entrada,
        hora_salida: v.hora_salida,
        hora_inicio_comida: v.hora_inicio_comida,
        hora_regreso_comida: v.hora_regreso_comida,
        dias_laborales: diasLaboralesUnicos,
        dias_descanso: diasDescansoUnicos,
        dias_segundo_horario: diasSegundoUnicos,
        hora_entrada_segundo_horario:
          diasSegundoUnicos.length > 0 ? v.hora_entrada_segundo_horario : null,
        hora_salida_segundo_horario:
          diasSegundoUnicos.length > 0 ? v.hora_salida_segundo_horario : null,
        tolerancia_segundo_horario_minutos:
          diasSegundoUnicos.length > 0 ? v.tolerancia_segundo_horario_minutos ?? v.tolerancia_entrada_minutos : null,
        tolerancia_entrada_minutos: v.tolerancia_entrada_minutos,
        duracion_jornada_minutos: v.duracion_jornada_minutos,
        minutos_minimos_horas_extra: v.minutos_minimos_horas_extra,
        fecha_inicio_vigencia: v.fecha_inicio_vigencia,
        fecha_fin_vigencia: v.fecha_fin_vigencia,
        activo: v.activo,
        observaciones: v.observaciones,
        creado_por_perfil_id: adminCheck.userId,
      })
      .select("*")
      .single();

    if (errIns || !creado) {
      if (esErrorTablaNoAplicada(errIns)) {
        return {
          success: false,
          error:
            "La tabla de horarios individuales aún no existe en la base de datos. Aplica la migración 20261211000001.",
        };
      }
      const msg = errIns?.message || "";
      if (msg.includes("TRASLAPE_VIGENCIA_HORARIO")) {
        return {
          success: false,
          error:
            "Ya existe otro horario individual activo para este empleado cuyo periodo de vigencia se traslapa.",
        };
      }
      return {
        success: false,
        error: msg || "No se pudo crear el horario individual.",
      };
    }

    await adminClient.from("registros_auditoria").insert({
      perfil_id: adminCheck.userId,
      accion: "ALTA_HORARIO_INDIVIDUAL",
      tabla_afectada: "horarios_empleados",
      registro_afectado_id: creado.id,
      valores_previos: null,
      valores_nuevos: creado as unknown as Json,
    });

    revalidatePath("/empleados");
    revalidatePath("/configuracion");
    revalidatePath("/asistencias");
    revalidatePath("/analytics");
    revalidatePath("/reportes");
    revalidatePath("/dashboard");

    return {
      success: true,
      horario: creado as HorarioIndividualEmpleado,
      message: "Horario individual asignado correctamente.",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error inesperado al guardar horario individual.",
    };
  }
}

/**
 * Activa o desactiva una asignación de horario individual sin eliminar su historial.
 */
export async function cambiarEstadoHorarioIndividual(input: {
  id: string;
  activo: boolean;
}): Promise<{
  success: boolean;
  horario?: HorarioIndividualEmpleado;
  message?: string;
  error?: string;
}> {
  const adminCheck = await verificarAdminActivo();
  if (!adminCheck.ok) {
    return { success: false, error: adminCheck.error };
  }

  const parsed = cambiarEstadoHorarioSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Parámetros inválidos.",
    };
  }

  const adminClient = createAdminClient();
  try {
    const { data: previo, error: errPrev } = await adminClient
      .from("horarios_empleados")
      .select("*")
      .eq("id", parsed.data.id)
      .single();

    if (errPrev || !previo) {
      return { success: false, error: "No se encontró el horario individual indicado." };
    }

    const { data: actualizado, error: errUpd } = await adminClient
      .from("horarios_empleados")
      .update({
        activo: parsed.data.activo,
        actualizado_por_perfil_id: adminCheck.userId,
      })
      .eq("id", parsed.data.id)
      .select("*")
      .single();

    if (errUpd || !actualizado) {
      const msg = errUpd?.message || "";
      if (msg.includes("TRASLAPE_VIGENCIA_HORARIO")) {
        return {
          success: false,
          error:
            "No se puede reactivar este horario porque se traslapa con otro horario individual activo del empleado.",
        };
      }
      return { success: false, error: msg || "No se pudo cambiar el estado del horario." };
    }

    await adminClient.from("registros_auditoria").insert({
      perfil_id: adminCheck.userId,
      accion: parsed.data.activo
        ? "ACTIVACION_HORARIO_INDIVIDUAL"
        : "DESACTIVACION_HORARIO_INDIVIDUAL",
      tabla_afectada: "horarios_empleados",
      registro_afectado_id: actualizado.id,
      valores_previos: previo as unknown as Json,
      valores_nuevos: actualizado as unknown as Json,
    });

    revalidatePath("/empleados");
    revalidatePath("/configuracion");
    revalidatePath("/asistencias");
    revalidatePath("/analytics");
    revalidatePath("/reportes");
    revalidatePath("/dashboard");

    return {
      success: true,
      horario: actualizado as HorarioIndividualEmpleado,
      message: parsed.data.activo
        ? "Horario individual activado."
        : "Horario individual desactivado (el empleado usará el horario general si no tiene otro vigente).",
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Error inesperado al cambiar estado del horario.",
    };
  }
}
