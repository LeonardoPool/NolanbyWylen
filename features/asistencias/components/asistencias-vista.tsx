"use client";

import * as React from "react";
import { useState, useTransition } from "react";
import {
  Clock,
  Calendar,
  Download,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  AlertCircle,
  Eye,
  X,
  Loader2,
  Camera,
  MapPin,
  Cpu,
  Edit3,
  Fingerprint,
  LogOut,
  ScanFace,
  ShieldCheck,
  TrendingUp,
  AlertTriangle,
  UserX,
  ChevronDown,
  Info,
  Building2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { notify } from "@/lib/feedback/toast";
import {
  obtenerAsistenciasPeriodo,
  registrarMarcajeManual,
  registrarSalidaManualJornada,
  type JornadaEmpleadoCompleta,
  type ResumenSemanalLFT,
} from "../actions";
import type { EventoAsistenciaSimple } from "@/lib/lft/calculo-horas";
import { clasificarOrigenMarcaje } from "@/lib/asistencias/origen-marcaje";
import type { EmpleadoRow } from "@/features/empleados/actions";
import {
  obtenerFechaHoyMerida,
  obtenerHoraMerida,
  obtenerMinutosDelDiaMerida,
  formatearHoraMerida,
  obtenerRangoPeriodoMerida,
  formatearHorasDecimales,
  formatearMinutosAHoras,
} from "@/lib/utils/fechas-laborales";

const MINUTOS_HABILITACION_SALIDA_MANUAL = 18 * 60 + 30; // 18:30 America/Merida

interface AsistenciasVistaProps {
  jornadasIniciales: JornadaEmpleadoCompleta[];
  resumenInicial: ResumenSemanalLFT;
  empleados: EmpleadoRow[];
  fechaInicioDefault: string;
  fechaFinDefault: string;
  esAdmin?: boolean;
  hoyMeridaInicial?: string;
  minutosMeridaInicial?: number;
}

export function AsistenciasVista({
  jornadasIniciales,
  resumenInicial,
  empleados,
  fechaInicioDefault,
  fechaFinDefault,
  esAdmin = false,
  hoyMeridaInicial,
  minutosMeridaInicial,
}: AsistenciasVistaProps) {
  const [jornadas, setJornadas] = useState<JornadaEmpleadoCompleta[]>(jornadasIniciales);
  const [resumen, setResumen] = useState<ResumenSemanalLFT>(resumenInicial);

  // Filtros
  const [fechaInicio, setFechaInicio] = useState(fechaInicioDefault);
  const [fechaFin, setFechaFin] = useState(fechaFinDefault);
  const [empleadoSeleccionado, setEmpleadoSeleccionado] = useState("todos");
  const [puestoSeleccionado, setPuestoSeleccionado] = useState("todos");
  const [busquedaTexto, setBusquedaTexto] = useState("");
  const [filtroRapido, setFiltroRapido] = useState<"hoy" | "semana" | "quincena" | "mes" | "custom">("quincena");
  const [filtroEstadoJornada, setFiltroEstadoJornada] = useState<string>("todos");

  // Diálogo / Modal de detalle de retardos
  const [modalRetardosAbierto, setModalRetardosAbierto] = useState(false);

  // Obtener áreas / puestos únicos existentes en la base de datos a partir del catálogo
  const puestosUnicos = React.useMemo(() => {
    const setPuestos = new Set<string>();
    empleados.forEach((e) => {
      if (e.puesto && e.puesto.trim()) {
        setPuestos.add(e.puesto.trim());
      }
    });
    return Array.from(setPuestos).sort((a, b) => a.localeCompare(b));
  }, [empleados]);

  const [isPendingFilter, startFilterTransition] = useTransition();

  // Modal Marcaje Manual
  const [modalManual, setModalManual] = useState(false);
  const [isPendingManual, startManualTransition] = useTransition();
  const [manualEmpId, setManualEmpId] = useState(empleados[0]?.id || "");
  const [manualFecha, setManualFecha] = useState(obtenerFechaHoyMerida());
  const [manualHora, setManualHora] = useState(obtenerHoraMerida());
  const [manualTipo, setManualTipo] = useState<"ENTRADA" | "INICIO_DESCANSO" | "FIN_DESCANSO" | "SALIDA">("ENTRADA");
  const [manualMotivo, setManualMotivo] = useState("");

  // Modal confirmación de salida manual rápida (>= 18:30 America/Merida)
  const [jornadaSalidaManual, setJornadaSalidaManual] = useState<JornadaEmpleadoCompleta | null>(null);
  const [motivoSalidaManual, setMotivoSalidaManual] = useState(
    "Cierre manual administrativo de jornada abierta (posterior a 18:30)"
  );
  const [isPendingSalidaRapida, startTransitionSalidaRapida] = useTransition();
  const [relojMerida, setRelojMerida] = useState<{ hoy: string; minutos: number }>(() => ({
    hoy: hoyMeridaInicial || obtenerFechaHoyMerida(),
    minutos:
      typeof minutosMeridaInicial === "number"
        ? minutosMeridaInicial
        : obtenerMinutosDelDiaMerida(new Date()),
  }));

  React.useEffect(() => {
    const actualizarReloj = () => {
      const ahora = new Date();
      setRelojMerida({
        hoy: obtenerFechaHoyMerida(ahora),
        minutos: obtenerMinutosDelDiaMerida(ahora),
      });
    };
    actualizarReloj();
    const timer = setInterval(actualizarReloj, 30000);
    return () => clearInterval(timer);
  }, []);

  function puedeRegistrarSalidaRapida(j: JornadaEmpleadoCompleta): boolean {
    if (!esAdmin) return false;
    if (j.fecha !== relojMerida.hoy) return false;
    if (!j.entrada || Boolean(j.salida)) return false;
    if (j.estadoJornada !== "EN_CURSO") return false;
    return relojMerida.minutos >= MINUTOS_HABILITACION_SALIDA_MANUAL;
  }

  function abrirModalSalidaRapida(j: JornadaEmpleadoCompleta) {
    setMotivoSalidaManual("Cierre manual administrativo de jornada abierta (posterior a 18:30)");
    setJornadaSalidaManual(j);
  }

  function handleConfirmarSalidaRapida() {
    if (!jornadaSalidaManual) return;
    const objetivo = jornadaSalidaManual;
    startTransitionSalidaRapida(async () => {
      const res = await registrarSalidaManualJornada({
        empleadoId: objetivo.empleado.id,
        fecha: objetivo.fecha,
        motivo: motivoSalidaManual.trim(),
      });

      if (res.success) {
        notify.success(
          "Salida manual registrada",
          `${objetivo.empleado.nombre} ${objetivo.empleado.apellidos} — ${res.message || "Jornada cerrada correctamente."}`
        );
        setJornadaSalidaManual(null);
        ejecutarConsulta(fechaInicio, fechaFin, empleadoSeleccionado);
      } else {
        notify.error("No se pudo registrar la salida", res.error || "Verifica la jornada e intenta de nuevo.");
      }
    });
  }

  // Modal de Evidencias de Jornada Completa
  const [jornadaEvidenciasModal, setJornadaEvidenciasModal] = useState<JornadaEmpleadoCompleta | null>(null);
  const [fotoAmpliadaUrl, setFotoAmpliadaUrl] = useState<string | null>(null);

  // Aplicar filtros de fecha rápidos anclados a America/Merida
  function aplicarRangoRapido(tipo: "hoy" | "semana" | "quincena" | "mes") {
    setFiltroRapido(tipo);
    const mapeo = {
      hoy: "hoy" as const,
      semana: "semana_actual" as const,
      quincena: "quincena_actual" as const,
      mes: "mes_actual" as const,
    };
    const { fechaInicio: iniStr, fechaFin: finStr } = obtenerRangoPeriodoMerida(mapeo[tipo]);
    setFechaInicio(iniStr);
    setFechaFin(finStr);
    ejecutarConsulta(iniStr, finStr, empleadoSeleccionado);
  }

  function ejecutarConsulta(ini: string, fin: string, empId: string) {
    startFilterTransition(async () => {
      const res = await obtenerAsistenciasPeriodo({
        fechaInicio: ini,
        fechaFin: fin,
        empleadoId: empId,
      });

      if (res.success) {
        setJornadas(res.jornadas);
        setResumen(res.resumen);
      } else {
        notify.error("Error al consultar", res.error);
      }
    });
  }

  async function handleGuardarMarcajeManual(e: React.FormEvent) {
    e.preventDefault();
    if (!manualMotivo || manualMotivo.trim().length < 5) {
      notify.warning("Motivo obligatorio", "La normativa LFT exige especificar el motivo de la corrección manual.");
      return;
    }

    const formData = new FormData();
    formData.append("empleado_id", manualEmpId);
    formData.append("fecha", manualFecha);
    formData.append("hora", manualHora);
    formData.append("tipo_evento", manualTipo);
    formData.append("motivo_ajuste", manualMotivo.trim());

    startManualTransition(async () => {
      const res = await registrarMarcajeManual(formData);
      if (!res.success) {
        notify.error("Error al registrar", res.error);
        return;
      }

      notify.success("Marcaje Registrado", res.message);
      setModalManual(false);
      setManualMotivo("");
      ejecutarConsulta(fechaInicio, fechaFin, empleadoSeleccionado);
    });
  }

  // Filtrado local por texto de búsqueda, puesto y estado
  const jornadasFiltradas = React.useMemo(() => {
    return jornadas.filter((j) => {
      // Filtro por puesto / departamento
      if (puestoSeleccionado !== "todos") {
        if ((j.empleado.puesto || "").toLowerCase() !== puestoSeleccionado.toLowerCase()) {
          return false;
        }
      }

      // Filtro por estado de jornada (ej: incompletas, retardo, con horas extras)
      if (filtroEstadoJornada === "INCOMPLETA" && j.estadoJornada !== "INCOMPLETA") {
        return false;
      }
      if (filtroEstadoJornada === "RETARDO" && !j.esRetardo) {
        return false;
      }
      if (
        filtroEstadoJornada === "EXTRAS" &&
        !(
          (j.horasExtra ?? (j.horasExtraDobles + j.horasExtraTriples)) > 0
        )
      ) {
        return false;
      }
      if (
        filtroEstadoJornada === "EXCESO_8H" &&
        !((j.horasEfectivas ?? j.horasOrdinarias) > 8)
      ) {
        return false;
      }

      // Filtro por texto libre
      if (!busquedaTexto.trim()) return true;
      const q = busquedaTexto.toLowerCase();
      const nombreCompleto = `${j.empleado.nombre} ${j.empleado.apellidos}`.toLowerCase();
      return (
        nombreCompleto.includes(q) ||
        j.empleado.numero_empleado.toLowerCase().includes(q) ||
        (j.empleado.puesto || "").toLowerCase().includes(q)
      );
    });
  }, [jornadas, puestoSeleccionado, filtroEstadoJornada, busquedaTexto]);

  // Cálculo de alertas operativas para Supervisión de Cumplimiento Laboral
  const supervisionAlertas = React.useMemo(() => {
    const incompletas = jornadas.filter((j) => j.estadoJornada === "INCOMPLETA");
    const exceso8h = jornadas.filter((j) => (j.horasEfectivas ?? j.horasOrdinarias) > 8);
    const conHorasExtras = jornadas.filter(
      (j) => (j.horasExtra ?? (j.horasExtraDobles + j.horasExtraTriples)) > 0
    );
    const retardos = jornadas.filter((j) => j.esRetardo);
    const descansoPendiente = jornadas.filter(
      (j) => j.entrada && j.salida && !j.inicioDescanso && (j.horasEfectivas ?? j.horasOrdinarias) >= 6
    );

    return {
      incompletas,
      exceso8h,
      conHorasExtras,
      retardos,
      descansoPendiente,
    };
  }, [jornadas]);

  function formatearHora(isoStr?: string | null) {
    return formatearHoraMerida(isoStr);
  }

  function renderBadgeMetodo(ev: EventoAsistenciaSimple | null | undefined) {
    if (!ev) return null;
    const origen = clasificarOrigenMarcaje(ev);

    if (origen.codigo === "CHECADOR") {
      return (
        <span
          title={origen.descripcion}
          className="inline-flex items-center gap-1 text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"
        >
          <Fingerprint className="h-2.5 w-2.5 text-emerald-600" />
          {origen.etiqueta}
        </span>
      );
    }

    if (origen.codigo === "FACE_ID") {
      return (
        <span
          title={origen.descripcion}
          className="inline-flex items-center gap-1 text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap"
        >
          <ScanFace className="h-2.5 w-2.5 text-blue-600" />
          {origen.etiqueta}
        </span>
      );
    }

    if (origen.codigo === "WEB") {
      return (
        <span
          title={origen.descripcion}
          className="inline-flex items-center gap-1 text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 whitespace-nowrap"
        >
          <MapPin className="h-2.5 w-2.5 text-sky-600" />
          {origen.etiqueta}
        </span>
      );
    }

    if (origen.codigo === "MANUAL") {
      return (
        <span
          title={origen.descripcion}
          className="inline-flex items-center gap-1 text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap"
        >
          <Edit3 className="h-2.5 w-2.5 text-amber-600" />
          {origen.etiqueta}
        </span>
      );
    }

    return (
      <span
        title={origen.descripcion}
        className="inline-flex items-center gap-1 text-[9px] font-medium px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-700 border border-zinc-200 whitespace-nowrap"
      >
        <Cpu className="h-2.5 w-2.5 text-zinc-500" />
        {origen.etiqueta}
      </span>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 flex items-center gap-2">
            Control de asistencia y jornadas laborales
            <ShieldCheck className="h-5 w-5 text-zinc-600" />
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Registro cronológico de las jornadas, control de incidencias y cálculo de horas extraordinarias conforme a las reglas laborales aplicables.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => {
              setManualFecha(obtenerFechaHoyMerida());
              setManualHora(obtenerHoraMerida());
              setModalManual(true);
            }}
            className="rounded-xl text-xs bg-zinc-900 text-white hover:bg-zinc-800 shadow-sm cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 mr-1" strokeWidth={2} />
            + Marcaje Manual / Ajuste
          </Button>
        </div>
      </div>

      {/* Rediseño de Tarjetas KPI (6 Indicadores) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-3 xl:grid-cols-6">
        {/* KPI 01 — Jornadas registradas */}
        <Card
          onClick={() => setFiltroEstadoJornada("todos")}
          className="rounded-2xl border-zinc-200 bg-white shadow-2xs p-3.5 cursor-pointer hover:border-zinc-300 transition-all"
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">KPI 01</p>
            <Calendar className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <p className="text-2xl font-black text-zinc-900 mt-1 tracking-tight">{resumen.diasLaborados}</p>
          <p className="text-[10px] text-zinc-400 mt-1">Jornadas registradas</p>
        </Card>

        {/* KPI 02 — Horas efectivas (Usa minutos enteros si existen para evitar desvíos) */}
        <Card className="rounded-2xl border-zinc-200 bg-white shadow-2xs p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">KPI 02</p>
            <Clock className="h-3.5 w-3.5 text-blue-600" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-blue-950 mt-1 tracking-tight truncate">
            {resumen.minutosEfectivosTotales !== undefined
              ? formatearMinutosAHoras(resumen.minutosEfectivosTotales)
              : formatearHorasDecimales(resumen.horasEfectivasTotales ?? resumen.horasOrdinariasTotales)}
          </p>
          <p className="text-[10px] text-zinc-400 mt-1">Tiempo real trabajado</p>
        </Card>

        {/* KPI 03 — Horas ordinarias */}
        <Card className="rounded-2xl border-zinc-200 bg-white shadow-2xs p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">KPI 03</p>
            <Clock className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-zinc-900 mt-1 tracking-tight truncate">
            {resumen.minutosOrdinariosTotales !== undefined
              ? formatearMinutosAHoras(resumen.minutosOrdinariosTotales)
              : formatearHorasDecimales(resumen.horasOrdinariasTotales)}
          </p>
          <p className="text-[10px] text-zinc-400 mt-1">Jornada base estipulada</p>
        </Card>

        {/* KPI 04 — Horas extraordinarias (Naranja discreto) */}
        <Card
          onClick={() => setFiltroEstadoJornada(filtroEstadoJornada === "EXTRAS" ? "todos" : "EXTRAS")}
          className={`rounded-2xl border bg-white shadow-2xs p-3.5 cursor-pointer transition-all ${
            filtroEstadoJornada === "EXTRAS" ? "border-amber-400 ring-2 ring-amber-100" : "border-zinc-200 hover:border-amber-300"
          }`}
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-amber-700 uppercase tracking-wider">KPI 04</p>
            <TrendingUp className="h-3.5 w-3.5 text-amber-600" />
          </div>
          <p className="text-xl sm:text-2xl font-black text-amber-900 mt-1 tracking-tight truncate">
            {resumen.minutosExtraTotales !== undefined
              ? formatearMinutosAHoras(resumen.minutosExtraTotales)
              : formatearHorasDecimales(
                  resumen.horasExtraTotales ?? (resumen.horasExtraDoblesTotales + resumen.horasExtraTriplesTotales)
                )}
          </p>
          <p className="text-[10px] text-amber-700/80 mt-1">Tiempo extraordinario registrado</p>
        </Card>

        {/* KPI 05 — Incidencias de puntualidad */}
        <Card
          onClick={() => setModalRetardosAbierto(true)}
          className="rounded-2xl border-zinc-200 bg-white shadow-2xs p-3.5 cursor-pointer hover:border-zinc-300 transition-all group"
        >
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">KPI 05</p>
            <AlertCircle className="h-3.5 w-3.5 text-zinc-400 group-hover:text-blue-600 transition-colors" />
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <p className="text-2xl font-black text-zinc-900 tracking-tight">{resumen.totalRetardos}</p>
            <span className="text-[10px] text-blue-600 font-medium group-hover:underline">Ver detalle</span>
          </div>
          <p className="text-[10px] text-zinc-400 mt-1">Incidencias registradas</p>
        </Card>

        {/* KPI 06 — Inasistencias */}
        <Card className="rounded-2xl border-zinc-200 bg-white shadow-2xs p-3.5">
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">KPI 06</p>
            <UserX className="h-3.5 w-3.5 text-rose-500" />
          </div>
          <p className="text-2xl font-black text-zinc-900 mt-1 tracking-tight">
            {resumen.totalInasistencias ?? 0}
          </p>
          <p className="text-[10px] text-zinc-400 mt-1">Ausencias registradas</p>
        </Card>
      </div>

      {/* Alerta / Contador de Jornadas Incompletas (Mecanismo de Revisión) */}
      {(resumen.totalIncompletas || 0) > 0 && (
        <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-amber-900">
                {resumen.totalIncompletas} {resumen.totalIncompletas === 1 ? "jornada incompleta detectada" : "jornadas incompletas detectadas"}
              </span>
              <p className="text-[11px] text-amber-800/90 mt-0.5 leading-relaxed">
                Marcajes faltantes (sin salida final o sin completar descanso). Estas jornadas requieren supervisión y no deben confundirse con faltas laborales.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setFiltroEstadoJornada(filtroEstadoJornada === "INCOMPLETA" ? "todos" : "INCOMPLETA")
              }
              className={`rounded-xl text-xs h-7 px-3 border-amber-300 ${
                filtroEstadoJornada === "INCOMPLETA"
                  ? "bg-amber-600 text-white hover:bg-amber-700"
                  : "bg-white text-amber-900 hover:bg-amber-100/60"
              }`}
            >
              {filtroEstadoJornada === "INCOMPLETA" ? "Mostrar todas" : "Filtrar incompletas"}
            </Button>
          </div>
        </div>
      )}

      {/* Sección Secundaria: Supervisión de Jornadas */}
      <Card className="rounded-2xl border-zinc-200/90 bg-zinc-50/30 shadow-2xs overflow-hidden">
        <CardHeader className="p-3.5 pb-2 border-b border-zinc-100 flex flex-row items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <div>
              <CardTitle className="text-xs font-bold text-zinc-900">
                Supervisión de jornadas y cumplimiento laboral
              </CardTitle>
              <CardDescription className="text-[11px] text-zinc-500">
                Identificación de situaciones operativas y alertas preventivas en las jornadas del período.
              </CardDescription>
            </div>
          </div>
          <span className="text-[10px] text-zinc-400 font-medium hidden sm:inline-block">
            {jornadas.length} evaluadas
          </span>
        </CardHeader>
        <CardContent className="p-3.5 pt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            {/* Alerta 1: Jornadas Incompletas */}
            <div
              onClick={() =>
                setFiltroEstadoJornada(filtroEstadoJornada === "INCOMPLETA" ? "todos" : "INCOMPLETA")
              }
              className={`p-3 rounded-xl border transition-all cursor-pointer ${
                supervisionAlertas.incompletas.length > 0
                  ? "bg-white border-amber-200 hover:border-amber-300"
                  : "bg-white/60 border-zinc-100 text-zinc-400"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-zinc-800 text-[11px]">Marcajes incompletos</span>
                <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-amber-50 text-amber-700 border-amber-200 font-bold">
                  {supervisionAlertas.incompletas.length}
                </Badge>
              </div>
              <p className="text-[10px] text-zinc-500">
                {supervisionAlertas.incompletas.length > 0
                  ? "Falta salida o registro de descanso."
                  : "Todos los marcajes cerrados."}
              </p>
            </div>

            {/* Alerta 2: Horas extras acumuladas */}
            <div
              onClick={() =>
                setFiltroEstadoJornada(filtroEstadoJornada === "EXTRAS" ? "todos" : "EXTRAS")
              }
              className={`p-3 rounded-xl border transition-all cursor-pointer ${
                supervisionAlertas.conHorasExtras.length > 0
                  ? "bg-white border-zinc-200 hover:border-amber-300"
                  : "bg-white/60 border-zinc-100 text-zinc-400"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-zinc-800 text-[11px]">Con tiempo extraordinario</span>
                <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-zinc-100 text-zinc-800 border-zinc-200 font-bold">
                  {supervisionAlertas.conHorasExtras.length}
                </Badge>
              </div>
              <p className="text-[10px] text-zinc-500">
                Jornadas que extendieron su horario laboral programado.
              </p>
            </div>

            {/* Alerta 3: Jornadas > 8h */}
            <div
              onClick={() =>
                setFiltroEstadoJornada(filtroEstadoJornada === "EXCESO_8H" ? "todos" : "EXCESO_8H")
              }
              className={`p-3 rounded-xl border transition-all cursor-pointer ${
                supervisionAlertas.exceso8h.length > 0
                  ? "bg-white border-zinc-200 hover:border-blue-300"
                  : "bg-white/60 border-zinc-100 text-zinc-400"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-zinc-800 text-[11px]">Jornadas &gt; 8 horas</span>
                <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-blue-50 text-blue-700 border-blue-200 font-bold">
                  {supervisionAlertas.exceso8h.length}
                </Badge>
              </div>
              <p className="text-[10px] text-zinc-500">
                Supervisión de duración diaria conforme a contrato.
              </p>
            </div>

            {/* Alerta 4: Retardos detectados */}
            <div
              onClick={() =>
                setFiltroEstadoJornada(filtroEstadoJornada === "RETARDO" ? "todos" : "RETARDO")
              }
              className={`p-3 rounded-xl border transition-all cursor-pointer ${
                supervisionAlertas.retardos.length > 0
                  ? "bg-white border-zinc-200 hover:border-rose-300"
                  : "bg-white/60 border-zinc-100 text-zinc-400"
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-semibold text-zinc-800 text-[11px]">Retardos en entrada</span>
                <Badge variant="outline" className="text-[10px] h-4 px-1.5 bg-rose-50 text-rose-700 border-rose-200 font-bold">
                  {supervisionAlertas.retardos.length}
                </Badge>
              </div>
              <p className="text-[10px] text-zinc-500">
                Entradas posteriores a los 15 min de tolerancia.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Barra de Filtros y Búsqueda */}
      <Card className="rounded-2xl border-zinc-200 shadow-2xs">
        <CardContent className="p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {/* Botones de Rango Rápido */}
            <div className="flex items-center gap-1 bg-zinc-100/90 p-1 rounded-xl border border-zinc-200/60 text-xs">
              <button
                type="button"
                onClick={() => aplicarRangoRapido("hoy")}
                className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                  filtroRapido === "hoy" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Hoy
              </button>
              <button
                type="button"
                onClick={() => aplicarRangoRapido("semana")}
                className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                  filtroRapido === "semana" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Esta semana
              </button>
              <button
                type="button"
                onClick={() => aplicarRangoRapido("quincena")}
                className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                  filtroRapido === "quincena" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Quincena actual
              </button>
              <button
                type="button"
                onClick={() => aplicarRangoRapido("mes")}
                className={`px-2.5 py-1 rounded-lg font-medium transition-all ${
                  filtroRapido === "mes" ? "bg-white text-zinc-900 shadow-2xs" : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Mes actual
              </button>
            </div>

            {/* Fechas Manuales */}
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 text-xs w-full sm:w-auto min-w-0">
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5 flex-1 min-w-0">
                <input
                  type="date"
                  value={fechaInicio}
                  onChange={(e) => {
                    setFechaInicio(e.target.value);
                    setFiltroRapido("custom");
                  }}
                  className="w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900"
                />
                <input
                  type="date"
                  value={fechaFin}
                  onChange={(e) => {
                    setFechaFin(e.target.value);
                    setFiltroRapido("custom");
                  }}
                  className="w-full min-w-0 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => ejecutarConsulta(fechaInicio, fechaFin, empleadoSeleccionado)}
                disabled={isPendingFilter}
                className="rounded-xl h-8 px-3 text-xs w-full sm:w-auto shrink-0"
              >
                {isPendingFilter ? <Loader2 className="h-3 w-3 animate-spin" /> : "Filtrar"}
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1 border-t border-zinc-100">
            {/* Buscador de texto */}
            <div className="relative sm:col-span-5 w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="text"
                value={busquedaTexto}
                onChange={(e) => setBusquedaTexto(e.target.value)}
                placeholder="Buscar por nombre, puesto o clave de empleado..."
                className="w-full rounded-xl border border-zinc-200 bg-white py-1.5 pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900"
              />
            </div>

            {/* Filtro por Departamento / Puesto (Obtenido de la BD) */}
            <div className="sm:col-span-3 w-full">
              <select
                value={puestoSeleccionado}
                onChange={(e) => setPuestoSeleccionado(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
              >
                <option value="todos">Todos los departamentos</option>
                {puestosUnicos.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>

            {/* Selector de empleado */}
            <div className="sm:col-span-4 w-full">
              <select
                value={empleadoSeleccionado}
                onChange={(e) => {
                  setEmpleadoSeleccionado(e.target.value);
                  ejecutarConsulta(fechaInicio, fechaFin, e.target.value);
                }}
                className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
              >
                <option value="todos">Todos los empleados</option>
                {empleados.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.numero_empleado} — {emp.nombre} {emp.apellidos} ({emp.puesto})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Estado de filtro activo */}
          {filtroEstadoJornada !== "todos" && (
            <div className="flex items-center justify-between text-xs bg-zinc-100 p-2 rounded-xl text-zinc-700">
              <div className="flex items-center gap-1.5">
                <Filter className="h-3.5 w-3.5 text-blue-600" />
                <span>
                  Filtrando por:{" "}
                  <strong>
                    {filtroEstadoJornada === "INCOMPLETA"
                      ? "Jornadas Incompletas"
                      : filtroEstadoJornada === "EXTRAS"
                      ? "Con Horas Extras"
                      : filtroEstadoJornada === "RETARDO"
                      ? "Retardos Detectados"
                      : "Jornadas > 8 horas"}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFiltroEstadoJornada("todos")}
                className="text-[11px] text-blue-600 hover:underline font-semibold"
              >
                Quitar filtro
              </button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tabla Principal de Marcajes Diarios (4 marcas LFT) */}
      <Card className="rounded-2xl border-zinc-200 overflow-hidden shadow-2xs">
        <CardHeader className="bg-zinc-50/60 border-b border-zinc-200/70 p-4">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-sm font-bold text-zinc-900">
                Jornadas Diarias Registradas ({jornadasFiltradas.length})
              </CardTitle>
              <CardDescription className="text-xs text-zinc-500">
                1. Entrada • 2. Salida a comida • 3. Regreso de comida • 4. Salida final
              </CardDescription>
            </div>
            {isPendingFilter && (
              <span className="flex items-center gap-1.5 text-xs text-blue-600 font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Actualizando...
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {jornadasFiltradas.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Clock className="h-8 w-8 text-zinc-300 mb-2" />
              <p className="text-xs font-semibold text-zinc-700">No se encontraron jornadas para este rango</p>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Los marcajes realizados en la app o en el checador físico aparecerán asentados aquí.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-200 bg-zinc-100/60 text-zinc-600 font-semibold text-[11px]">
                    <th className="py-2.5 px-3">Fecha</th>
                    <th className="py-2.5 px-3">Empleado</th>
                    <th className="py-2.5 px-3">1. Entrada</th>
                    <th className="py-2.5 px-3">2. Salida Comida</th>
                    <th className="py-2.5 px-3">3. Regreso Comida</th>
                    <th className="py-2.5 px-3">4. Salida Final</th>
                    <th className="py-2.5 px-3 text-right">Efectivas</th>
                    <th className="py-2.5 px-3 text-right">Horas Extras</th>
                    <th className="py-2.5 px-3 text-center">Estado</th>
                    <th className="py-2.5 px-3 text-center">Evidencias</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {jornadasFiltradas.map((j, idx) => (
                    <tr key={idx} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3 px-3 font-medium text-zinc-900 whitespace-nowrap">
                        {j.fecha}
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-semibold text-zinc-900 leading-tight">
                          {j.empleado.nombre} {j.empleado.apellidos}
                        </div>
                        <div className="text-[10px] text-zinc-400">
                          {j.empleado.numero_empleado} • {j.empleado.puesto}
                        </div>
                      </td>

                      {/* 1. Entrada */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-semibold text-zinc-800">
                          {formatearHora(j.entrada?.fechaHora)}
                        </div>
                        {j.entrada && (
                          <div className="flex items-center gap-1 mt-0.5">
                            {renderBadgeMetodo(j.entrada)}
                            {j.esRetardo && (
                              <span className="text-[9px] text-rose-700 bg-rose-50 px-1 py-0.2 rounded border border-rose-200">
                                +{j.minutosRetardo}m
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 2. Salida Comida */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-zinc-700">{formatearHora(j.inicioDescanso?.fechaHora)}</div>
                        {j.inicioDescanso && (
                          <div className="mt-0.5">{renderBadgeMetodo(j.inicioDescanso)}</div>
                        )}
                      </td>

                      {/* 3. Regreso Comida */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="text-zinc-700">{formatearHora(j.finDescanso?.fechaHora)}</div>
                        {j.finDescanso && (
                          <div className="mt-0.5">{renderBadgeMetodo(j.finDescanso)}</div>
                        )}
                      </td>

                      {/* 4. Salida Final */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-semibold text-zinc-800">
                          {formatearHora(j.salida?.fechaHora)}
                        </div>
                        {j.salida ? (
                          <div className="mt-0.5">{renderBadgeMetodo(j.salida)}</div>
                        ) : puedeRegistrarSalidaRapida(j) ? (
                          <div className="mt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => abrirModalSalidaRapida(j)}
                              className="h-6 px-2 text-[10px] rounded-lg border-amber-300 bg-amber-50/80 text-amber-800 hover:bg-amber-100 hover:text-amber-900 font-semibold inline-flex items-center gap-1 cursor-pointer"
                              title="Registrar salida manual administrativa usando la hora actual del servidor"
                            >
                              <LogOut className="h-2.5 w-2.5" />
                              Registrar salida
                            </Button>
                          </div>
                        ) : null}
                      </td>

                      {/* Horas Efectivas */}
                      <td className="py-3 px-3 text-right font-bold text-blue-950 whitespace-nowrap">
                        {formatearHorasDecimales(j.horasEfectivas ?? j.horasOrdinarias)}
                      </td>

                      {/* Horas Extras Realizadas */}
                      <td className="py-3 px-3 text-right font-semibold text-amber-800 whitespace-nowrap">
                        {formatearHorasDecimales(
                          j.horasExtra ?? (j.horasExtraDobles + j.horasExtraTriples),
                          { mostrarSignoPositivo: true, valorVacio: "—" }
                        )}
                      </td>

                      {/* Estado */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {j.estadoJornada === "COMPLETA" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                            <CheckCircle2 className="h-3 w-3" />
                            Completa
                          </span>
                        )}
                        {j.estadoJornada === "EN_CURSO" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
                            <Clock className="h-3 w-3" />
                            En curso
                          </span>
                        )}
                        {j.estadoJornada === "INCOMPLETA" && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                            <AlertCircle className="h-3 w-3" />
                            Incompleta
                          </span>
                        )}
                      </td>

                      {/* Evidencias de Jornada */}
                      <td className="py-3 px-3 text-center">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setJornadaEvidenciasModal(j)}
                          className="h-6 px-2.5 text-[10px] rounded-lg text-blue-700 border-blue-200 hover:bg-blue-50 font-medium inline-flex items-center gap-1 shadow-2xs cursor-pointer"
                        >
                          <Camera className="h-3 w-3" />
                          Evidencias
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modal Confirmación de Salida Manual Rápida (>= 18:30 America/Merida) */}
      {jornadaSalidaManual && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-zinc-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                  <LogOut className="h-4 w-4 text-amber-600" />
                  Confirmar registro manual de salida
                </h3>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  Se registrará con la hora oficial actual del servidor (America/Merida).
                </p>
              </div>
              <button
                type="button"
                onClick={() => !isPendingSalidaRapida && setJornadaSalidaManual(null)}
                className="text-zinc-400 hover:text-zinc-700 p-1"
                disabled={isPendingSalidaRapida}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-zinc-50/80 p-3 text-xs space-y-1.5">
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Empleado:</span>
                <span className="font-semibold text-zinc-900 text-right">
                  {jornadaSalidaManual.empleado.nombre} {jornadaSalidaManual.empleado.apellidos}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Núm. Empleado:</span>
                <span className="font-mono text-zinc-700">{jornadaSalidaManual.empleado.numero_empleado}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Fecha de jornada:</span>
                <span className="font-medium text-zinc-800">{jornadaSalidaManual.fecha}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-zinc-500">Entrada registrada:</span>
                <span className="font-semibold text-zinc-800">
                  {formatearHora(jornadaSalidaManual.entrada?.fechaHora)}
                </span>
              </div>
            </div>

            <div className="space-y-1 text-xs">
              <label className="font-semibold text-zinc-700 flex items-center justify-between">
                <span>Motivo de cierre administrativo</span>
                <span className="text-[10px] font-normal text-amber-700">Auditable</span>
              </label>
              <textarea
                rows={2}
                value={motivoSalidaManual}
                onChange={(e) => setMotivoSalidaManual(e.target.value)}
                disabled={isPendingSalidaRapida}
                className="w-full rounded-xl border border-zinc-200 bg-white p-2.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
              />
              <p className="text-[10px] text-zinc-500">
                Esta operación genera un registro administrativo marcado como <strong>MANUAL</strong> y conserva intacto el historial biométrico original.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setJornadaSalidaManual(null)}
                disabled={isPendingSalidaRapida}
                className="rounded-xl text-xs"
              >
                Cancelar
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={handleConfirmarSalidaRapida}
                disabled={isPendingSalidaRapida || motivoSalidaManual.trim().length < 5}
                className="rounded-xl text-xs bg-zinc-900 hover:bg-zinc-800 text-white"
              >
                {isPendingSalidaRapida ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                    Registrando...
                  </>
                ) : (
                  "Confirmar salida"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Marcaje Manual (Trazabilidad LFT) */}
      {modalManual && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-zinc-200 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                  <Edit3 className="h-4 w-4 text-blue-600" />
                  Marcaje Manual / Corrección Auditada
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Cumplimiento del Pilar de Trazabilidad: Motivo, fecha y autor inalterables.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalManual(false)}
                className="text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleGuardarMarcajeManual} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 block">Empleado</label>
                <select
                  value={manualEmpId}
                  onChange={(e) => setManualEmpId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white p-2 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                >
                  {empleados.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.numero_empleado} — {emp.nombre} {emp.apellidos} ({emp.puesto})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1 min-w-0">
                  <label className="font-semibold text-zinc-700 block">Fecha</label>
                  <input
                    type="date"
                    required
                    value={manualFecha}
                    onChange={(e) => setManualFecha(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-zinc-200 bg-white p-2 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="font-semibold text-zinc-700 block">Hora</label>
                  <input
                    type="time"
                    required
                    value={manualHora}
                    onChange={(e) => setManualHora(e.target.value)}
                    className="w-full min-w-0 rounded-xl border border-zinc-200 bg-white p-2 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 block">Tipo de Evento</label>
                <select
                  value={manualTipo}
                  onChange={(e) => setManualTipo(e.target.value as any)}
                  className="w-full rounded-xl border border-zinc-200 bg-white p-2 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                >
                  <option value="ENTRADA">1. Entrada de jornada</option>
                  <option value="INICIO_DESCANSO">2. Salida a comida / descanso</option>
                  <option value="FIN_DESCANSO">3. Regreso de comida / descanso</option>
                  <option value="SALIDA">4. Salida definitiva</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-zinc-700 flex items-center justify-between">
                  <span>Motivo Justificado (Obligatorio por Ley)</span>
                  <span className="text-[10px] text-amber-700 font-normal">Auditado</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={manualMotivo}
                  onChange={(e) => setManualMotivo(e.target.value)}
                  placeholder="Ej. Falla eléctrica en checador físico autorizada por el encargado..."
                  className="w-full rounded-xl border border-zinc-200 bg-white p-2.5 text-xs text-zinc-900 focus:outline-none focus:border-zinc-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setModalManual(false)}
                  disabled={isPendingManual}
                  className="rounded-xl text-xs"
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isPendingManual}
                  className="rounded-xl text-xs bg-zinc-900 text-white"
                >
                  {isPendingManual ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" /> : "Guardar Registro"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Consulta de Evidencias de Jornada Completa */}
      {jornadaEvidenciasModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-5 sm:p-6 shadow-2xl border border-zinc-200 space-y-4 max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
            {/* Header del Modal */}
            <div className="flex items-start justify-between border-b border-zinc-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-zinc-900 flex items-center gap-1.5">
                    <Camera className="h-4 w-4 text-blue-600" />
                    Dossier de Evidencias de Jornada
                  </h3>
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-semibold ${
                      jornadaEvidenciasModal.estadoJornada === "COMPLETA"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : jornadaEvidenciasModal.estadoJornada === "EN_CURSO"
                        ? "bg-blue-50 text-blue-700 border-blue-200"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                  >
                    {jornadaEvidenciasModal.estadoJornada === "COMPLETA"
                      ? "Completa"
                      : jornadaEvidenciasModal.estadoJornada === "EN_CURSO"
                      ? "En curso"
                      : "Incompleta"}
                  </Badge>
                </div>
                <p className="text-xs text-zinc-600 mt-1 font-medium">
                  {jornadaEvidenciasModal.empleado.nombre} {jornadaEvidenciasModal.empleado.apellidos}{" "}
                  <span className="text-zinc-400 font-normal">
                    ({jornadaEvidenciasModal.empleado.numero_empleado} • {jornadaEvidenciasModal.empleado.puesto})
                  </span>
                </p>
                <div className="flex items-center gap-2 text-[11px] text-zinc-500 mt-0.5">
                  <span className="font-semibold text-zinc-700">Fecha: {jornadaEvidenciasModal.fecha}</span>
                  <span>•</span>
                  <span>Efectivas: <strong className="text-zinc-800">{formatearHorasDecimales(jornadaEvidenciasModal.horasEfectivas ?? jornadaEvidenciasModal.horasOrdinarias)}</strong></span>
                  {(jornadaEvidenciasModal.horasExtra ?? (jornadaEvidenciasModal.horasExtraDobles + jornadaEvidenciasModal.horasExtraTriples)) > 0 && (
                    <>
                      <span>•</span>
                      <span className="text-amber-700 font-semibold">
                        Horas Extras: {formatearHorasDecimales(
                          jornadaEvidenciasModal.horasExtra ?? (jornadaEvidenciasModal.horasExtraDobles + jornadaEvidenciasModal.horasExtraTriples),
                          { mostrarSignoPositivo: true }
                        )}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setJornadaEvidenciasModal(null)}
                className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg hover:bg-zinc-100 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Grid con los 4 Eventos de la Jornada */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {[
                {
                  num: "1",
                  titulo: "Entrada a Jornada",
                  evento: jornadaEvidenciasModal.entrada,
                  esRetardo: jornadaEvidenciasModal.esRetardo,
                  minRetardo: jornadaEvidenciasModal.minutosRetardo,
                },
                {
                  num: "2",
                  titulo: "Salida a Comida",
                  evento: jornadaEvidenciasModal.inicioDescanso,
                },
                {
                  num: "3",
                  titulo: "Regreso de Comida",
                  evento: jornadaEvidenciasModal.finDescanso,
                },
                {
                  num: "4",
                  titulo: "Salida Final",
                  evento: jornadaEvidenciasModal.salida,
                },
              ].map((item) => {
                const ev = item.evento;
                return (
                  <div
                    key={item.num}
                    className={`rounded-2xl p-3.5 border transition-all ${
                      ev
                        ? "bg-zinc-50/60 border-zinc-200"
                        : "bg-zinc-50/20 border-dashed border-zinc-200 text-zinc-400"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-bold text-zinc-800 flex items-center gap-1.5">
                        <span className="h-4 w-4 rounded-full bg-zinc-900 text-white text-[10px] flex items-center justify-center font-bold">
                          {item.num}
                        </span>
                        {item.titulo}
                      </span>
                      {ev && renderBadgeMetodo(ev)}
                    </div>

                    {ev ? (
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-zinc-900">
                            {formatearHora(ev.fechaHora)}
                          </span>
                          {item.esRetardo && (
                            <span className="text-[10px] text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 font-semibold">
                              Retardo: +{item.minRetardo} min
                            </span>
                          )}
                        </div>

                        {/* Foto / Selfie si existe */}
                        {ev.fotoUrl ? (
                          <div className="space-y-1.5">
                            <div
                              onClick={() => setFotoAmpliadaUrl(ev.fotoUrl || null)}
                              className="relative group cursor-pointer w-full h-36 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900/5 flex items-center justify-center shadow-2xs hover:border-blue-400 transition-all"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={ev.fotoUrl}
                                alt={`Evidencia de ${item.titulo}`}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                              />
                              <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1 text-white text-xs font-medium">
                                <Eye className="h-4 w-4" />
                                Ampliar
                              </div>
                            </div>
                            <p className="text-[10px] text-zinc-400 text-center">
                              {clasificarOrigenMarcaje(ev).codigo === "FACE_ID"
                                ? clasificarOrigenMarcaje(ev).descripcion
                                : "Selfie tomada en el momento del marcaje"}
                            </p>
                          </div>
                        ) : clasificarOrigenMarcaje(ev).codigo === "CHECADOR" ? (
                          <div className="h-28 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/50 flex flex-col items-center justify-center text-center p-3">
                            <Fingerprint className="h-6 w-6 text-emerald-600 mb-1" />
                            <p className="text-[11px] font-semibold text-emerald-800">
                              Checador Biométrico
                            </p>
                            <p className="text-[10px] text-emerald-700">
                              {ev.modeloDispositivo
                                ? `${ev.modeloDispositivo}${ev.numeroSerieDispositivo ? ` · SN ${ev.numeroSerieDispositivo}` : ""}`
                                : "Marcaje validado en checador físico"}
                            </p>
                          </div>
                        ) : clasificarOrigenMarcaje(ev).codigo === "MANUAL" ? (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5 text-[11px] space-y-1">
                            <div className="flex items-center gap-1 font-semibold text-amber-900">
                              <Edit3 className="h-3 w-3 text-amber-600" />
                              Ajuste Manual Auditado
                            </div>
                            <p className="text-amber-800 italic text-[10px]">
                              &ldquo;{ev.motivoAjuste || "Sin motivo registrado"}&rdquo;
                            </p>
                          </div>
                        ) : (
                          <div className="h-24 rounded-xl border border-dashed border-zinc-200 bg-white flex flex-col items-center justify-center text-center p-2 text-zinc-400">
                            <Camera className="h-5 w-5 mb-1 text-zinc-300" />
                            <p className="text-[10px]">Sin fotografía capturada</p>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="h-24 rounded-xl border border-dashed border-zinc-200 flex flex-col items-center justify-center text-center p-2">
                        <Clock className="h-5 w-5 mb-1 text-zinc-300" />
                        <p className="text-[11px] font-medium text-zinc-400">Sin registro</p>
                        <p className="text-[9px] text-zinc-300">Pendiente o no realizada</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-zinc-100">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setJornadaEvidenciasModal(null)}
                className="rounded-xl text-xs px-4"
              >
                Cerrar
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox / Modal Foto Ampliada */}
      {fotoAmpliadaUrl && (
        <div
          onClick={() => setFotoAmpliadaUrl(null)}
          className="fixed inset-0 z-60 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-sm w-full p-4 shadow-2xl text-center space-y-3 border border-zinc-200 animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between pb-1 border-b border-zinc-100">
              <span className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-blue-600" />
                Fotografía de Marcaje
              </span>
              <button
                type="button"
                onClick={() => setFotoAmpliadaUrl(null)}
                className="text-zinc-400 hover:text-zinc-700 p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative w-full aspect-square rounded-2xl overflow-hidden border border-zinc-200 bg-black shadow-inner">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={fotoAmpliadaUrl}
                alt="Selfie de asistencia ampliada"
                className="w-full h-full object-contain"
              />
            </div>

            <p className="text-[10px] text-zinc-500">
              Fotografía capturada en vivo durante la validación del evento.
            </p>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFotoAmpliadaUrl(null)}
              className="w-full rounded-xl text-xs"
            >
              Cerrar
            </Button>
          </div>
        </div>
      )}

      {/* Modal de Desglose de Incidencias de Puntualidad (KPI 05) */}
      {modalRetardosAbierto && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white rounded-3xl max-w-lg w-full p-5 shadow-2xl border border-zinc-200 space-y-4 max-h-[85vh] flex flex-col animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 text-blue-600" />
                  Desglose de Incidencias de Puntualidad
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Período: {fechaInicio} al {fechaFin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalRetardosAbierto(false)}
                className="text-zinc-400 hover:text-zinc-700 p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Resumen numérico */}
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-zinc-50 border border-zinc-100">
                <p className="text-lg font-black text-zinc-900">{resumen.totalRetardos}</p>
                <p className="text-[10px] text-zinc-500">Total Retardos</p>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-100">
                <p className="text-lg font-black text-amber-900">
                  {resumen.minutosRetardoTotales ?? 0} min
                </p>
                <p className="text-[10px] text-amber-700">Tiempo Acumulado</p>
              </div>
              <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-100">
                <p className="text-lg font-black text-blue-900">
                  {resumen.empleadosConRetardo ?? 0}
                </p>
                <p className="text-[10px] text-blue-700">Trabajadores</p>
              </div>
            </div>

            {/* Lista de jornadas con retardo */}
            <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-[160px]">
              {supervisionAlertas.retardos.length === 0 ? (
                <div className="py-8 text-center text-zinc-400 text-xs">
                  No se registraron retardos en este período.
                </div>
              ) : (
                supervisionAlertas.retardos.map((j, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-xl border border-zinc-100 hover:border-zinc-200 bg-zinc-50/40 flex items-center justify-between text-xs"
                  >
                    <div>
                      <p className="font-semibold text-zinc-900">
                        {j.empleado.nombre} {j.empleado.apellidos}
                      </p>
                      <p className="text-[10px] text-zinc-400">
                        {j.fecha} • {j.empleado.puesto} • Entró: {formatearHora(j.entrada?.fechaHora)}
                      </p>
                    </div>
                    <span className="text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                      +{j.minutosRetardo} min
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-zinc-100">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setModalRetardosAbierto(false)}
                className="rounded-xl text-xs"
              >
                Cerrar
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
