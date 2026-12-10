"use server";

import { isIP } from "node:net";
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
import {
  ESTADOS_EVENTO_INTERVENCION,
  consultarEventosBiometricosSchema,
  normalizarFechaFiltroFin,
  normalizarFechaFiltroInicio,
  reprocesarEventosBiometricosSchema,
  resolverEventoBiometricoAdminSchema,
  type ConsultarEventosBiometricosInput,
  type ReprocesarEventosBiometricosInput,
  type ResolverEventoBiometricoAdminInput,
} from "@/lib/validaciones/eventos-biometricos.schema";
import type {
  Database,
  EstadoInterpretadoEventoBiometrico,
  EstadoProcesamientoEventoBiometrico,
} from "@/types/database.types";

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

// =============================================================================
// F7.4a — Acciones administrativas de eventos biométricos (T1/T2)
// =============================================================================

export interface EventoBiometricoAdminItem {
  id: string;
  origen_event_uuid: string;
  dispositivo_id: string | null;
  numero_serie: string;
  codigo_biometrico_recibido: string | null;
  codigo_estado_original: string | null;
  estado_interpretado: EstadoInterpretadoEventoBiometrico;
  fecha_hora_dispositivo: string | null;
  fecha_hora_utc: string | null;
  zona_horaria_referencia: string;
  recibido_en_receptor_utc: string;
  recibido_en_nolan_utc: string;
  es_duplicado_probable: boolean;
  duplicado_de_evento_id: string | null;
  empleado_id: string | null;
  vinculacion_biometrica_id: string | null;
  estado_procesamiento: EstadoProcesamientoEventoBiometrico;
  motivo_revision: string | null;
  procesado_en: string | null;
  revisado_por_perfil_id: string | null;
  asistencia_id: string | null;
  dispositivo: {
    id: string;
    identificador_serie: string;
    nombre: string;
    modelo: string;
    activo: boolean;
  } | null;
  empleado: {
    id: string;
    numero_empleado: string;
    nombre: string;
    apellidos: string;
    activo: boolean;
  } | null;
}

export interface ConsultaEventosBiometricosResult {
  success: boolean;
  migracionPendiente: boolean;
  eventos: EventoBiometricoAdminItem[];
  total: number;
  pagina: number;
  tamanoPagina: number;
  totalPaginas: number;
  error?: string;
}

export interface ResultadoReprocesoEventoItem {
  eventoId: string;
  procesado: boolean;
  omitido: boolean;
  resultado: string;
  estadoProcesamiento: EstadoProcesamientoEventoBiometrico | null;
  asistenciaId: string | null;
  motivo: string | null;
}

export interface ReprocesarEventosBiometricosResult {
  success: boolean;
  actorPerfilId?: string;
  resumen?: {
    totalSolicitados: number;
    procesados: number;
    proyectados: number;
    pendientesRevision: number;
    pendientesConfiguracion: number;
    precorte: number;
    omitidos: number;
    errores: number;
  };
  resultados?: ResultadoReprocesoEventoItem[];
  error?: string;
}

export interface ResolverEventoBiometricoAdminResult {
  success: boolean;
  eventoId?: string;
  resultado?: string;
  estadoProcesamiento?: EstadoProcesamientoEventoBiometrico;
  asistenciaId?: string | null;
  revisadoPorPerfilId?: string;
  message?: string;
  error?: string;
}

const ESTADOS_TERMINALES_EVENTO = new Set<EstadoProcesamientoEventoBiometrico>([
  "PROYECTADO",
  "PRUEBA_PRECORTE",
  "DESCARTADO_DUPLICADO",
  "RECHAZADO",
]);

function esErrorMigracionT2Pendiente(
  error: { code?: string; message?: string } | null
): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "42P01" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    code === "PGRST202" ||
    code === "42883" ||
    (msg.includes("vinculacion_biometrica_id") && msg.includes("does not exist")) ||
    (msg.includes("proyectar_evento_biometrico") && msg.includes("does not exist")) ||
    (msg.includes("resolver_evento_biometrico_admin") && msg.includes("does not exist")) ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the column")
  );
}

function mapearErrorEventoBiometricoPostgres(error: {
  code?: string;
  message?: string;
}): string {
  const msg = error.message ?? "";

  if (msg.includes("PERMISO_DENEGADO")) {
    return "Permisos administrativos insuficientes para ejecutar esta operación.";
  }
  if (msg.includes("MOTIVO_OBLIGATORIO")) {
    return "El motivo de resolución es obligatorio y debe tener al menos 5 caracteres.";
  }
  if (msg.includes("ACCION_INVALIDA")) {
    return "La acción de resolución indicada no es válida.";
  }
  if (msg.includes("EVENTO_NO_ENCONTRADO")) {
    return "El evento biométrico solicitado no existe.";
  }
  if (msg.includes("ESTADO_NO_RESOLUBLE")) {
    return "El evento no se encuentra en estado PENDIENTE_REVISION y no puede resolverse manualmente.";
  }
  if (msg.includes("PRECORTE_NO_PROYECTABLE") || msg.includes("EVENTO_PRECORTE_NO_PROYECTABLE")) {
    return "Los eventos históricos o de precorte están protegidos y no pueden proyectarse a asistencias.";
  }
  if (msg.includes("DISPOSITIVO_NO_ASOCIADO_NO_PROYECTABLE")) {
    return "El evento no tiene un dispositivo biométrico registrado asociado.";
  }
  if (msg.includes("DISPOSITIVO_INACTIVO_NO_PROYECTABLE")) {
    return "El dispositivo asociado está inactivo o no existe; no se puede proyectar el evento.";
  }
  if (msg.includes("DISPOSITIVO_SIN_INICIO_OPERACION")) {
    return "El dispositivo permanece en modo solo-ledger (sin fecha de inicio operativo) y no permite proyectar asistencias.";
  }
  if (msg.includes("EMPLEADO_REQUERIDO")) {
    return "Debes seleccionar un empleado válido para aprobar la proyección del evento.";
  }
  if (msg.includes("EMPLEADO_NO_ENCONTRADO")) {
    return "El empleado seleccionado no existe.";
  }
  if (msg.includes("EMPLEADO_INACTIVO_NO_PROYECTABLE")) {
    return "No se puede proyectar un evento hacia un empleado inactivo.";
  }
  if (msg.includes("TIPO_EVENTO_INVALIDO")) {
    return "El tipo de evento biométrico no es válido para proyectar (especifica ENTRADA, SALIDA, INICIO_DESCANSO o FIN_DESCANSO).";
  }
  if (msg.includes("FECHA_UTC_REQUERIDA") || msg.includes("FECHA_FUTURA_NO_PROYECTABLE")) {
    return "La fecha/hora del evento no es válida para proyección.";
  }
  if (msg.includes("INCONSISTENCIA_ASISTENCIA_EXISTENTE")) {
    return "Conflicto de integridad con una asistencia previamente registrada para este evento.";
  }
  if (msg.includes("DIRECCION_IP_INVALIDA")) {
    return "No se pudo validar la dirección IP de auditoría de la solicitud.";
  }
  if (esErrorMigracionT2Pendiente(error)) {
    return "La migración T2 de eventos biométricos aún no ha sido aplicada en Supabase.";
  }

  return "No se pudo completar la operación sobre el evento biométrico. Intenta de nuevo.";
}

async function obtenerIpClienteAdminSegura(): Promise<string | null> {
  try {
    const nextHeaders = await import("next/headers");
    const hdrs = await nextHeaders.headers();
    const xff = hdrs.get("x-forwarded-for");
    const xRealIp = hdrs.get("x-real-ip");
    const rawCandidate = (xff ? xff.split(",")[0] : xRealIp)?.trim() ?? "";
    if (!rawCandidate || rawCandidate.includes("/") || rawCandidate.length > 45) {
      return null;
    }
    return isIP(rawCandidate) !== 0 ? rawCandidate : null;
  } catch {
    return null;
  }
}

/**
 * Consulta paginada de eventos biométricos que requieren intervención administrativa
 * (`RECIBIDO`, `ERROR_PROCESAMIENTO`, `PENDIENTE_REVISION`, `PENDIENTE_CONFIGURACION`).
 * - Exige rol ADMINISTRADOR antes de instanciar `service_role`.
 * - Preserva el filtro de PIN exactamente como cadena literal (`"1"`, `"01"`, `"001"`).
 * - Jamás expone `token_hash` ni realiza fallback hacia `empleados.codigo_biometrico`.
 */
export async function consultarEventosBiometricosPendientes(
  input?: ConsultarEventosBiometricosInput
): Promise<ConsultaEventosBiometricosResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return {
      success: false,
      migracionPendiente: false,
      eventos: [],
      total: 0,
      pagina: 1,
      tamanoPagina: 25,
      totalPaginas: 0,
      error: auth.error,
    };
  }

  const parsed = consultarEventosBiometricosSchema.safeParse(input ?? {});
  if (!parsed.success) {
    return {
      success: false,
      migracionPendiente: false,
      eventos: [],
      total: 0,
      pagina: 1,
      tamanoPagina: 25,
      totalPaginas: 0,
      error: parsed.error.issues[0]?.message || "Verifica los filtros de consulta de eventos.",
    };
  }

  const { pagina, tamanoPagina, dispositivoId, codigoBiometrico, fechaDesde, fechaHasta } =
    parsed.data;
  const estadosConsulta =
    parsed.data.estados && parsed.data.estados.length > 0
      ? parsed.data.estados
      : [...ESTADOS_EVENTO_INTERVENCION];

  const desde = (pagina - 1) * tamanoPagina;
  const hasta = desde + tamanoPagina - 1;

  const adminClient = createAdminClient();
  let query = adminClient
    .from("eventos_biometricos_crudos")
    .select(
      "id, origen_event_uuid, dispositivo_id, numero_serie, codigo_biometrico_recibido, codigo_estado_original, estado_interpretado, fecha_hora_dispositivo, fecha_hora_utc, zona_horaria_referencia, recibido_en_receptor_utc, recibido_en_nolan_utc, es_duplicado_probable, duplicado_de_evento_id, empleado_id, vinculacion_biometrica_id, estado_procesamiento, motivo_revision, procesado_en, revisado_por_perfil_id, asistencia_id",
      { count: "exact" }
    )
    .in("estado_procesamiento", estadosConsulta);

  if (dispositivoId) {
    query = query.eq("dispositivo_id", dispositivoId);
  }
  if (codigoBiometrico !== null) {
    query = query.eq("codigo_biometrico_recibido", codigoBiometrico);
  }
  if (fechaDesde) {
    query = query.gte("recibido_en_nolan_utc", normalizarFechaFiltroInicio(fechaDesde));
  }
  if (fechaHasta) {
    query = query.lte("recibido_en_nolan_utc", normalizarFechaFiltroFin(fechaHasta));
  }

  const { data: filas, error: queryError, count } = await query
    .order("recibido_en_nolan_utc", { ascending: false })
    .range(desde, hasta);

  if (queryError) {
    const migracionPendiente = esErrorMigracionT2Pendiente(queryError);
    return {
      success: false,
      migracionPendiente,
      eventos: [],
      total: 0,
      pagina,
      tamanoPagina,
      totalPaginas: 0,
      error: migracionPendiente
        ? "La migración T2 de eventos biométricos aún no ha sido aplicada en Supabase."
        : "No se pudieron consultar los eventos biométricos pendientes. Intenta de nuevo.",
    };
  }

  const eventosRaw = filas ?? [];
  const dispositivoIds = Array.from(
    new Set(
      eventosRaw
        .map((e) => e.dispositivo_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  );
  const empleadoIds = Array.from(
    new Set(
      eventosRaw
        .map((e) => e.empleado_id)
        .filter((id): id is string => typeof id === "string" && id.length > 0)
    )
  );

  const [dispRes, empRes] = await Promise.all([
    dispositivoIds.length > 0
      ? adminClient
          .from("dispositivos")
          .select("id, identificador_serie, nombre, modelo, activo")
          .in("id", dispositivoIds)
      : Promise.resolve({ data: [], error: null }),
    empleadoIds.length > 0
      ? adminClient
          .from("empleados")
          .select("id, numero_empleado, nombre, apellidos, activo")
          .in("id", empleadoIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (dispRes.error || empRes.error) {
    return {
      success: false,
      migracionPendiente: false,
      eventos: [],
      total: 0,
      pagina,
      tamanoPagina,
      totalPaginas: 0,
      error: "No se pudieron cargar los catálogos asociados a los eventos biométricos.",
    };
  }

  const mapaDispositivos = new Map((dispRes.data ?? []).map((d) => [d.id, d]));
  const mapaEmpleados = new Map((empRes.data ?? []).map((e) => [e.id, e]));

  const eventos: EventoBiometricoAdminItem[] = eventosRaw.map((ev) => ({
    ...ev,
    dispositivo: ev.dispositivo_id ? (mapaDispositivos.get(ev.dispositivo_id) ?? null) : null,
    empleado: ev.empleado_id ? (mapaEmpleados.get(ev.empleado_id) ?? null) : null,
  }));

  const total = typeof count === "number" ? count : eventos.length;
  const totalPaginas = total === 0 ? 0 : Math.ceil(total / tamanoPagina);

  return {
    success: true,
    migracionPendiente: false,
    eventos,
    total,
    pagina,
    tamanoPagina,
    totalPaginas,
  };
}

/**
 * Reprocesamiento administrativo explícito y acotado (máximo 50 eventos por operación).
 * - Valida administrador antes de instanciar `service_role`.
 * - Jamás reprocesa eventos ya proyectados, terminales, en revisión manual ni exclusiones históricas.
 * - Delega la proyección exclusivamente a `public.proyectar_evento_biometrico` (T2) sin omitir
 *   ninguna regla de vinculación, dispositivo, precorte, tolerancias ni debounce.
 * - Registra el actor administrativo y resumen de ejecución en `public.registros_auditoria`.
 */
export async function reprocesarEventosBiometricos(
  input: ReprocesarEventosBiometricosInput
): Promise<ReprocesarEventosBiometricosResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const parsed = reprocesarEventosBiometricosSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error:
        parsed.error.issues[0]?.message ||
        "Verifica los identificadores de eventos a reprocesar.",
    };
  }

  const uniqueIds = Array.from(new Set(parsed.data.eventoIds));
  const permitirReprocesoConfig = parsed.data.permitirReprocesoConfig;
  const adminClient = createAdminClient();

  const { data: eventosExistentes, error: fetchError } = await adminClient
    .from("eventos_biometricos_crudos")
    .select(
      "id, origen_event_uuid, clave_marcaje, estado_procesamiento, asistencia_id, dispositivo_id, codigo_biometrico_recibido"
    )
    .in("id", uniqueIds);

  if (fetchError) {
    return {
      success: false,
      error: mapearErrorEventoBiometricoPostgres(fetchError),
    };
  }

  const mapaEventos = new Map((eventosExistentes ?? []).map((e) => [e.id, e]));

  // Defensa en profundidad: consultar catálogo explícito de exclusiones históricas/precorte
  const uuidsConsultar = Array.from(
    new Set((eventosExistentes ?? []).map((e) => e.origen_event_uuid))
  );
  const clavesConsultar = Array.from(
    new Set(
      (eventosExistentes ?? [])
        .map((e) => e.clave_marcaje)
        .filter((c): c is string => typeof c === "string" && c.length > 0)
    )
  );

  const [precorteUuidRes, precorteClaveRes] = await Promise.all([
    uuidsConsultar.length > 0
      ? adminClient
          .from("eventos_biometricos_precorte_conocidos")
          .select("origen_event_uuid, clave_marcaje")
          .in("origen_event_uuid", uuidsConsultar)
      : Promise.resolve({ data: [], error: null }),
    clavesConsultar.length > 0
      ? adminClient
          .from("eventos_biometricos_precorte_conocidos")
          .select("origen_event_uuid, clave_marcaje")
          .in("clave_marcaje", clavesConsultar)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (precorteUuidRes.error || precorteClaveRes.error) {
    return {
      success: false,
      error: "No se pudo verificar el catálogo de exclusiones históricas antes de reprocesar.",
    };
  }

  const precorteUuids = new Set(
    [...(precorteUuidRes.data ?? []), ...(precorteClaveRes.data ?? [])].map(
      (p) => p.origen_event_uuid
    )
  );
  const precorteClaves = new Set(
    [...(precorteUuidRes.data ?? []), ...(precorteClaveRes.data ?? [])].map(
      (p) => p.clave_marcaje
    )
  );

  const resultados: ResultadoReprocesoEventoItem[] = [];
  let procesados = 0;
  let proyectados = 0;
  let pendientesRevision = 0;
  let pendientesConfiguracion = 0;
  let precorte = 0;
  let omitidos = 0;
  let errores = 0;

  for (const eventoId of uniqueIds) {
    const ev = mapaEventos.get(eventoId);
    if (!ev) {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "NO_ENCONTRADO",
        estadoProcesamiento: null,
        asistenciaId: null,
        motivo: "El evento biométrico no existe.",
      });
      continue;
    }

    if (ev.estado_procesamiento === "PROYECTADO" || ev.asistencia_id !== null) {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "OMITIDO_YA_PROYECTADO",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: ev.asistencia_id,
        motivo: "El evento ya fue proyectado anteriormente; no se reprocesa.",
      });
      continue;
    }

    if (ESTADOS_TERMINALES_EVENTO.has(ev.estado_procesamiento)) {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "OMITIDO_ESTADO_TERMINAL",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo: `El evento se encuentra en estado terminal protegido (${ev.estado_procesamiento}).`,
      });
      continue;
    }

    if (
      precorteUuids.has(ev.origen_event_uuid) ||
      (ev.clave_marcaje !== null && precorteClaves.has(ev.clave_marcaje))
    ) {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "OMITIDO_EXCLUSION_HISTORICA",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo: "El evento pertenece al catálogo de exclusiones históricas/precorte y no se reprocesa.",
      });
      continue;
    }

    if (ev.estado_procesamiento === "PENDIENTE_REVISION") {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "OMITIDO_REQUIERE_RESOLUCION_ADMIN",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo:
          "El evento está en PENDIENTE_REVISION y requiere resolución administrativa explícita.",
      });
      continue;
    }

    if (ev.estado_procesamiento === "PENDIENTE_CONFIGURACION" && !permitirReprocesoConfig) {
      omitidos += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: true,
        resultado: "OMITIDO_PENDIENTE_CONFIGURACION",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo:
          "El evento requiere habilitar explícitamente el reproceso de configuración tras calibrar el dispositivo.",
      });
      continue;
    }

    const { data: rpcData, error: rpcError } = await adminClient.rpc(
      "proyectar_evento_biometrico",
      {
        p_evento_id: eventoId,
        p_permitir_reproceso_config: permitirReprocesoConfig,
      }
    );

    if (rpcError) {
      errores += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: false,
        resultado: "ERROR_REPROCESO",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo: mapearErrorEventoBiometricoPostgres(rpcError),
      });
      continue;
    }

    const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!row) {
      errores += 1;
      resultados.push({
        eventoId,
        procesado: false,
        omitido: false,
        resultado: "ERROR_RESPUESTA_VACIA",
        estadoProcesamiento: ev.estado_procesamiento,
        asistenciaId: null,
        motivo: "La RPC T2 no devolvió confirmación para el evento.",
      });
      continue;
    }

    procesados += 1;
    if (row.estado_procesamiento === "PROYECTADO") {
      proyectados += 1;
    } else if (row.estado_procesamiento === "PENDIENTE_REVISION") {
      pendientesRevision += 1;
    } else if (row.estado_procesamiento === "PENDIENTE_CONFIGURACION") {
      pendientesConfiguracion += 1;
    } else if (row.estado_procesamiento === "PRUEBA_PRECORTE") {
      precorte += 1;
    }

    resultados.push({
      eventoId,
      procesado: true,
      omitido: false,
      resultado: row.resultado,
      estadoProcesamiento: row.estado_procesamiento,
      asistenciaId: row.asistencia_id ?? null,
      motivo: row.motivo ?? null,
    });
  }

  const resumen = {
    totalSolicitados: uniqueIds.length,
    procesados,
    proyectados,
    pendientesRevision,
    pendientesConfiguracion,
    precorte,
    omitidos,
    errores,
  };

  const ipAdmin = await obtenerIpClienteAdminSegura();
  const { error: auditBatchError } = await adminClient.from("registros_auditoria").insert({
    perfil_id: auth.userId,
    accion: "BIOMETRIA_REPROCESO_ADMIN_LOTE",
    tabla_afectada: "eventos_biometricos_crudos",
    registro_afectado_id: uniqueIds.length === 1 ? uniqueIds[0] : null,
    valores_previos: null,
    valores_nuevos: {
      ...resumen,
      permitir_reproceso_config: permitirReprocesoConfig,
      evento_ids: uniqueIds,
    },
    direccion_ip: ipAdmin,
  });

  if (procesados > 0) {
    revalidatePath("/dispositivos");
    revalidatePath("/asistencias");
  }

  if (auditBatchError) {
    return {
      success: false,
      actorPerfilId: auth.userId,
      resumen,
      resultados,
      error:
        "El reprocesamiento concluyó, pero falló el registro de auditoría administrativa del lote.",
    };
  }

  return {
    success: true,
    actorPerfilId: auth.userId,
    resumen,
    resultados,
  };
}

/**
 * Ejecuta la resolución administrativa auditada de un evento en `PENDIENTE_REVISION`
 * mediante `public.resolver_evento_biometrico_admin`.
 * - La identidad del administrador se obtiene siempre del servidor (`verificarAdministrador()`).
 * - Exige motivo obligatorio (>= 5 caracteres) y jamás crea vinculaciones biométricas automáticas.
 */
export async function resolverEventoBiometricoAdmin(
  input: ResolverEventoBiometricoAdminInput
): Promise<ResolverEventoBiometricoAdminResult> {
  const auth = await verificarAdministrador();
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }

  const parsed = resolverEventoBiometricoAdminSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error:
        parsed.error.issues[0]?.message ||
        "Verifica los datos de resolución administrativa del evento.",
    };
  }

  const { eventoId, accion, motivo, empleadoOverrideId, tipoEventoOverride } = parsed.data;
  const adminClient = createAdminClient();

  const { data: eventoPrevio, error: fetchError } = await adminClient
    .from("eventos_biometricos_crudos")
    .select("id, estado_procesamiento, empleado_id")
    .eq("id", eventoId)
    .maybeSingle();

  if (fetchError) {
    return {
      success: false,
      error: mapearErrorEventoBiometricoPostgres(fetchError),
    };
  }

  if (!eventoPrevio) {
    return {
      success: false,
      error: "El evento biométrico solicitado no existe.",
    };
  }

  if (eventoPrevio.estado_procesamiento !== "PENDIENTE_REVISION") {
    return {
      success: false,
      error: `El evento se encuentra en estado ${eventoPrevio.estado_procesamiento} y no admite resolución manual.`,
    };
  }

  if (accion === "APROBAR_PROYECCION" && !empleadoOverrideId && !eventoPrevio.empleado_id) {
    return {
      success: false,
      error:
        "Debes especificar el empleado al que corresponde el evento para aprobar su proyección.",
    };
  }

  const ipAdmin = await obtenerIpClienteAdminSegura();

  const { data, error: rpcError } = await adminClient.rpc(
    "resolver_evento_biometrico_admin",
    {
      p_evento_id: eventoId,
      p_perfil_admin_id: auth.userId,
      p_accion: accion,
      p_motivo: motivo,
      p_empleado_override_id: empleadoOverrideId,
      p_tipo_evento_override: tipoEventoOverride,
      p_direccion_ip: ipAdmin,
    }
  );

  if (rpcError) {
    return {
      success: false,
      error: mapearErrorEventoBiometricoPostgres(rpcError),
    };
  }

  const fila = Array.isArray(data) ? data[0] : data;
  if (!fila?.estado_procesamiento) {
    return {
      success: false,
      error: "La RPC de resolución administrativa no devolvió confirmación.",
    };
  }

  revalidatePath("/dispositivos");
  revalidatePath("/asistencias");

  const mensajeAccion =
    accion === "APROBAR_PROYECCION"
      ? "Evento aprobado y proyectado a asistencias con trazabilidad administrativa."
      : accion === "DESCARTAR_DUPLICADO"
        ? "Evento descartado como duplicado y cerrado en auditoría."
        : "Evento rechazado y cerrado en auditoría.";

  return {
    success: true,
    eventoId,
    resultado: fila.resultado,
    estadoProcesamiento: fila.estado_procesamiento,
    asistenciaId: fila.asistencia_id ?? null,
    revisadoPorPerfilId: auth.userId,
    message: mensajeAccion,
  };
}
