import {
  ESTADOS_EVENTO_INTERVENCION,
  MAX_EVENTOS_REPROCESO,
  resolverEventoBiometricoAdminSchema,
  type AccionResolucionEvento,
  type ConsultarEventosBiometricosInput,
  type EstadoEventoIntervencion,
  type ResolverEventoBiometricoAdminInput,
} from "@/lib/validaciones/eventos-biometricos.schema";
import type {
  EstadoInterpretadoEventoBiometrico,
  EstadoProcesamientoEventoBiometrico,
} from "@/types/database.types";
import type { EventoBiometricoAdminItem } from "./actions";

export type FiltroEstadoBandeja = "TODOS" | EstadoEventoIntervencion;

export interface FiltrosBandejaEventosState {
  estado: FiltroEstadoBandeja;
  dispositivoId: string;
  codigoBiometrico: string;
  fechaDesde: string;
  fechaHasta: string;
}

export const FILTROS_BANDEJA_INICIALES: FiltrosBandejaEventosState = {
  estado: "TODOS",
  dispositivoId: "todos",
  codigoBiometrico: "",
  fechaDesde: "",
  fechaHasta: "",
};

const ESTADOS_TERMINALES: ReadonlySet<EstadoProcesamientoEventoBiometrico> = new Set([
  "PROYECTADO",
  "PRUEBA_PRECORTE",
  "DESCARTADO_DUPLICADO",
  "RECHAZADO",
]);

const PREFIJOS_MOTIVO_PRECORTE = [
  "EVENTO_PRUEBA_HISTORICA",
  "RETRANSMISION_PRUEBA_HISTORICA",
  "EVENTO_ANTERIOR_A_INICIO_OPERACION",
  "DISPOSITIVO_EN_MODO_SOLO_LEDGER",
];

export function esEventoHistoricoOExcluido(
  evento: Pick<EventoBiometricoAdminItem, "estado_procesamiento" | "motivo_revision">
): boolean {
  if (evento.estado_procesamiento === "PRUEBA_PRECORTE") {
    return true;
  }
  const motivo = evento.motivo_revision ?? "";
  return PREFIJOS_MOTIVO_PRECORTE.some((prefijo) => motivo.startsWith(prefijo));
}

/**
 * Determina si un evento puede ofrecer acción de reprocesamiento desde la UI.
 * Reglas:
 * - Nunca eventos PROYECTADO o con asistencia_id.
 * - Nunca estados terminales ni eventos históricos excluidos/precorte.
 * - Nunca PENDIENTE_REVISION (requiere resolución administrativa explícita).
 * - PENDIENTE_CONFIGURACION solo si el administrador habilita explícitamente el modo de reproceso de configuración.
 */
export function esEventoElegibleReproceso(
  evento: Pick<
    EventoBiometricoAdminItem,
    "estado_procesamiento" | "asistencia_id" | "motivo_revision"
  >,
  permitirReprocesoConfig = false
): boolean {
  if (evento.estado_procesamiento === "PROYECTADO" || evento.asistencia_id !== null) {
    return false;
  }
  if (ESTADOS_TERMINALES.has(evento.estado_procesamiento)) {
    return false;
  }
  if (esEventoHistoricoOExcluido(evento)) {
    return false;
  }
  if (evento.estado_procesamiento === "PENDIENTE_REVISION") {
    return false;
  }
  if (evento.estado_procesamiento === "PENDIENTE_CONFIGURACION") {
    return permitirReprocesoConfig === true;
  }
  return (
    evento.estado_procesamiento === "RECIBIDO" ||
    evento.estado_procesamiento === "ERROR_PROCESAMIENTO"
  );
}

/**
 * La resolución administrativa solo se habilita para eventos en `PENDIENTE_REVISION`.
 * `PENDIENTE_CONFIGURACION`, `RECIBIDO`, `PROYECTADO`, `PRUEBA_PRECORTE` y demás estados quedan bloqueados.
 */
export function esEventoElegibleResolucionAdmin(
  evento: Pick<EventoBiometricoAdminItem, "estado_procesamiento" | "motivo_revision">
): boolean {
  if (esEventoHistoricoOExcluido(evento)) {
    return false;
  }
  return evento.estado_procesamiento === "PENDIENTE_REVISION";
}

/**
 * En la bandeja F7.4b está prohibido seleccionar arbitrariamente un empleado o crear vinculaciones.
 * Por ello `APROBAR_PROYECCION` solo es elegible cuando T2 ya resolvió `empleado_id` (ej. debounce 60s).
 */
export function puedeAprobarProyeccionSinOverride(
  evento: Pick<
    EventoBiometricoAdminItem,
    "estado_procesamiento" | "empleado_id" | "motivo_revision"
  >
): boolean {
  return esEventoElegibleResolucionAdmin(evento) && Boolean(evento.empleado_id);
}

/**
 * Construye los parámetros exactos para `consultarEventosBiometricosPendientes`.
 * Conserva `codigoBiometrico` estrictamente como cadena literal (`"1"`, `"01"`, `"001"`).
 */
export function construirFiltrosConsultaEventos(
  filtros: FiltrosBandejaEventosState,
  pagina: number,
  tamanoPagina: number
): ConsultarEventosBiometricosInput {
  const estados: EstadoEventoIntervencion[] =
    filtros.estado === "TODOS"
      ? [...ESTADOS_EVENTO_INTERVENCION]
      : [filtros.estado];

  return {
    pagina: Math.max(1, Math.trunc(pagina)),
    tamanoPagina,
    estados,
    dispositivoId:
      filtros.dispositivoId && filtros.dispositivoId !== "todos"
        ? filtros.dispositivoId
        : null,
    codigoBiometrico:
      filtros.codigoBiometrico.length > 0 ? filtros.codigoBiometrico : null,
    fechaDesde: filtros.fechaDesde.trim() || null,
    fechaHasta: filtros.fechaHasta.trim() || null,
  };
}

/**
 * Valida y acota una selección de lote para `reprocesarEventosBiometricos` (máximo 50).
 */
export function validarLoteReprocesoUi(
  eventoIds: readonly string[],
  eventosPorId: ReadonlyMap<string, EventoBiometricoAdminItem>,
  permitirReprocesoConfig: boolean
):
  | { ok: true; eventoIds: string[]; permitirReprocesoConfig: boolean }
  | { ok: false; error: string } {
  const unicos = Array.from(new Set(eventoIds));
  if (unicos.length === 0) {
    return { ok: false, error: "Selecciona al menos un evento elegible para reprocesar." };
  }
  if (unicos.length > MAX_EVENTOS_REPROCESO) {
    return {
      ok: false,
      error: `Solo se permite reprocesar un máximo de ${MAX_EVENTOS_REPROCESO} eventos por lote.`,
    };
  }

  const elegibles = unicos.filter((id) => {
    const ev = eventosPorId.get(id);
    return ev ? esEventoElegibleReproceso(ev, permitirReprocesoConfig) : false;
  });

  if (elegibles.length === 0) {
    return {
      ok: false,
      error:
        "Ninguno de los eventos seleccionados es elegible para reprocesamiento bajo las reglas actuales.",
    };
  }

  return {
    ok: true,
    eventoIds: elegibles,
    permitirReprocesoConfig,
  };
}

/**
 * Valida y construye el payload estricto para `resolverEventoBiometricoAdmin`.
 * Jamás incluye `perfilAdminId` ni permite seleccionar un empleado arbitrario.
 */
export function construirPayloadResolucionAdmin(params: {
  evento: Pick<
    EventoBiometricoAdminItem,
    "id" | "estado_procesamiento" | "empleado_id" | "motivo_revision"
  >;
  accion: AccionResolucionEvento;
  motivo: string;
  confirmado: boolean;
}): { ok: true; payload: ResolverEventoBiometricoAdminInput } | { ok: false; error: string } {
  const { evento, accion, motivo, confirmado } = params;

  if (!esEventoElegibleResolucionAdmin(evento)) {
    return {
      ok: false,
      error: `El evento en estado ${evento.estado_procesamiento} no admite resolución administrativa ordinaria.`,
    };
  }

  if (accion === "APROBAR_PROYECCION" && !evento.empleado_id) {
    return {
      ok: false,
      error:
        "Este evento no tiene un empleado resuelto mediante vinculación activa. No se permite asignar empleados arbitrariamente desde la bandeja.",
    };
  }

  if (!confirmado) {
    return {
      ok: false,
      error: "Debes confirmar expresamente la resolución administrativa antes de ejecutarla.",
    };
  }

  const candidato: ResolverEventoBiometricoAdminInput = {
    eventoId: evento.id,
    accion,
    motivo,
    empleadoOverrideId: null,
    tipoEventoOverride: null,
  };

  const validado = resolverEventoBiometricoAdminSchema.safeParse(candidato);
  if (!validado.success) {
    return {
      ok: false,
      error:
        validado.error.issues[0]?.message ||
        "Verifica los datos de la resolución administrativa.",
    };
  }

  return { ok: true, payload: candidato };
}

export function etiquetaEstadoEvento(estado: EstadoProcesamientoEventoBiometrico): {
  label: string;
  variant: "default" | "success" | "warning" | "danger" | "outline";
} {
  switch (estado) {
    case "RECIBIDO":
      return { label: "Recibido", variant: "outline" };
    case "PENDIENTE_REVISION":
      return { label: "Pendiente revisión", variant: "warning" };
    case "PENDIENTE_CONFIGURACION":
      return { label: "Pendiente config.", variant: "default" };
    case "ERROR_PROCESAMIENTO":
      return { label: "Error proceso", variant: "danger" };
    case "PROYECTADO":
      return { label: "Proyectado", variant: "success" };
    case "PRUEBA_PRECORTE":
      return { label: "Precorte histórico", variant: "default" };
    case "DESCARTADO_DUPLICADO":
      return { label: "Descartado dup.", variant: "default" };
    case "RECHAZADO":
      return { label: "Rechazado", variant: "danger" };
    default:
      return { label: estado, variant: "default" };
  }
}

export function etiquetaTipoMarcacion(tipo: EstadoInterpretadoEventoBiometrico): string {
  switch (tipo) {
    case "ENTRADA":
      return "Entrada";
    case "SALIDA":
      return "Salida";
    case "INICIO_DESCANSO":
      return "Inicio descanso";
    case "FIN_DESCANSO":
      return "Fin descanso";
    case "ESTADO_DESCONOCIDO":
      return "Estado desconocido";
    case "ERROR_PARSEO":
      return "Error de parseo";
    default:
      return tipo;
  }
}

export function formatearFechaHoraMerida(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Merida",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatearFechaHoraCortaMerida(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Merida",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
