"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  crearVinculacionBiometricaSchema,
  desactivarVinculacionBiometricaSchema,
  reemplazarVinculacionBiometricaSchema,
  type CrearVinculacionBiometricaInput,
  type DesactivarVinculacionBiometricaInput,
  type ReemplazarVinculacionBiometricaInput,
} from "@/lib/validaciones/vinculaciones-biometricas.schema";
import type { Database } from "@/types/database.types";

export type RolUsuario = Database["public"]["Tables"]["perfiles"]["Row"]["rol"];

export interface DispositivoResumen {
  id: string;
  identificador_serie: string;
  nombre: string;
  modelo: string;
  ubicacion: string | null;
  zona_horaria: string;
  activo: boolean;
  fecha_inicio_operacion_utc: string | null;
  ultimo_contacto: string | null;
}

export interface EmpleadoResumenVinculacion {
  id: string;
  numero_empleado: string;
  nombre: string;
  apellidos: string;
  puesto: string;
  activo: boolean;
  permite_checado_web: boolean;
}

export interface VinculacionBiometricaDetalle {
  id: string;
  empleado_id: string;
  dispositivo_id: string;
  codigo_biometrico: string;
  activo: boolean;
  fecha_vinculacion: string;
  fecha_desactivacion: string | null;
  creado_por_perfil_id: string;
  creado_por_nombre: string | null;
  desactivado_por_perfil_id: string | null;
  desactivado_por_nombre: string | null;
  motivo_baja: string | null;
  reemplazada_por_id: string | null;
  observaciones: string | null;
  created_at: string;
  updated_at: string;
  empleado: {
    id: string;
    numero_empleado: string;
    nombre: string;
    apellidos: string;
    puesto: string;
    activo: boolean;
  } | null;
  dispositivo: {
    id: string;
    identificador_serie: string;
    nombre: string;
    modelo: string;
    activo: boolean;
  } | null;
}

export interface EstadoModuloDispositivos {
  autorizado: boolean;
  rol: RolUsuario;
  migracionPendiente: boolean;
  dispositivos: DispositivoResumen[];
  empleados: EmpleadoResumenVinculacion[];
  vinculaciones: VinculacionBiometricaDetalle[];
  error?: string;
}

export interface VinculacionActionResult {
  success: boolean;
  message?: string;
  error?: string;
  vinculacionId?: string;
  vinculacionAnteriorId?: string;
}

interface AdminAuthCheck {
  ok: true;
  userId: string;
}

interface AdminAuthError {
  ok: false;
  error: string;
}

/**
 * Verifica en el servidor que la sesión pertenezca a un usuario activo con rol ADMINISTRADOR.
 * Obligatoria antes de cualquier operación con `createAdminClient()` (service_role omite RLS).
 */
async function verificarAdministrador(): Promise<AdminAuthCheck | AdminAuthError> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { ok: false, error: "Sesión no válida o expirada. Inicia sesión nuevamente." };
  }

  const { data: perfil, error: perfilError } = await supabase
    .from("perfiles")
    .select("rol, activo")
    .eq("id", user.id)
    .single();

  if (perfilError || !perfil || !perfil.activo) {
    return { ok: false, error: "Tu perfil de usuario no se encuentra activo." };
  }

  if (perfil.rol !== "ADMINISTRADOR") {
    return {
      ok: false,
      error: "Solo un usuario con rol ADMINISTRADOR puede gestionar dispositivos y vinculaciones biométricas.",
    };
  }

  return { ok: true, userId: user.id };
}

function esErrorMigracionPendiente(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "PGRST202" ||
    code === "42883" ||
    (msg.includes("vinculaciones_biometricas") && msg.includes("does not exist")) ||
    (msg.includes("reemplazar_vinculacion_biometrica") && msg.includes("does not exist")) ||
    msg.includes("could not find the table") ||
    msg.includes("could not find the function")
  );
}

function mapearErrorVinculacionPostgres(error: { code?: string; message?: string }): string {
  const code = error.code ?? "";
  const msg = error.message ?? "";

  if (code === "23505") {
    if (msg.includes("uq_vb_dispositivo_codigo_activo")) {
      return "Ese PIN físico ya está asignado a otro empleado activo en el mismo dispositivo.";
    }
    if (msg.includes("uq_vb_empleado_dispositivo_activo")) {
      return "Ese empleado ya cuenta con una vinculación activa en el dispositivo seleccionado. Usa la opción de reemplazo si deseas cambiar su PIN.";
    }
    if (msg.includes("uq_vb_reemplazada_por")) {
      return "Conflicto de integridad en la cadena de reemplazo: la vinculación sustituta ya fue referenciada.";
    }
    return "Ya existe una vinculación activa en conflicto para ese dispositivo, empleado o PIN.";
  }

  if (code === "23514") {
    if (msg.includes("chk_vb_codigo_formato")) {
      return "El PIN físico no es válido: no debe tener espacios ni usar prefijos sintéticos EMP_ o FACE_.";
    }
    if (msg.includes("chk_vb_estado_coherencia")) {
      return "Los datos de baja de la vinculación están incompletos (se requiere motivo de al menos 5 caracteres).";
    }
    return "La operación incumple las reglas de integridad de vinculaciones biométricas.";
  }

  if (msg.includes("REEMPLAZO_SIN_CAMBIOS")) {
    return "La vinculación sustituta es idéntica a la vinculación actual.";
  }
  if (msg.includes("VINCULACION_YA_INACTIVA")) {
    return "La vinculación seleccionada ya fue desactivada anteriormente.";
  }
  if (msg.includes("EMPLEADO_INACTIVO_O_INEXISTENTE")) {
    return "El empleado seleccionado no existe o no se encuentra activo.";
  }
  if (msg.includes("DISPOSITIVO_INACTIVO_O_INEXISTENTE")) {
    return "El dispositivo seleccionado no existe o no se encuentra activo.";
  }
  if (msg.includes("PERMISO_DENEGADO")) {
    return "Permisos administrativos insuficientes para ejecutar esta operación.";
  }
  if (msg.includes("MOTIVO_OBLIGATORIO")) {
    return "El motivo de baja debe tener al menos 5 caracteres.";
  }
  if (msg.includes("CODIGO_BIOMETRICO_INVALIDO")) {
    return "El PIN físico proporcionado no cumple con el formato literal permitido (máximo 50 caracteres).";
  }

  if (esErrorMigracionPendiente(error)) {
    return "La migración de vinculaciones biométricas (tabla o RPC) aún no ha sido aplicada en Supabase.";
  }

  return "No se pudo completar la operación sobre vinculaciones biométricas. Intenta de nuevo.";
}

/**
 * Carga dispositivos (sin `token_hash`), empleados (solo columnas operativas necesarias)
 * y vinculaciones biométricas (activas + historial) exclusivamente para ADMINISTRADOR.
 */
export async function obtenerEstadoModuloDispositivos(): Promise<EstadoModuloDispositivos> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      autorizado: false,
      rol: "SUPERVISOR",
      migracionPendiente: false,
      dispositivos: [],
      empleados: [],
      vinculaciones: [],
      error: "Sesión no válida o expirada.",
    };
  }

  const { data: perfil, error: perfilError } = await supabase
    .from("perfiles")
    .select("rol, activo")
    .eq("id", user.id)
    .single();

  if (perfilError) {
    return {
      autorizado: false,
      rol: "SUPERVISOR",
      migracionPendiente: false,
      dispositivos: [],
      empleados: [],
      vinculaciones: [],
      error: "No se pudo verificar el perfil administrativo del usuario.",
    };
  }

  const rol: RolUsuario = perfil?.rol ?? "SUPERVISOR";
  if (!perfil || !perfil.activo || rol !== "ADMINISTRADOR") {
    return {
      autorizado: false,
      rol,
      migracionPendiente: false,
      dispositivos: [],
      empleados: [],
      vinculaciones: [],
    };
  }

  const adminClient = createAdminClient();

  const [dispRes, empRes, perfilesRes, vincRes] = await Promise.all([
    adminClient
      .from("dispositivos")
      .select(
        "id, identificador_serie, nombre, modelo, ubicacion, zona_horaria, activo, fecha_inicio_operacion_utc, ultimo_contacto"
      )
      .order("activo", { ascending: false })
      .order("nombre", { ascending: true }),
    adminClient
      .from("empleados")
      .select("id, numero_empleado, nombre, apellidos, puesto, activo, permite_checado_web")
      .order("activo", { ascending: false })
      .order("numero_empleado", { ascending: true }),
    adminClient.from("perfiles").select("id, nombre, apellidos"),
    adminClient
      .from("vinculaciones_biometricas")
      .select(
        "id, empleado_id, dispositivo_id, codigo_biometrico, activo, fecha_vinculacion, fecha_desactivacion, creado_por_perfil_id, desactivado_por_perfil_id, motivo_baja, reemplazada_por_id, observaciones, created_at, updated_at"
      )
      .order("activo", { ascending: false })
      .order("fecha_vinculacion", { ascending: false }),
  ]);

  const erroresCarga: string[] = [];
  if (dispRes.error) {
    erroresCarga.push("dispositivos biométricos");
  }
  if (empRes.error) {
    erroresCarga.push("catálogo de empleados");
  }
  if (perfilesRes.error) {
    erroresCarga.push("perfiles administrativos");
  }

  const migracionPendiente = Boolean(vincRes.error && esErrorMigracionPendiente(vincRes.error));
  if (vincRes.error && !migracionPendiente) {
    erroresCarga.push("vinculaciones biométricas");
  }

  if (erroresCarga.length > 0) {
    return {
      autorizado: true,
      rol,
      migracionPendiente,
      dispositivos: [],
      empleados: [],
      vinculaciones: [],
      error: `No se pudieron consultar los datos de: ${erroresCarga.join(", ")}. Recarga la página o verifica la conexión con Supabase.`,
    };
  }

  const dispositivos: DispositivoResumen[] = dispRes.data ?? [];
  const empleados: EmpleadoResumenVinculacion[] = empRes.data ?? [];

  if (migracionPendiente) {
    return {
      autorizado: true,
      rol,
      migracionPendiente: true,
      dispositivos,
      empleados,
      vinculaciones: [],
    };
  }

  const mapaEmpleados = new Map(empleados.map((e) => [e.id, e]));
  const mapaDispositivos = new Map(dispositivos.map((d) => [d.id, d]));
  const mapaPerfiles = new Map(
    (perfilesRes.data ?? []).map((p) => [p.id, `${p.nombre} ${p.apellidos}`.trim()])
  );

  const vinculaciones: VinculacionBiometricaDetalle[] = (vincRes.data ?? []).map((v) => {
    const emp = mapaEmpleados.get(v.empleado_id) ?? null;
    const disp = mapaDispositivos.get(v.dispositivo_id) ?? null;

    return {
      ...v,
      creado_por_nombre: mapaPerfiles.get(v.creado_por_perfil_id) ?? null,
      desactivado_por_nombre: v.desactivado_por_perfil_id
        ? (mapaPerfiles.get(v.desactivado_por_perfil_id) ?? null)
        : null,
      empleado: emp
        ? {
            id: emp.id,
            numero_empleado: emp.numero_empleado,
            nombre: emp.nombre,
            apellidos: emp.apellidos,
            puesto: emp.puesto,
            activo: emp.activo,
          }
        : null,
      dispositivo: disp
        ? {
            id: disp.id,
            identificador_serie: disp.identificador_serie,
            nombre: disp.nombre,
            modelo: disp.modelo,
            activo: disp.activo,
          }
        : null,
    };
  });

  return {
    autorizado: true,
    rol,
    migracionPendiente: false,
    dispositivos,
    empleados,
    vinculaciones,
  };
}

/**
 * Registra una nueva vinculación biométrica explícita (empleado + dispositivo + PIN literal).
 * Nunca modifica `empleados.codigo_biometrico`, nunca genera PIN automático y exige confirmación física.
 */
export async function crearVinculacionBiometrica(
  input: CrearVinculacionBiometricaInput
): Promise<VinculacionActionResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const parsed = crearVinculacionBiometricaSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Verifica los datos de la vinculación.",
    };
  }

  const { empleadoId, dispositivoId, codigoBiometrico, observaciones } = parsed.data;
  const adminClient = createAdminClient();

  const [empRes, dispRes] = await Promise.all([
    adminClient
      .from("empleados")
      .select("id, numero_empleado, nombre, apellidos, activo")
      .eq("id", empleadoId)
      .maybeSingle(),
    adminClient
      .from("dispositivos")
      .select("id, identificador_serie, nombre, activo")
      .eq("id", dispositivoId)
      .maybeSingle(),
  ]);

  if (empRes.error) {
    return {
      success: false,
      error: "No se pudo consultar el empleado seleccionado. Intenta nuevamente.",
    };
  }
  if (!empRes.data) {
    return { success: false, error: "El empleado seleccionado no existe." };
  }
  if (!empRes.data.activo) {
    return {
      success: false,
      error: "No se puede crear una vinculación activa para un empleado inactivo.",
    };
  }

  if (dispRes.error) {
    return {
      success: false,
      error: "No se pudo consultar el dispositivo seleccionado. Intenta nuevamente.",
    };
  }
  if (!dispRes.data) {
    return { success: false, error: "El dispositivo seleccionado no existe." };
  }
  if (!dispRes.data.activo) {
    return {
      success: false,
      error: "No se puede crear una vinculación en un dispositivo inactivo.",
    };
  }

  // Comprobación previa explícita de conflictos activos (además de índices únicos parciales en BD)
  const [pinConflictoRes, empConflictoRes] = await Promise.all([
    adminClient
      .from("vinculaciones_biometricas")
      .select("id, empleado_id")
      .eq("dispositivo_id", dispositivoId)
      .eq("codigo_biometrico", codigoBiometrico)
      .eq("activo", true)
      .maybeSingle(),
    adminClient
      .from("vinculaciones_biometricas")
      .select("id, codigo_biometrico")
      .eq("empleado_id", empleadoId)
      .eq("dispositivo_id", dispositivoId)
      .eq("activo", true)
      .maybeSingle(),
  ]);

  if (pinConflictoRes.error) {
    return {
      success: false,
      error: mapearErrorVinculacionPostgres(pinConflictoRes.error),
    };
  }
  if (pinConflictoRes.data) {
    return {
      success: false,
      error: `El PIN literal "${codigoBiometrico}" ya está asignado a una vinculación activa en ${dispRes.data.nombre}.`,
    };
  }

  if (empConflictoRes.error) {
    return {
      success: false,
      error: mapearErrorVinculacionPostgres(empConflictoRes.error),
    };
  }
  if (empConflictoRes.data) {
    return {
      success: false,
      error: `El empleado ${empRes.data.numero_empleado} ya tiene una vinculación activa en ${dispRes.data.nombre} (PIN "${empConflictoRes.data.codigo_biometrico}"). Usa la opción de reemplazo para cambiarlo.`,
    };
  }

  const { data: creada, error: insertError } = await adminClient
    .from("vinculaciones_biometricas")
    .insert({
      empleado_id: empleadoId,
      dispositivo_id: dispositivoId,
      codigo_biometrico: codigoBiometrico,
      activo: true,
      creado_por_perfil_id: auth.userId,
      observaciones,
    })
    .select("id, empleado_id, dispositivo_id, codigo_biometrico, activo, fecha_vinculacion, observaciones")
    .single();

  if (insertError || !creada) {
    return {
      success: false,
      error: insertError
        ? mapearErrorVinculacionPostgres(insertError)
        : "No se pudo registrar la vinculación biométrica.",
    };
  }

  // La auditoría VINCULACION_BIOMETRICA_CREADA se registra atómicamente en PostgreSQL
  // mediante el trigger tr_vb_auditar_operacion dentro de la misma transacción.
  revalidatePath("/dispositivos");

  return {
    success: true,
    vinculacionId: creada.id,
    message: `Vinculación confirmada: ${empRes.data.numero_empleado} (${empRes.data.nombre} ${empRes.data.apellidos}) ↔ PIN "${codigoBiometrico}" en ${dispRes.data.nombre}.`,
  };
}

/**
 * Desactiva una vinculación activa exigiendo motivo de baja y conservando el registro histórico.
 */
export async function desactivarVinculacionBiometrica(
  input: DesactivarVinculacionBiometricaInput
): Promise<VinculacionActionResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const parsed = desactivarVinculacionBiometricaSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Verifica el motivo de baja.",
    };
  }

  const { vinculacionId, motivoBaja } = parsed.data;
  const adminClient = createAdminClient();

  const { data: previa, error: fetchError } = await adminClient
    .from("vinculaciones_biometricas")
    .select("id, empleado_id, dispositivo_id, codigo_biometrico, activo, fecha_vinculacion")
    .eq("id", vinculacionId)
    .maybeSingle();

  if (fetchError) {
    return { success: false, error: mapearErrorVinculacionPostgres(fetchError) };
  }
  if (!previa) {
    return { success: false, error: "La vinculación solicitada no existe." };
  }
  if (!previa.activo) {
    return { success: false, error: "La vinculación ya se encuentra desactivada." };
  }

  // PostgreSQL fija fecha_desactivacion y updated_at autoritariamente en tr_vb_proteger_historial
  // y registra VINCULACION_BIOMETRICA_DESACTIVADA de forma atómica en tr_vb_auditar_operacion.
  const { data: actualizada, error: updateError } = await adminClient
    .from("vinculaciones_biometricas")
    .update({
      activo: false,
      desactivado_por_perfil_id: auth.userId,
      motivo_baja: motivoBaja,
    })
    .eq("id", vinculacionId)
    .eq("activo", true)
    .select("id, activo, fecha_desactivacion, desactivado_por_perfil_id, motivo_baja")
    .single();

  if (updateError || !actualizada) {
    return {
      success: false,
      error: updateError
        ? mapearErrorVinculacionPostgres(updateError)
        : "No se pudo desactivar la vinculación.",
    };
  }

  revalidatePath("/dispositivos");

  return {
    success: true,
    vinculacionId: previa.id,
    message: `Vinculación con PIN "${previa.codigo_biometrico}" desactivada y archivada en historial.`,
  };
}

/**
 * Reemplaza atómicamente una vinculación activa por una nueva usando la RPC
 * `public.reemplazar_vinculacion_biometrica`, preservando historial completo y auditoría.
 */
export async function reemplazarVinculacionBiometrica(
  input: ReemplazarVinculacionBiometricaInput
): Promise<VinculacionActionResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const parsed = reemplazarVinculacionBiometricaSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Verifica los datos de reemplazo.",
    };
  }

  const {
    vinculacionId,
    motivoBaja,
    nuevoCodigoBiometrico,
    nuevoEmpleadoId,
    nuevoDispositivoId,
    observaciones,
  } = parsed.data;

  const adminClient = createAdminClient();
  const { data, error } = await adminClient.rpc("reemplazar_vinculacion_biometrica", {
    p_vinculacion_id: vinculacionId,
    p_perfil_admin_id: auth.userId,
    p_motivo_baja: motivoBaja,
    p_nuevo_codigo_biometrico: nuevoCodigoBiometrico,
    p_nuevo_empleado_id: nuevoEmpleadoId ?? null,
    p_nuevo_dispositivo_id: nuevoDispositivoId ?? null,
    p_observaciones: observaciones ?? null,
  });

  if (error) {
    return {
      success: false,
      error: mapearErrorVinculacionPostgres(error),
    };
  }

  const fila = Array.isArray(data) ? data[0] : data;
  if (!fila?.nueva_vinculacion_id) {
    return {
      success: false,
      error: "La operación de reemplazo no devolvió confirmación.",
    };
  }

  revalidatePath("/dispositivos");

  return {
    success: true,
    vinculacionAnteriorId: fila.vinculacion_anterior_id,
    vinculacionId: fila.nueva_vinculacion_id,
    message: `Vinculación reemplazada correctamente por PIN literal "${nuevoCodigoBiometrico}" conservando el historial anterior.`,
  };
}
