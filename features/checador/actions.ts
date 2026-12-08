"use server";

import crypto from "node:crypto";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  establecerCookieSesionEmpleado,
  limpiarCookieSesionEmpleado,
  obtenerEmpleadoAutenticado,
  sanitizarEmpleadoParaPortal,
  type EmpleadoSesionPublica,
} from "@/lib/checador/empleado-session";
import {
  guardarBiometriaFacialInterno,
  obtenerBiometriaFacialInterno,
} from "@/lib/biometria/biometria-storage";
import {
  obtenerFechaHoyMerida,
  obtenerRangoDiaMeridaEnUtc,
  compararFechasCalendario,
  calcularDiasEntreFechas,
} from "@/lib/utils/fechas-laborales";
import {
  IncidenciaFormSchema,
  validarMagicBytesArchivo,
  type TipoIncidencia,
} from "@/lib/validaciones/incidencias.schema";
import {
  compararDescriptoresFaciales,
  UMBRAL_SIMILITUD_MATCH,
} from "@/lib/biometria/face-id-engine";
import { obtenerHorarioLaboralConfig } from "@/features/configuracion/actions";
import type { Database, Json } from "@/types/database.types";

export type { EmpleadoSesionPublica };
export type ConfiguracionTallerRow = Database["public"]["Tables"]["configuracion_taller"]["Row"];
export type IncidenciaRow = Database["public"]["Tables"]["incidencias_empleado"]["Row"];
export type AsistenciaRow = Database["public"]["Tables"]["asistencias"]["Row"];
export type UbicacionExtraordinariaRow = Database["public"]["Tables"]["ubicaciones_extraordinarias"]["Row"];

export type TipoEventoChecador =
  | "ENTRADA"
  | "SALIDA"
  | "INICIO_DESCANSO"
  | "FIN_DESCANSO";

export interface ContextoSesionEmpleado {
  empleado: EmpleadoSesionPublica;
  configuracion: ConfiguracionTallerRow;
  permisosViaje: UbicacionExtraordinariaRow[];
  tieneBiometriaFacial: boolean;
}

const CONFIG_TALLER_FALLBACK = (): ConfiguracionTallerRow => ({
  id: "00000000-0000-0000-0000-000000000001",
  nombre_taller: "Servicio Mecánico López",
  direccion_taller: "Av. Principal del Taller",
  checado_web_habilitado: true,
  latitud: 19.432608,
  longitud: -99.133209,
  radio_tolerancia_metros: 150,
  dia_descanso_semanal: 0,
  fecha_actualizacion: new Date().toISOString(),
});

/**
 * Fórmula de Haversine para calcular distancia en metros entre dos coordenadas GPS.
 */
export async function calcularDistanciaMetros(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): Promise<number> {
  const R = 6371e3; // Radio medio de la Tierra en metros
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
    Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return Math.round(R * c);
}

/**
 * Compara PIN en tiempo constante usando digest SHA-256 para evitar fugas por longitud o tiempo.
 */
function compararPinSeguro(pinAlmacenado: string, pinCandidato: string): boolean {
  const hashA = crypto.createHash("sha256").update(pinAlmacenado, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(pinCandidato, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Determina si el entorno corre detrás de un proxy confiable (Vercel o habilitación
 * explícita por entorno controlado) antes de confiar en encabezados de IP.
 */
function esEntornoProxyConfiable(): boolean {
  return (
    process.env.VERCEL === "1" ||
    process.env.ADMS_TRUST_PROXY_HEADERS === "true"
  );
}

/**
 * Obtiene la dirección IP cliente confiando únicamente en encabezados de proxy confiable.
 */
async function obtenerIpCliente(): Promise<string> {
  try {
    if (!esEntornoProxyConfiable()) {
      return "127.0.0.1";
    }
    const h = await headers();
    if (process.env.VERCEL === "1") {
      const vercelIp = h.get("x-vercel-forwarded-for")?.trim();
      if (vercelIp) {
        const last = vercelIp.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
        if (last) return last;
      }
    }
    const realIp = h.get("x-real-ip")?.trim();
    if (realIp && !realIp.includes(",")) {
      return realIp;
    }
    const forwarded = h.get("x-forwarded-for");
    if (forwarded) {
      const last = forwarded.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
      if (last) return last;
    }
    return "127.0.0.1";
  } catch {
    return "127.0.0.1";
  }
}

async function cargarConfiguracionYPermisosEmpleado(
  empleadoId: string
): Promise<{
  configuracion: ConfiguracionTallerRow;
  permisosViaje: UbicacionExtraordinariaRow[];
  tieneBiometriaFacial: boolean;
}> {
  const adminClient = createAdminClient();

  const { data: config } = await adminClient
    .from("configuracion_taller")
    .select("*")
    .limit(1)
    .maybeSingle();

  const configuracion = config ?? CONFIG_TALLER_FALLBACK();

  const hoyStr = obtenerFechaHoyMerida();
  const { data: permisos } = await adminClient
    .from("ubicaciones_extraordinarias")
    .select("*")
    .eq("empleado_id", empleadoId)
    .eq("activo", true)
    .lte("fecha_inicio", hoyStr)
    .gte("fecha_fin", hoyStr);

  const biometria = await obtenerBiometriaFacialInterno(empleadoId);

  return {
    configuracion,
    permisosViaje: permisos ?? [],
    tieneBiometriaFacial: Boolean(biometria.enrolado),
  };
}

/**
 * Recupera la sesión activa del empleado desde la cookie HttpOnly firmada del servidor.
 * No lee ni confía en almacenamiento del navegador (localStorage).
 */
export async function obtenerSesionEmpleadoActual(): Promise<
  | ({ authenticated: true } & ContextoSesionEmpleado)
  | { authenticated: false; error?: string }
> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return {
      authenticated: false,
      error: sesion.code === "NO_SESSION" ? undefined : sesion.error,
    };
  }

  const contexto = await cargarConfiguracionYPermisosEmpleado(sesion.empleado.id);
  if (!contexto.configuracion.checado_web_habilitado) {
    return {
      authenticated: false,
      error: "El checado online se encuentra temporalmente deshabilitado por la administración.",
    };
  }

  return {
    authenticated: true,
    empleado: sesion.empleado,
    ...contexto,
  };
}

/**
 * Cierra la sesión del empleado eliminando de manera segura la cookie HttpOnly del servidor.
 */
export async function cerrarSesionEmpleado(): Promise<{ success: boolean }> {
  await limpiarCookieSesionEmpleado();
  return { success: true };
}

/**
 * Autentica al empleado con su CURP o Correo + PIN de 4 dígitos.
 * Genera una cookie de sesión HttpOnly firmada con HMAC-SHA256 en el servidor y
 * devuelve únicamente los datos públicos mínimos necesarios para el portal.
 */
export async function autenticarEmpleado(
  identificador: string,
  pin: string
): Promise<{
  success: boolean;
  error?: string;
  empleado?: EmpleadoSesionPublica;
  configuracion?: ConfiguracionTallerRow;
  permisosViaje?: UbicacionExtraordinariaRow[];
  tieneBiometriaFacial?: boolean;
}> {
  const idLimpio = identificador.trim();
  const pinLimpio = pin.trim();

  if (!idLimpio || !pinLimpio) {
    return { success: false, error: "Ingresa tu CURP/Correo y tu PIN de 4 dígitos." };
  }

  const adminClient = createAdminClient();
  const ipOrigen = await obtenerIpCliente();
  const idNormalizado = idLimpio.toUpperCase();

  // 1. Mitigación contra fuerza bruta: verificar intentos fallidos en los últimos 15 minutos
  const ventanaMinutos = 15;
  const fechaLimite = new Date(Date.now() - ventanaMinutos * 60 * 1000).toISOString();
  let intentosFallidosPrevios = 0;

  try {
    const { count, error: countError } = await adminClient
      .from("intentos_acceso_pin")
      .select("*", { count: "exact", head: true })
      .or(`identificador.eq.${idNormalizado},ip_origen.eq.${ipOrigen}`)
      .eq("exitoso", false)
      .gte("fecha_intento", fechaLimite);

    if (!countError && typeof count === "number") {
      intentosFallidosPrevios = count;
      if (intentosFallidosPrevios >= 5) {
        return {
          success: false,
          error:
            "Demasiados intentos fallidos. Tu acceso ha sido bloqueado temporalmente por 15 minutos para proteger tu cuenta.",
        };
      }
    }
  } catch {
    // Tolerante si la tabla aún no está disponible
  }

  const registrarFallo = async () => {
    try {
      await adminClient.from("intentos_acceso_pin").insert({
        identificador: idNormalizado,
        ip_origen: ipOrigen,
        exitoso: false,
      });
    } catch {
      // Tolerante
    }
  };

  // 2. Verificar configuración del taller
  const { data: config } = await adminClient
    .from("configuracion_taller")
    .select("*")
    .limit(1)
    .maybeSingle();

  const configTaller: ConfiguracionTallerRow = config ?? CONFIG_TALLER_FALLBACK();

  if (!configTaller.checado_web_habilitado) {
    return {
      success: false,
      error: "El checado online se encuentra temporalmente deshabilitado por la administración.",
    };
  }

  // 3. Buscar al empleado por CURP o Correo (seleccionando solo columnas necesarias)
  const esCorreo = idLimpio.includes("@");
  let query = adminClient
    .from("empleados")
    .select("id, nombre, apellidos, puesto, activo, permite_checado_web, pin");

  if (esCorreo) {
    query = query.ilike("correo", idLimpio);
  } else {
    query = query.eq("curp", idNormalizado);
  }

  const { data: empleados, error } = await query.limit(1);

  if (error || !empleados || empleados.length === 0) {
    await registrarFallo();
    const restantes = Math.max(0, 5 - intentosFallidosPrevios - 1);
    return {
      success: false,
      error: `No se encontró ningún empleado registrado con ese CURP o correo.${
        restantes <= 2 ? ` (Intentos restantes: ${restantes})` : ""
      }`,
    };
  }

  const emp = empleados[0];

  if (!emp.activo) {
    return {
      success: false,
      error: "Tu cuenta de empleado se encuentra en estatus de baja. Acude con administración.",
    };
  }

  if (!emp.permite_checado_web) {
    return {
      success: false,
      error: "No tienes autorización para checado online. Debes checar en el equipo físico.",
    };
  }

  if (!emp.pin) {
    return {
      success: false,
      error: "Aún no tienes un PIN asignado. Solicita a tu administrador que te configure uno.",
    };
  }

  if (!compararPinSeguro(emp.pin, pinLimpio)) {
    await registrarFallo();
    const restantes = Math.max(0, 5 - intentosFallidosPrevios - 1);
    return {
      success: false,
      error: `El PIN de 4 dígitos ingresado es incorrecto.${
        restantes <= 3 ? ` (Intentos restantes: ${restantes})` : ""
      }`,
    };
  }

  // 4. Emitir cookie de sesión HttpOnly firmada con HMAC-SHA256 en el servidor
  try {
    await establecerCookieSesionEmpleado(emp.id);
  } catch {
    return {
      success: false,
      error:
        "No se pudo iniciar la sesión segura en el servidor. Contacta a administración.",
    };
  }

  // 5. Registrar intento exitoso
  try {
    await adminClient.from("intentos_acceso_pin").insert({
      identificador: idNormalizado,
      ip_origen: ipOrigen,
      exitoso: true,
    });
  } catch {
    // Tolerante
  }

  // 6. Consultar permisos de viaje activos hoy y estado biométrico Face ID
  const contexto = await cargarConfiguracionYPermisosEmpleado(emp.id);

  // 7. Devolver únicamente datos públicos mínimos (jamás PIN, CURP, RFC, NSS, correo o teléfono)
  return {
    success: true,
    empleado: sanitizarEmpleadoParaPortal(emp),
    configuracion: contexto.configuracion,
    permisosViaje: contexto.permisosViaje,
    tieneBiometriaFacial: contexto.tieneBiometriaFacial,
  };
}

/**
 * Enrola por primera vez el modelo de reconocimiento facial Face ID del empleado autenticado.
 * Obtiene la identidad exclusivamente de la sesión validada en el servidor e impide sobrescribir
 * modelos faciales ya enrolados.
 */
export async function enrolarFaceIdInicial(params: {
  descriptor: number[];
  fotoBase64: string;
}): Promise<{ success: boolean; message?: string; error?: string; unauthorized?: boolean }> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return { success: false, unauthorized: true, error: sesion.error };
  }

  const { descriptor, fotoBase64 } = params;

  if (
    !Array.isArray(descriptor) ||
    descriptor.length !== 128 ||
    !descriptor.every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    return {
      success: false,
      error:
        "No se pudo extraer el vector biométrico facial de 128 dimensiones. Asegúrate de enfocar bien tu rostro con buena luz.",
    };
  }

  if (!fotoBase64) {
    return {
      success: false,
      error: "No se recibió la captura fotográfica del rostro.",
    };
  }

  const res = await guardarBiometriaFacialInterno({
    empleadoId: sesion.empleado.id,
    descriptor,
    fotoThumbnail: fotoBase64,
    permitirSobrescritura: false,
  });

  if (!res.success) {
    return {
      success: false,
      error: res.error || "Error al almacenar el modelo biométrico.",
    };
  }

  revalidatePath("/empleados");

  return {
    success: true,
    message:
      "¡Modelo Face ID registrado exitosamente! A partir de ahora tus asistencias se verificarán contra tu rostro.",
  };
}

/**
 * Registra un marcaje de asistencia online para el empleado autenticado en el servidor.
 * Obtiene la identidad exclusivamente de la cookie HttpOnly validada.
 */
export async function registrarMarcajeOnline(params: {
  tipoEvento: TipoEventoChecador;
  latitud: number;
  longitud: number;
  fotoBase64?: string;
  descriptorEnVivo?: number[];
  pruebaDeVidaExitosa?: boolean;
}): Promise<{
  success: boolean;
  message?: string;
  error?: string;
  unauthorized?: boolean;
  fueraDeRango?: boolean;
  distanciaMetros?: number;
  radioPermitido?: number;
  esViaje?: boolean;
  asistencia?: AsistenciaRow;
  fraudeFacial?: boolean;
  similitudFacial?: number;
}> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return { success: false, unauthorized: true, error: sesion.error };
  }

  const emp = sesion.empleado;
  const {
    tipoEvento,
    latitud,
    longitud,
    fotoBase64,
    descriptorEnVivo,
    pruebaDeVidaExitosa,
  } = params;

  if (
    !["ENTRADA", "SALIDA", "INICIO_DESCANSO", "FIN_DESCANSO"].includes(tipoEvento)
  ) {
    return { success: false, error: "Tipo de evento de asistencia no válido." };
  }

  if (
    typeof latitud !== "number" ||
    typeof longitud !== "number" ||
    !Number.isFinite(latitud) ||
    !Number.isFinite(longitud)
  ) {
    return {
      success: false,
      error: "No se recibieron coordenadas GPS válidas. Activa el GPS de tu celular.",
    };
  }

  const adminClient = createAdminClient();

  // 1. Obtener configuración del taller
  const { data: config } = await adminClient
    .from("configuracion_taller")
    .select("*")
    .limit(1)
    .maybeSingle();

  const configTaller: ConfiguracionTallerRow = config ?? CONFIG_TALLER_FALLBACK();

  if (!configTaller.checado_web_habilitado) {
    return {
      success: false,
      error: "El checado web está desactivado por el administrador.",
    };
  }

  // 2. Evaluar distancia respecto al taller principal
  const distanciaTaller = await calcularDistanciaMetros(
    latitud,
    longitud,
    Number(configTaller.latitud),
    Number(configTaller.longitud)
  );

  const radioTaller = configTaller.radio_tolerancia_metros || 150;
  let esValido = distanciaTaller <= radioTaller;
  let esViaje = false;
  let lugarNombre = configTaller.nombre_taller;
  let distanciaFinal = distanciaTaller;
  let permisoViajeId: string | null = null;

  // 3. Si está fuera del taller principal, evaluar permisos de viaje activos del empleado autenticado
  if (!esValido) {
    const hoyStr = obtenerFechaHoyMerida();
    const { data: permisosViaje } = await adminClient
      .from("ubicaciones_extraordinarias")
      .select("*")
      .eq("empleado_id", emp.id)
      .eq("activo", true)
      .lte("fecha_inicio", hoyStr)
      .gte("fecha_fin", hoyStr);

    for (const p of permisosViaje || []) {
      const d = await calcularDistanciaMetros(
        latitud,
        longitud,
        Number(p.latitud),
        Number(p.longitud)
      );
      const radioPermiso = p.radio_tolerancia_metros || 200;

      if (d <= radioPermiso) {
        esValido = true;
        esViaje = true;
        lugarNombre = `${p.nombre_lugar} (${p.motivo})`;
        distanciaFinal = d;
        permisoViajeId = p.id;
        break;
      }
    }
  }

  if (!esValido) {
    return {
      success: false,
      fueraDeRango: true,
      distanciaMetros: distanciaTaller,
      radioPermitido: radioTaller,
      error: `Te encuentras a ${distanciaTaller}m del taller y no estás dentro de ninguna ubicación autorizada por viaje de negocios.`,
    };
  }

  // 4. Verificación Biométrica Facial Face ID (fail-closed)
  let validacionIdentidad = fotoBase64 ? "BIOMETRIA_FOTOGRAFICA" : "PIN_GPS";
  let similitudFacialRegistrada: number | null = null;
  let distanciaEuclidianaRegistrada: number | null = null;

  const biometria = await obtenerBiometriaFacialInterno(emp.id);
  if (biometria.error) {
    return {
      success: false,
      fraudeFacial: true,
      error:
        "No fue posible verificar tu perfil Face ID en este momento. Intenta de nuevo en unos segundos.",
    };
  }

  if (biometria.enrolado && biometria.descriptor && biometria.descriptor.length === 128) {
    if (
      !Array.isArray(descriptorEnVivo) ||
      descriptorEnVivo.length !== 128 ||
      !descriptorEnVivo.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return {
        success: false,
        fraudeFacial: true,
        error: `Verificación Face ID requerida: El trabajador ${emp.nombre} ${emp.apellidos} tiene enrolamiento biométrico facial obligatorio. Enciende tu cámara para validar tu rostro.`,
      };
    }

    const comparacion = compararDescriptoresFaciales(biometria.descriptor, descriptorEnVivo);
    similitudFacialRegistrada = Math.round(comparacion.porcentajeSimilitud);
    distanciaEuclidianaRegistrada = Number(comparacion.distanciaEuclidiana.toFixed(4));

    if (!comparacion.coincide) {
      return {
        success: false,
        fraudeFacial: true,
        similitudFacial: similitudFacialRegistrada,
        error: `Alerta Anti-Fraude: El rostro capturado no coincide con el Face ID registrado de ${emp.nombre} (Similitud: ${similitudFacialRegistrada}%, requerido mínimo ${Math.round(UMBRAL_SIMILITUD_MATCH)}%). Marcaje rechazado por seguridad.`,
      };
    }

    validacionIdentidad = "FACE_ID_BIOMETRICO_VERIFICADO";
  } else if (
    Array.isArray(descriptorEnVivo) &&
    descriptorEnVivo.length === 128 &&
    fotoBase64
  ) {
    const enrollRes = await guardarBiometriaFacialInterno({
      empleadoId: emp.id,
      descriptor: descriptorEnVivo,
      fotoThumbnail: fotoBase64,
      permitirSobrescritura: false,
    });
    if (enrollRes.success) {
      validacionIdentidad = "FACE_ID_PRIMER_ENROLAMIENTO";
      revalidatePath("/empleados");
    }
  }

  // 5. Guardar evento de asistencia con idempotencia
  const ahora = new Date();
  const fechaStr = ahora.toISOString();
  const minutoVentana = fechaStr.slice(0, 16);
  const hashString = `${emp.id}:${tipoEvento}:${minutoVentana}`;
  const hashEvento = crypto.createHash("sha256").update(hashString).digest("hex");

  const metadatos = {
    origen: "WEB_MOVIL",
    es_viaje_extraordinario: esViaje,
    permiso_viaje_id: permisoViajeId,
    lugar_autorizado: lugarNombre,
    latitud,
    longitud,
    distancia_metros: distanciaFinal,
    fecha_cliente: fechaStr,
    foto_verificacion: fotoBase64 || null,
    validacion_identidad: validacionIdentidad,
    similitud_facial: similitudFacialRegistrada,
    distancia_euclidiana: distanciaEuclidianaRegistrada,
    prueba_de_vida: pruebaDeVidaExitosa ?? Boolean(fotoBase64),
  };

  const { data: nuevaAsistencia, error: insertError } = await adminClient
    .from("asistencias")
    .insert({
      empleado_id: emp.id,
      hash_evento: hashEvento,
      fecha_hora: fechaStr,
      tipo_evento_original: tipoEvento,
      metodo_registro: "WEB",
      metadatos_origen: metadatos as unknown as Json,
      estado: "REGISTRADA",
    })
    .select("*")
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      return {
        success: false,
        error:
          "Ya registraste este marcaje hace un instante. Espera un momento antes de volver a checar.",
      };
    }
    return {
      success: false,
      error: "Ocurrió un error al guardar tu asistencia en el sistema.",
    };
  }

  const nombresEventos: Record<TipoEventoChecador, string> = {
    ENTRADA: "Hora de Entrada",
    SALIDA: "Hora de Salida",
    INICIO_DESCANSO: "Inicio de Descanso",
    FIN_DESCANSO: "Fin de Descanso",
  };

  return {
    success: true,
    esViaje,
    message: esViaje
      ? `${nombresEventos[tipoEvento]} registrada en sede de viaje: ${lugarNombre} (${distanciaFinal}m).`
      : `${nombresEventos[tipoEvento]} registrada con éxito (${distanciaFinal}m del taller).`,
    asistencia: nuevaAsistencia,
  };
}

/**
 * Consulta los marcajes del día actual del empleado autenticado en America/Merida.
 */
export async function obtenerMarcajesDelDia(): Promise<{
  success: boolean;
  marcajes: AsistenciaRow[];
  error?: string;
  unauthorized?: boolean;
}> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return {
      success: false,
      unauthorized: true,
      error: sesion.error,
      marcajes: [],
    };
  }

  const adminClient = createAdminClient();
  const { inicioUtc, finUtc } = obtenerRangoDiaMeridaEnUtc();

  const { data, error } = await adminClient
    .from("asistencias")
    .select("*")
    .eq("empleado_id", sesion.empleado.id)
    .gte("fecha_hora", inicioUtc)
    .lte("fecha_hora", finUtc)
    .order("fecha_hora", { ascending: false });

  if (error || !data) {
    return { success: false, marcajes: [], error: "No se pudieron consultar tus marcajes." };
  }
  return { success: true, marcajes: data };
}

/**
 * Solicita una incidencia (vacaciones, falta justificada, permiso, incapacidad)
 * exclusivamente para el empleado autenticado en el servidor.
 */
export async function registrarIncidencia(params: {
  tipo: TipoIncidencia;
  fechaInicio: string;
  fechaFin: string;
  motivo: string;
  archivoBase64?: string;
  archivoNombre?: string;
  consentimientoSalud?: boolean;
}): Promise<{
  success: boolean;
  message?: string;
  error?: string;
  unauthorized?: boolean;
  incidencia?: IncidenciaRow;
}> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return { success: false, unauthorized: true, error: sesion.error };
  }

  const empleadoId = sesion.empleado.id;

  // 1. Validación de esquema con Zod (sin aceptar empleadoId desde el cliente)
  const validacion = IncidenciaFormSchema.safeParse({
    tipo: params.tipo,
    fechaInicio: params.fechaInicio,
    fechaFin: params.fechaFin,
    motivo: params.motivo,
    consentimientoSalud: params.consentimientoSalud,
  });

  if (!validacion.success) {
    const errorMsg = validacion.error.issues[0]?.message || "Datos de solicitud inválidos.";
    return { success: false, error: errorMsg };
  }

  const adminClient = createAdminClient();
  const hoyMerida = obtenerFechaHoyMerida();
  const esExtemporanea = compararFechasCalendario(params.fechaInicio, hoyMerida) < 0;

  // 2. Reglas específicas para justificantes de salud
  if (params.tipo === "INCAPACIDAD") {
    if (!params.archivoBase64) {
      return {
        success: false,
        error:
          "Para solicitar incapacidad médica del IMSS es obligatorio adjuntar el documento justificante (JPG, PNG o PDF).",
      };
    }
    if (!params.consentimientoSalud) {
      return {
        success: false,
        error:
          "Debes autorizar el consentimiento para el tratamiento confidencial de tu documento de salud.",
      };
    }
  }

  // 3. Procesamiento y subida segura del justificante a Storage privado bajo el empleado autenticado
  let documentoPath: string | null = null;
  let documentoNombreOriginal: string | null = null;
  let documentoHash: string | null = null;
  let documentoBytes: number | null = null;
  let documentoMime: string | null = null;
  let documentoEstado: "SIN_DOCUMENTO" | "PENDIENTE_REVISION" = "SIN_DOCUMENTO";

  if (params.archivoBase64) {
    const base64Limpio = params.archivoBase64.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(base64Limpio, "base64");
    documentoBytes = buffer.length;

    if (documentoBytes > 5 * 1024 * 1024) {
      return {
        success: false,
        error: "El archivo adjunto excede el tamaño máximo permitido de 5 MB.",
      };
    }

    const checkMagic = validarMagicBytesArchivo(buffer);
    if (!checkMagic.valido || !checkMagic.mimeDetectado || !checkMagic.extensionSugerida) {
      return {
        success: false,
        error: checkMagic.error || "Formato de archivo no admitido.",
      };
    }

    documentoMime = checkMagic.mimeDetectado;
    documentoNombreOriginal =
      params.archivoNombre?.slice(0, 150) || `justificante.${checkMagic.extensionSugerida}`;
    documentoHash = crypto.createHash("sha256").update(buffer).digest("hex");
    documentoPath = `${empleadoId}/${crypto.randomUUID()}.${checkMagic.extensionSugerida}`;
    documentoEstado = "PENDIENTE_REVISION";

    const { error: uploadError } = await adminClient.storage
      .from("justificantes-medicos")
      .upload(documentoPath, buffer, {
        contentType: checkMagic.mimeDetectado,
        upsert: false,
      });

    if (uploadError) {
      return {
        success: false,
        error: "No se pudo almacenar el documento médico de forma segura. Intenta de nuevo.",
      };
    }
  }

  // 4. Cálculo de días solicitados efectivos (Art. 74 y descanso semanal)
  let diasEfectivos = calcularDiasEntreFechas(params.fechaInicio, params.fechaFin);
  if (params.tipo === "VACACIONES") {
    try {
      const { data: diasHabiles, error: rpcErr } = await adminClient.rpc(
        "dias_habiles_vacaciones",
        {
          fecha_inicio: params.fechaInicio,
          fecha_fin: params.fechaFin,
        }
      );
      if (!rpcErr && typeof diasHabiles === "number") {
        diasEfectivos = diasHabiles;
      }
    } catch {
      // Tolerante si la función de vacaciones aún no está compilada
    }
  }

  // 5. Inserción protegida en la base de datos usando exclusivamente empleadoId de sesión
  const ahora = new Date().toISOString();
  const { data, error } = await adminClient
    .from("incidencias_empleado")
    .insert({
      empleado_id: empleadoId,
      tipo: params.tipo,
      fecha_inicio: params.fechaInicio,
      fecha_fin: params.fechaFin,
      motivo: params.motivo.trim(),
      estado: "PENDIENTE",
      extemporanea: esExtemporanea,
      dias_solicitados_efectivos: diasEfectivos,
      documento_path: documentoPath,
      documento_nombre_original: documentoNombreOriginal,
      documento_hash_sha256: documentoHash,
      documento_tamano_bytes: documentoBytes,
      documento_mime: documentoMime,
      documento_estado: documentoEstado,
      consentimiento_salud_aceptado: Boolean(params.consentimientoSalud),
      consentimiento_salud_fecha: params.consentimientoSalud ? ahora : null,
    })
    .select("*")
    .single();

  if (error || !data) {
    return { success: false, error: "No se pudo registrar la solicitud en el sistema." };
  }

  return {
    success: true,
    message: esExtemporanea
      ? "Tu solicitud de incapacidad retroactiva fue registrada con éxito y enviada a revisión administrativa."
      : "Tu solicitud fue enviada a la administración para su revisión.",
    incidencia: data,
  };
}

/**
 * Obtiene el historial de incidencias exclusivamente del empleado autenticado.
 */
export async function obtenerIncidenciasEmpleado(): Promise<{
  success: boolean;
  incidencias: IncidenciaRow[];
  error?: string;
  unauthorized?: boolean;
}> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return {
      success: false,
      unauthorized: true,
      error: sesion.error,
      incidencias: [],
    };
  }

  const adminClient = createAdminClient();

  const { data, error } = await adminClient
    .from("incidencias_empleado")
    .select("*")
    .eq("empleado_id", sesion.empleado.id)
    .order("fecha_creacion", { ascending: false })
    .limit(20);

  if (error || !data) {
    return { success: false, incidencias: [], error: "No se pudo consultar tu historial." };
  }
  return { success: true, incidencias: data };
}

export interface FaltaDetectada {
  fecha: string; // YYYY-MM-DD
  fechaFormateada: string;
  diaSemana: string;
  turno: string;
  motivoSugerido: string;
}

/**
 * Detecta inasistencias injustificadas del empleado autenticado en los últimos 30 días laborales.
 */
export async function obtenerFaltasDetectadasEmpleado(): Promise<{
  success: boolean;
  faltas: FaltaDetectada[];
  error?: string;
  unauthorized?: boolean;
}> {
  const sesion = await obtenerEmpleadoAutenticado({ requireWebCheckin: true });
  if (!sesion.ok) {
    return {
      success: false,
      unauthorized: true,
      error: sesion.error,
      faltas: [],
    };
  }

  const empleadoId = sesion.empleado.id;

  try {
    const adminClient = createAdminClient();
    const hoyMerida = obtenerFechaHoyMerida();
    const horario = await obtenerHorarioLaboralConfig();

    const hace30Dias = new Date();
    hace30Dias.setDate(hace30Dias.getDate() - 30);
    const hace30DiasStr = obtenerFechaHoyMerida(hace30Dias);

    const { data: festivos } = await adminClient
      .from("dias_festivos_oficiales")
      .select("fecha")
      .gte("fecha", hace30DiasStr)
      .lte("fecha", hoyMerida);

    const festivosSet = new Set((festivos || []).map((f) => f.fecha));

    const fechaInicioIso = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    const { data: asistencias } = await adminClient
      .from("asistencias")
      .select("fecha_hora")
      .eq("empleado_id", empleadoId)
      .gte("fecha_hora", fechaInicioIso);

    const diasConAsistencia = new Set<string>();
    if (asistencias) {
      for (const a of asistencias) {
        diasConAsistencia.add(obtenerFechaHoyMerida(a.fecha_hora));
      }
    }

    const { data: incidencias } = await adminClient
      .from("incidencias_empleado")
      .select("fecha_inicio, fecha_fin, estado")
      .eq("empleado_id", empleadoId)
      .in("estado", ["APROBADA", "PENDIENTE"]);

    const diasConIncidencia = new Set<string>();
    if (incidencias) {
      for (const inc of incidencias) {
        const actual = new Date(inc.fecha_inicio + "T12:00:00Z");
        const fin = new Date(inc.fecha_fin + "T12:00:00Z");
        while (actual <= fin) {
          diasConIncidencia.add(actual.toISOString().slice(0, 10));
          actual.setDate(actual.getDate() + 1);
        }
      }
    }

    const faltasDetectadas: FaltaDetectada[] = [];
    const DIAS_NOMBRES = [
      "Domingo",
      "Lunes",
      "Martes",
      "Miércoles",
      "Jueves",
      "Viernes",
      "Sábado",
    ];

    for (let offset = 1; offset <= 30; offset++) {
      const fechaCursor = new Date();
      fechaCursor.setDate(fechaCursor.getDate() - offset);
      const fechaStr = obtenerFechaHoyMerida(fechaCursor);

      if (festivosSet.has(fechaStr)) continue;

      const diaSemanaNum = fechaCursor.getDay();
      const diasDescanso = horario.finDeSemana.diasDescanso || [
        horario.finDeSemana.diaDescansoSemanal,
      ];
      if (diasDescanso.includes(diaSemanaNum)) continue;

      let esLaborable = false;
      let turno = "";

      if ((horario.semanal.dias || []).includes(diaSemanaNum)) {
        esLaborable = true;
        turno = `${horario.semanal.horaEntrada} a ${horario.semanal.horaSalida}`;
      } else if ((horario.finDeSemana.dias || []).includes(diaSemanaNum)) {
        esLaborable = true;
        turno = `${horario.finDeSemana.horaEntradaSabado} a ${horario.finDeSemana.horaSalidaSabado}`;
      }

      if (!esLaborable) continue;
      if (diasConAsistencia.has(fechaStr)) continue;
      if (diasConIncidencia.has(fechaStr)) continue;

      const diaNombre = DIAS_NOMBRES[diaSemanaNum];
      const fechaFormateada = fechaCursor.toLocaleDateString("es-MX", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "America/Merida",
      });

      faltasDetectadas.push({
        fecha: fechaStr,
        fechaFormateada:
          fechaFormateada.charAt(0).toUpperCase() + fechaFormateada.slice(1),
        diaSemana: diaNombre,
        turno,
        motivoSugerido: `Justificación de inasistencia del ${diaNombre} ${fechaStr}`,
      });
    }

    return { success: true, faltas: faltasDetectadas };
  } catch (err) {
    console.error("[Checador] Error al detectar faltas del empleado:", err);
    return {
      success: false,
      faltas: [],
      error: "No fue posible analizar tus inasistencias recientes.",
    };
  }
}
