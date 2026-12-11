"use client";

import * as React from "react";
import { useState, useEffect, useTransition } from "react";
import {
  Users,
  UserCheck,
  UserX,
  Radio,
  Clock,
  ShieldCheck,
  Coffee,
  Plane,
  RefreshCw,
  Camera,
  MapPin,
  Cpu,
  Edit3,
  TrendingUp,
  X,
  CheckCircle2,
  AlertCircle,
  Activity,
  Sparkles,
  ChevronRight,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/feedback/toast";
import { createClient } from "@/lib/supabase/client";
import {
  obtenerMetricasDashboard,
  type MetricasDashboard,
} from "@/features/dashboard/actions";
import {
  formatearResumenDias,
  obtenerDiasSegundoHorario,
  obtenerDiasDescanso,
} from "@/lib/lft/calculo-horas";
import {
  formatearHorasDecimales,
  formatearHoraMerida,
  formatearMinutosAHoras,
} from "@/lib/utils/fechas-laborales";
import { clasificarOrigenMarcaje } from "@/lib/asistencias/origen-marcaje";

type TipoTarjetaAnalytics =
  | "SIN_CHECAR"
  | "PRESENTES"
  | "EN_DESCANSO"
  | "HORAS_EXTRAS"
  | "RETARDOS";

interface AnalyticsVistaProps {
  metricasIniciales: MetricasDashboard;
}

export function AnalyticsVista({ metricasIniciales }: AnalyticsVistaProps) {
  const [metricas, setMetricas] = useState<MetricasDashboard>(metricasIniciales);
  const [isPendingRefresh, startRefreshTransition] = useTransition();
  const [ultimoRefresco, setUltimoRefresco] = useState<Date | null>(null);
  const [mounted, setMounted] = useState(false);
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);
  const [fotoModalUrl, setFotoModalUrl] = useState<string | null>(null);
  const [tarjetaActiva, setTarjetaActiva] = useState<TipoTarjetaAnalytics | null>(null);
  const [errorRefresco, setErrorRefresco] = useState<string | null>(null);

  useEffect(() => {
    if (!tarjetaActiva) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTarjetaActiva(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tarjetaActiva]);

  useEffect(() => {
    setMounted(true);
    setUltimoRefresco(new Date());
  }, []);

  const supabase = React.useMemo(() => createClient(), []);

  // Función para refrescar las métricas desde el servidor
  const recargarMetricas = React.useCallback((mostrarToast = false) => {
    startRefreshTransition(async () => {
      const res = await obtenerMetricasDashboard();
      if (res.success && res.metricas) {
        setMetricas(res.metricas);
        setErrorRefresco(null);
        setUltimoRefresco(new Date());
        if (mostrarToast) {
          notify.success("Datos actualizados", "Métricas sincronizadas en tiempo real.");
        }
      } else {
        setErrorRefresco(res.error || "No fue posible sincronizar las métricas en vivo.");
      }
    });
  }, []);

  // Suscripción en Tiempo Real con Supabase Realtime
  useEffect(() => {
    const channel = supabase
      .channel("dashboard_asistencias_realtime")
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "asistencias",
        },
        (payload) => {
          // Marcaje entrante en tiempo real
          notify.info(
            "Nuevo marcaje detectado",
            `Se recibió un evento de asistencia (${payload.new.tipo_evento_original}). Actualizando tablero...`
          );
          recargarMetricas(false);
        }
      )
      .subscribe();

    // Sondeo de respaldo cada 30 segundos
    const pollInterval = setInterval(() => {
      recargarMetricas(false);
    }, 30000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(pollInterval);
    };
  }, [supabase, recargarMetricas]);

  const {
    resumenPersonal,
    distribucionPersonal,
    tendenciaSemanal,
    ultimosMarcajes,
    configuracionTaller,
    detalleTarjetasHoy,
  } = metricas;

  // Formateador de tiempo relativo (seguro para hidratación SSR)
  function calcularTiempoRelativo(isoStr: string) {
    if (!mounted) {
      return new Date(isoStr).toLocaleDateString("es-MX", {
        timeZone: "America/Merida",
        month: "short",
        day: "numeric",
      });
    }
    const ahora = new Date().getTime();
    const pasado = new Date(isoStr).getTime();
    const diffMin = Math.floor((ahora - pasado) / (1000 * 60));

    if (diffMin < 1) return "Hace unos segundos";
    if (diffMin === 1) return "Hace 1 minuto";
    if (diffMin < 60) return `Hace ${diffMin} min`;
    const diffHoras = Math.floor(diffMin / 60);
    if (diffHoras === 1) return "Hace 1 hora";
    if (diffHoras < 24) return `Hace ${diffHoras} horas`;
    return new Date(isoStr).toLocaleDateString("es-MX", {
      timeZone: "America/Merida",
      month: "short",
      day: "numeric",
    });
  }

  // Cálculos para la gráfica Donut SVG
  const totalDonut = resumenPersonal.totalActivos || 1;
  const radioDonut = 48;
  const circunferencia = 2 * Math.PI * radioDonut; // ~301.59
  let acumuladorPorcentaje = 0;

  // Máximo para escalar las barras de la gráfica semanal
  const maxBarra = Math.max(
    ...tendenciaSemanal.map((d) => d.aTiempo + d.retardos + d.ausentes),
    resumenPersonal.totalActivos || 1
  );

  return (
    <div className="space-y-6">
      {/* Header con Estado en Vivo */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 flex items-center gap-2">
            Analítica Operativa y Tendencias
            <span className="flex h-2 w-2 relative">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
            </span>
          </h1>
          <p className="text-xs text-zinc-500">
            Métricas de puntualidad, distribución de plantilla y registro en tiempo real de <strong>{configuracionTaller.nombreTaller}</strong>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="text-zinc-600 bg-white shadow-2xs gap-1.5 py-1">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[11px] font-medium">En vivo (Tiempo Real)</span>
          </Badge>

          <Button
            variant="outline"
            size="sm"
            onClick={() => recargarMetricas(true)}
            disabled={isPendingRefresh}
            className="rounded-xl text-xs h-8 px-2.5 shadow-2xs text-zinc-700 hover:text-zinc-900"
            title="Refrescar métricas ahora"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isPendingRefresh ? "animate-spin text-blue-600" : "text-zinc-400"}`} />
          </Button>
        </div>
      </div>

      {/* Banner Informativo: Sincronización Dinámica con el Horario Laboral Oficial */}
      {metricas.horarioLaboralConfig && (
        <div className="p-3.5 rounded-2xl border border-amber-200/80 bg-gradient-to-r from-amber-50/80 via-white to-amber-50/40 shadow-2xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Clock className="h-4 w-4 text-amber-600 shrink-0" />
            <span className="font-bold text-zinc-900">Horario Laboral Dinámico Activo:</span>
            <span className="text-zinc-600">
              {formatearResumenDias(metricas.horarioLaboralConfig.semanal.dias)}:{" "}
              {metricas.horarioLaboralConfig.semanal.horaEntrada} a{" "}
              {metricas.horarioLaboralConfig.semanal.horaSalida} (Tol.{" "}
              {metricas.horarioLaboralConfig.semanal.toleranciaEntradaMinutos}m)
            </span>
            {obtenerDiasSegundoHorario(metricas.horarioLaboralConfig).length > 0 && (
              <>
                <span className="text-zinc-300 hidden md:inline">|</span>
                <span className="text-zinc-600">
                  {formatearResumenDias(obtenerDiasSegundoHorario(metricas.horarioLaboralConfig))}:{" "}
                  {metricas.horarioLaboralConfig.finDeSemana.horaEntradaSabado} a{" "}
                  {metricas.horarioLaboralConfig.finDeSemana.horaSalidaSabado} (Tol.{" "}
                  {metricas.horarioLaboralConfig.finDeSemana.toleranciaSabadoMinutos}m)
                </span>
              </>
            )}
            <span className="text-zinc-300 hidden lg:inline">|</span>
            <span className="text-zinc-500 hidden lg:inline">
              Descanso: {formatearResumenDias(obtenerDiasDescanso(metricas.horarioLaboralConfig))}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] font-mono font-bold text-amber-800 bg-amber-100/90 px-2 py-0.5 rounded-md">
              Regla Extras: &ge; {metricas.horarioLaboralConfig.horasExtras.minutosMinimosToleranciaSalida}m
            </span>
            <a
              href="/configuracion"
              className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold underline decoration-blue-300"
            >
              Ajustar
            </a>
          </div>
        </div>
      )}

      {/* KPI Cards Grid 1: Estado de la Plantilla en Vivo */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Personal Activo */}
        <Card className="rounded-2xl border-zinc-200/90 shadow-2xs hover:border-zinc-300 transition-colors p-4">
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-500">Personal Activo</span>
            <Users className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-zinc-900 tracking-tight mt-1">
            {resumenPersonal.totalActivos}
          </div>
          <p className="text-[11px] text-zinc-400 mt-0.5">Mecánicos y operadores registrados</p>
        </Card>

        {/* Presentes Hoy en Taller (Interactiva) */}
        <button
          type="button"
          onClick={() => setTarjetaActiva("PRESENTES")}
          className="text-left rounded-2xl border border-zinc-200/90 bg-white shadow-2xs hover:border-emerald-300 hover:bg-emerald-50/20 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 transition-all p-4 cursor-pointer group"
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-emerald-700">Presentes en el Taller</span>
            <UserCheck className="h-4 w-4 text-emerald-600" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-emerald-950 tracking-tight mt-1">
            {resumenPersonal.presentesHoy}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <p className="text-[11px] text-emerald-700/80">Jornadas abiertas sin salida</p>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 opacity-75 group-hover:opacity-100">
              Ver <ChevronRight className="h-3 w-3" />
            </span>
          </div>
        </button>

        {/* En Descanso / Comida (Interactiva) */}
        <button
          type="button"
          onClick={() => setTarjetaActiva("EN_DESCANSO")}
          className="text-left rounded-2xl border border-zinc-200/90 bg-white shadow-2xs hover:border-amber-300 hover:bg-amber-50/20 focus:outline-none focus:ring-2 focus:ring-amber-500/30 transition-all p-4 cursor-pointer group"
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-amber-700">En Descanso</span>
            <Coffee className="h-4 w-4 text-amber-600" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-amber-950 tracking-tight mt-1">
            {resumenPersonal.enDescansoHoy}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <p className="text-[11px] text-amber-700/80">Pausa laboral en curso</p>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 opacity-75 group-hover:opacity-100">
              Ver <ChevronRight className="h-3 w-3" />
            </span>
          </div>
        </button>

        {/* Sin Checar Hoy (Interactiva) */}
        <button
          type="button"
          onClick={() => setTarjetaActiva("SIN_CHECAR")}
          className="text-left rounded-2xl border border-zinc-200/90 bg-white shadow-2xs hover:border-zinc-400 hover:bg-zinc-50/70 focus:outline-none focus:ring-2 focus:ring-zinc-400/30 transition-all p-4 cursor-pointer group"
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-600">Sin Checar Hoy</span>
            <UserX className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-zinc-900 tracking-tight mt-1">
            {resumenPersonal.sinMarcajeHoy}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <p className="text-[11px] text-zinc-400">
              {resumenPersonal.enViajeHoy > 0
                ? `${resumenPersonal.enViajeHoy} con viaje activo`
                : "Turno iniciado sin entrada"}
            </p>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-zinc-600 opacity-75 group-hover:opacity-100">
              Ver <ChevronRight className="h-3 w-3" />
            </span>
          </div>
        </button>
      </div>

      {/* KPI Cards Grid 2: Horas y Puntualidad Calculadas Dinámicamente (LFT) */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Tasa de Puntualidad */}
        <Card className="rounded-2xl border-zinc-200/90 shadow-2xs p-4 bg-white">
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-500">Tasa de Puntualidad</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-zinc-900 tracking-tight mt-1">
            {resumenPersonal.tasaPuntualidad}%
          </div>
          <p className="text-[11px] text-zinc-400 mt-0.5">Conforme a tolerancia de horario</p>
        </Card>

        {/* Retardos Detectados Hoy (Interactiva) */}
        <button
          type="button"
          onClick={() => setTarjetaActiva("RETARDOS")}
          className="text-left rounded-2xl border border-zinc-200/90 bg-white shadow-2xs hover:border-amber-300 hover:bg-amber-50/20 focus:outline-none focus:ring-2 focus:ring-amber-500/30 transition-all p-4 cursor-pointer group"
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-600">Retardos Hoy</span>
            <AlertCircle className="h-4 w-4 text-amber-500" strokeWidth={1.5} />
          </div>
          <div className={`text-2xl font-black tracking-tight mt-1 ${
            metricas.metricasHorasHoy.retardosHoy > 0 ? "text-amber-600" : "text-zinc-900"
          }`}>
            {metricas.metricasHorasHoy.retardosHoy}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <p className="text-[11px] text-zinc-400">Entradas fuera de tolerancia</p>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 opacity-75 group-hover:opacity-100">
              Ver <ChevronRight className="h-3 w-3" />
            </span>
          </div>
        </button>

        {/* Horas Ordinarias Efectivas Hoy */}
        <Card className="rounded-2xl border-zinc-200/90 shadow-2xs p-4 bg-white">
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-500">Horas Ordinarias Hoy</span>
            <Clock className="h-4 w-4 text-blue-500" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-zinc-900 tracking-tight mt-1">
            {formatearHorasDecimales(metricas.metricasHorasHoy.horasOrdinariasHoy)}
          </div>
          <p className="text-[11px] text-zinc-400 mt-0.5">Jornada ordinaria cerrada hoy</p>
        </Card>

        {/* Horas Extras Acumuladas Hoy (Interactiva) */}
        <button
          type="button"
          onClick={() => setTarjetaActiva("HORAS_EXTRAS")}
          className="text-left rounded-2xl border border-zinc-200/90 bg-white shadow-2xs hover:border-amber-300 hover:bg-amber-50/20 focus:outline-none focus:ring-2 focus:ring-amber-500/30 transition-all p-4 cursor-pointer group"
        >
          <div className="flex items-center justify-between pb-1">
            <span className="text-xs font-semibold text-zinc-600">Horas Extras Hoy</span>
            <Sparkles className="h-4 w-4 text-amber-600" strokeWidth={1.5} />
          </div>
          <div className="text-2xl font-black text-amber-700 tracking-tight mt-1">
            {formatearHorasDecimales(metricas.metricasHorasHoy.horasExtraHoy)}
          </div>
          <div className="flex items-center justify-between mt-0.5">
            <p className="text-[11px] text-zinc-400">
              {metricas.metricasHorasHoy.empleadosConHorasExtrasHoy} empleado(s) con extras
            </p>
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700 opacity-75 group-hover:opacity-100">
              Ver <ChevronRight className="h-3 w-3" />
            </span>
          </div>
        </button>
      </div>

      {/* SECCIÓN DE GRÁFICAS OPERATIVAS INTERACTIVAS */}
      <div className="grid gap-6 lg:grid-cols-7">
        {/* GRÁFICA 1: Tendencia Semanal de Asistencia (Barras Apiladas SVG con Tooltip Interactivo) */}
        <Card className="lg:col-span-4 rounded-3xl border-zinc-200/90 shadow-sm overflow-hidden">
          <CardHeader className="p-5 pb-2">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
                  <TrendingUp className="h-4 w-4 text-blue-600" />
                  Asistencia Semanal y Puntualidad
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500">
                  Desglose diario de entradas a tiempo, retardos y ausencias (últimos 7 días).
                </CardDescription>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-medium text-zinc-500">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  A tiempo
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-amber-500" />
                  Retardo
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-zinc-200" />
                  Ausente
                </span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-5 pt-3">
            {/* Gráfica de Barras SVG Nativa */}
            <div className="relative h-56 w-full flex items-end justify-between gap-2 pt-6 pb-6">
              {tendenciaSemanal.map((dia, idx) => {
                const total = dia.aTiempo + dia.retardos + dia.ausentes || 1;
                const alturaMaxPx = 150;

                const alturaATiempo = Math.round((dia.aTiempo / maxBarra) * alturaMaxPx);
                const alturaRetardos = Math.round((dia.retardos / maxBarra) * alturaMaxPx);
                const alturaAusentes = Math.max(4, Math.round((dia.ausentes / maxBarra) * alturaMaxPx));

                const isHovered = hoveredBar === idx;

                return (
                  <div
                    key={dia.fecha}
                    className="relative flex-1 flex flex-col items-center justify-end h-full group cursor-pointer"
                    onMouseEnter={() => setHoveredBar(idx)}
                    onMouseLeave={() => setHoveredBar(null)}
                  >
                    {/* Tooltip flotante al pasar el mouse */}
                    {isHovered && (
                      <div className="absolute bottom-full mb-2 z-30 bg-zinc-950 text-white p-2.5 rounded-xl shadow-xl text-[10px] w-36 pointer-events-none animate-in fade-in zoom-in-95 duration-100">
                        <p className="font-bold border-b border-zinc-800 pb-1 mb-1 text-zinc-200">
                          {dia.diaNombre} ({dia.fecha})
                        </p>
                        <div className="space-y-0.5">
                          <p className="flex justify-between text-emerald-400">
                            <span>A tiempo:</span> <strong>{dia.aTiempo}</strong>
                          </p>
                          <p className="flex justify-between text-amber-400">
                            <span>Retardos:</span> <strong>{dia.retardos}</strong>
                          </p>
                          <p className="flex justify-between text-zinc-400">
                            <span>Ausentes:</span> <strong>{dia.ausentes}</strong>
                          </p>
                          <p className="flex justify-between text-blue-300 pt-0.5 border-t border-zinc-800">
                            <span>Horas estimadas:</span> <strong>{dia.horasTotales}h</strong>
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Barra Apilada Segmentada */}
                    <div className="w-full max-w-[38px] flex flex-col items-center justify-end rounded-t-xl overflow-hidden shadow-2xs transition-transform duration-150 group-hover:scale-y-105 origin-bottom">
                      {/* Segmento Ausentes */}
                      <div
                        style={{ height: `${alturaAusentes}px` }}
                        className="w-full bg-zinc-200/90 transition-all"
                      />
                      {/* Segmento Retardos */}
                      {dia.retardos > 0 && (
                        <div
                          style={{ height: `${alturaRetardos}px` }}
                          className="w-full bg-amber-500 transition-all"
                        />
                      )}
                      {/* Segmento A Tiempo */}
                      <div
                        style={{ height: `${alturaATiempo}px` }}
                        className="w-full bg-emerald-500 transition-all"
                      />
                    </div>

                    {/* Etiqueta del Día */}
                    <div className="mt-2 text-center">
                      <span className={`text-[11px] font-semibold block ${isHovered ? "text-blue-600" : "text-zinc-700"}`}>
                        {dia.diaNombre}
                      </span>
                      <span className="text-[9px] text-zinc-400 block">
                        {dia.fecha.slice(8)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-2 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
              <span>Tasa de puntualidad general: <strong>{resumenPersonal.tasaPuntualidad}%</strong></span>
              <span>Puntualidad hoy: <strong>{metricas.metricasHorasHoy.retardosHoy === 0 ? "100% a tiempo" : `${metricas.metricasHorasHoy.retardosHoy} retardos`}</strong></span>
            </div>
          </CardContent>
        </Card>

        {/* GRÁFICA 2: Distribución de Personal en Vivo (Donut Chart SVG) */}
        <Card className="lg:col-span-3 rounded-3xl border-zinc-200/90 shadow-sm flex flex-col">
          <CardHeader className="p-5 pb-2">
            <CardTitle className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-emerald-600" />
              Distribución de Personal en Vivo
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Estado de cada trabajador en este instante.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 pt-3 flex-1 flex flex-col justify-between">
            {/* Gráfica Circular Donut SVG */}
            <div className="relative w-44 h-44 mx-auto my-1 flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 120 120">
                {/* Círculo base gris */}
                <circle
                  cx="60"
                  cy="60"
                  r={radioDonut}
                  fill="transparent"
                  stroke="#F4F4F5"
                  strokeWidth="14"
                />

                {/* Arcos coloreados según distribución */}
                {distribucionPersonal.map((segmento, i) => {
                  const longitudSegmento = (segmento.porcentaje / 100) * circunferencia;
                  const dashOffset = -((acumuladorPorcentaje / 100) * circunferencia);
                  acumuladorPorcentaje += segmento.porcentaje;

                  if (segmento.cantidad === 0) return null;

                  return (
                    <circle
                      key={segmento.etiqueta}
                      cx="60"
                      cy="60"
                      r={radioDonut}
                      fill="transparent"
                      stroke={segmento.color}
                      strokeWidth="14"
                      strokeDasharray={`${longitudSegmento} ${circunferencia - longitudSegmento}`}
                      strokeDashoffset={dashOffset}
                      strokeLinecap="round"
                      className="transition-all duration-700"
                    />
                  );
                })}
              </svg>

              {/* Centro del Donut */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-black text-zinc-900 leading-none">
                  {resumenPersonal.totalActivos}
                </span>
                <span className="text-[10px] font-medium text-zinc-500 mt-1 uppercase tracking-wider">
                  Total
                </span>
              </div>
            </div>

            {/* Leyenda interactiva */}
            <div className="space-y-1.5 pt-3 border-t border-zinc-100 text-xs">
              {distribucionPersonal.map((item) => (
                <div key={item.etiqueta} className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="text-zinc-700 font-medium">{item.etiqueta}</span>
                  </span>
                  <span className="font-semibold text-zinc-900 font-mono">
                    {item.cantidad} ({item.porcentaje}%)
                  </span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* SECCIÓN: MONITOR EN VIVO DE ACTIVIDAD Y CANAL DE INFRAESTRUCTURA */}
      <div className="grid gap-6 md:grid-cols-7">
        {/* Feed de Actividad Reciente en Vivo */}
        <Card className="md:col-span-4 rounded-3xl border-zinc-200/90 shadow-sm overflow-hidden">
          <CardHeader className="p-5 pb-3 bg-zinc-50/50 border-b border-zinc-100">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="text-sm font-bold text-zinc-900 flex items-center gap-2">
                  <Clock className="h-4 w-4 text-blue-600" />
                  Actividad Reciente en Tiempo Real
                </CardTitle>
                <CardDescription className="text-xs text-zinc-500">
                  Últimos marcajes sincronizados desde el checador web o hardware físico.
                </CardDescription>
              </div>
              <Badge variant="outline" className="text-[10px] bg-white border-zinc-200">
                {ultimosMarcajes.length} eventos
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {ultimosMarcajes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Clock className="h-8 w-8 text-zinc-300 mb-2" />
                <p className="text-xs font-semibold text-zinc-700">Sin marcajes registrados el día de hoy</p>
                <p className="text-[11px] text-zinc-400 mt-0.5 max-w-xs">
                  Los eventos de entrada, comida y salida aparecerán aquí en vivo al checar en el celular o biométrico.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 max-h-96 overflow-y-auto">
                {ultimosMarcajes.map((ev) => {
                  const nombresEventos: Record<string, { label: string; badgeClass: string }> = {
                    ENTRADA: { label: "Entrada", badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200" },
                    INICIO_DESCANSO: { label: "Salida a Comida", badgeClass: "bg-amber-50 text-amber-800 border-amber-200" },
                    FIN_DESCANSO: { label: "Regreso Comida", badgeClass: "bg-blue-50 text-blue-800 border-blue-200" },
                    SALIDA: { label: "Salida Final", badgeClass: "bg-zinc-100 text-zinc-800 border-zinc-300" },
                  };
                  const metaEvento = nombresEventos[ev.tipoEvento] || {
                    label: ev.tipoEvento,
                    badgeClass: "bg-zinc-100 text-zinc-700 border-zinc-200",
                  };

                  return (
                    <div
                      key={ev.id}
                      className="p-3.5 flex items-center justify-between gap-3 hover:bg-zinc-50/80 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {/* Miniatura de Foto / Avatar */}
                        {ev.fotoUrl ? (
                          <button
                            type="button"
                            onClick={() => setFotoModalUrl(ev.fotoUrl)}
                            className="relative h-9 w-9 rounded-full overflow-hidden border-2 border-blue-500 shrink-0 shadow-2xs hover:scale-105 transition-transform"
                            title="Ver selfie de validación"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={ev.fotoUrl} alt="Selfie" className="w-full h-full object-cover" />
                          </button>
                        ) : (
                          <div className="h-9 w-9 rounded-full bg-zinc-100 border border-zinc-200 flex items-center justify-center text-zinc-600 font-bold text-xs shrink-0">
                            {ev.nombreCompleto.slice(0, 2).toUpperCase()}
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="font-semibold text-zinc-900 text-xs truncate">
                              {ev.nombreCompleto}
                            </p>
                            <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full border ${metaEvento.badgeClass}`}>
                              {metaEvento.label}
                            </span>
                          </div>
                          <p className="text-[10px] text-zinc-400 mt-0.5 truncate">
                            {ev.numeroEmpleado} • {ev.puesto}
                            {ev.lugarNombre && ` • ${ev.lugarNombre}`}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="font-mono text-xs font-bold text-zinc-800 block">
                          {new Date(ev.fechaHora).toLocaleTimeString("es-MX", {
                            timeZone: "America/Merida",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="text-[9px] text-zinc-400 block mt-0.5">
                          {calcularTiempoRelativo(ev.fechaHora)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Estado de Sincronización y Canales de Hardware */}
        <Card className="md:col-span-3 rounded-3xl border-zinc-200/90 shadow-sm flex flex-col justify-between">
          <CardHeader className="p-5 pb-2">
            <CardTitle className="text-sm font-bold text-zinc-900 flex items-center gap-1.5">
              <Radio className="h-4 w-4 text-emerald-600" />
              Canales de Acceso y Sincronización
            </CardTitle>
            <CardDescription className="text-xs text-zinc-500">
              Estado del checador web móvil y hardware biométrico.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 pt-2 space-y-3.5">
            {/* Checador Web Móvil */}
            <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-zinc-900 flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-blue-600" />
                  Checador Web Móvil (GPS)
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  configuracionTaller.checadoWebHabilitado
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-rose-100 text-rose-800"
                }`}>
                  {configuracionTaller.checadoWebHabilitado ? "Habilitado" : "Deshabilitado"}
                </span>
              </div>
              <div className="text-[11px] text-zinc-600 space-y-1">
                <p>Geocerca: <strong>{configuracionTaller.radioTolerancia}m</strong> de radio autorizado.</p>
                <p className="text-[10px] text-zinc-400 truncate">
                  Sede: {configuracionTaller.direccion || "Av. Principal del Taller"}
                </p>
              </div>
            </div>

            {/* Checador Biométrico Físico */}
            <div className="rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-zinc-900 flex items-center gap-1.5">
                  <Cpu className="h-3.5 w-3.5 text-emerald-600" />
                  Checador ZKTeco MB10V
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                  En Línea
                </span>
              </div>
              <p className="text-[11px] text-zinc-600">
                Sincronización directa vía TCP/IP e integración cloud inmutable.
              </p>
            </div>

            {/* Certificado de Integridad y LFT */}
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 text-[11px] text-emerald-900 flex items-start gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Base de Datos Auditada con LFT</p>
                <p className="text-[10px] text-emerald-800 leading-relaxed mt-0.5">
                  Los registros cuentan con sellos criptográficos SHA-256 e inmutabilidad garantizada.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Panel / Modal de Desglose de Tarjeta Interactiva */}
      {tarjetaActiva && (
        <div
          onClick={() => setTarjetaActiva(null)}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-end sm:justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white sm:rounded-2xl w-full max-w-2xl h-full sm:h-auto sm:max-h-[85vh] flex flex-col shadow-2xl border border-zinc-200 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            {/* Header del Modal */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-zinc-100 bg-zinc-50/70">
              <div>
                <div className="flex items-center gap-2">
                  {tarjetaActiva === "SIN_CHECAR" && <UserX className="h-4 w-4 text-zinc-600" />}
                  {tarjetaActiva === "PRESENTES" && <UserCheck className="h-4 w-4 text-emerald-600" />}
                  {tarjetaActiva === "EN_DESCANSO" && <Coffee className="h-4 w-4 text-amber-600" />}
                  {tarjetaActiva === "HORAS_EXTRAS" && <Sparkles className="h-4 w-4 text-amber-600" />}
                  {tarjetaActiva === "RETARDOS" && <AlertCircle className="h-4 w-4 text-amber-600" />}
                  <h3 className="text-sm font-bold text-zinc-900">
                    {tarjetaActiva === "SIN_CHECAR" && "Sin Checar Hoy"}
                    {tarjetaActiva === "PRESENTES" && "Presentes en el Taller"}
                    {tarjetaActiva === "EN_DESCANSO" && "En Descanso"}
                    {tarjetaActiva === "HORAS_EXTRAS" && "Horas Extras Hoy"}
                    {tarjetaActiva === "RETARDOS" && "Retardos Hoy"}
                  </h3>
                  <Badge variant="outline" className="text-[10px] font-bold bg-white">
                    {tarjetaActiva === "SIN_CHECAR" && `${detalleTarjetasHoy.sinChecarHoy.length} empleados`}
                    {tarjetaActiva === "PRESENTES" && `${detalleTarjetasHoy.presentesEnTaller.length} empleados`}
                    {tarjetaActiva === "EN_DESCANSO" && `${detalleTarjetasHoy.enDescanso.length} empleados`}
                    {tarjetaActiva === "HORAS_EXTRAS" && `${detalleTarjetasHoy.horasExtrasHoy.length} empleados`}
                    {tarjetaActiva === "RETARDOS" && `${detalleTarjetasHoy.retardosHoy.length} empleados`}
                  </Badge>
                </div>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {tarjetaActiva === "SIN_CHECAR" &&
                    "Empleados con turno iniciado hoy que aún no registran entrada válida (excluye descansos e incidencias aprobadas)."}
                  {tarjetaActiva === "PRESENTES" &&
                    "Empleados con entrada registrada hoy cuya jornada continúa abierta sin salida final."}
                  {tarjetaActiva === "EN_DESCANSO" &&
                    "Empleados con inicio de descanso registrado y sin regreso capturado."}
                  {tarjetaActiva === "HORAS_EXTRAS" &&
                    "Empleados que han acumulado tiempo extraordinario hoy conforme a su horario vigente."}
                  {tarjetaActiva === "RETARDOS" &&
                    "Empleados cuya primera entrada válida superó la tolerancia de su horario laboral."}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => recargarMetricas(false)}
                  disabled={isPendingRefresh}
                  className="h-7 w-7 p-0 rounded-lg"
                  title="Actualizar listado"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isPendingRefresh ? "animate-spin text-blue-600" : "text-zinc-500"}`} />
                </Button>
                <button
                  type="button"
                  onClick={() => setTarjetaActiva(null)}
                  className="text-zinc-400 hover:text-zinc-700 p-1 rounded-lg hover:bg-zinc-100"
                  aria-label="Cerrar listado"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Error de actualización si existiera */}
            {errorRefresco && (
              <div className="mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700 flex items-center justify-between">
                <span>{errorRefresco}</span>
                <button
                  type="button"
                  onClick={() => recargarMetricas(false)}
                  className="font-semibold underline"
                >
                  Reintentar
                </button>
              </div>
            )}

            {/* Contenido del listado */}
            <div className="flex-1 overflow-y-auto p-5">
              {isPendingRefresh && (
                <div className="mb-3 flex items-center gap-1.5 text-[11px] text-blue-600 font-medium">
                  <RefreshCw className="h-3 w-3 animate-spin" />
                  Sincronizando con los marcajes más recientes...
                </div>
              )}

              {/* A. SIN CHECAR HOY */}
              {tarjetaActiva === "SIN_CHECAR" && (
                detalleTarjetasHoy.sinChecarHoy.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    No hay empleados pendientes de entrada con turno iniciado en este momento.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-zinc-200">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] uppercase text-zinc-500 font-semibold">
                          <th className="py-2 px-3">Empleado</th>
                          <th className="py-2 px-3">Entrada esperada</th>
                          <th className="py-2 px-3">Horario</th>
                          <th className="py-2 px-3 text-right">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {detalleTarjetasHoy.sinChecarHoy.map((emp) => (
                          <tr key={emp.empleadoId} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 px-3">
                              <p className="font-semibold text-zinc-900">{emp.nombreCompleto}</p>
                              <p className="text-[10px] text-zinc-400">
                                {emp.numeroEmpleado} • {emp.puesto}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-zinc-800 whitespace-nowrap">
                              {emp.horaEntradaProgramada}
                              <span className="text-[10px] text-zinc-400 ml-1">
                                (+{emp.toleranciaMinutos}m)
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${
                                emp.origenHorario === "INDIVIDUAL"
                                  ? "bg-blue-50 text-blue-700 border-blue-200"
                                  : "bg-zinc-100 text-zinc-600 border-zinc-200"
                              }`}>
                                {emp.origenHorario === "INDIVIDUAL" ? "Individual" : "General"}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              {emp.enViajeAutorizado ? (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                                  Permiso viaje
                                </span>
                              ) : (
                                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-700 border border-zinc-200">
                                  Sin entrada
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {/* B. PRESENTES EN EL TALLER */}
              {tarjetaActiva === "PRESENTES" && (
                detalleTarjetasHoy.presentesEnTaller.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    No hay empleados con jornada abierta en este momento.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-zinc-200">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] uppercase text-zinc-500 font-semibold">
                          <th className="py-2 px-3">Empleado</th>
                          <th className="py-2 px-3">Entrada</th>
                          <th className="py-2 px-3">Horario</th>
                          <th className="py-2 px-3 text-right">Situación</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {detalleTarjetasHoy.presentesEnTaller.map((emp) => {
                          const origen = clasificarOrigenMarcaje({ metodoRegistro: emp.metodoRegistro });
                          return (
                            <tr key={emp.empleadoId} className="hover:bg-zinc-50/70">
                              <td className="py-2.5 px-3">
                                <p className="font-semibold text-zinc-900">{emp.nombreCompleto}</p>
                                <p className="text-[10px] text-zinc-400">
                                  {emp.numeroEmpleado} • {emp.puesto}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span className="font-mono font-semibold text-zinc-800 block">
                                  {formatearHoraMerida(emp.horaEntrada)}
                                </span>
                                <span className="text-[9px] text-zinc-400">{origen.etiqueta}</span>
                              </td>
                              <td className="py-2.5 px-3 text-zinc-600 whitespace-nowrap">
                                {emp.horarioAsignado}
                              </td>
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {emp.enDescansoActualmente ? (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                                      En descanso
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                                      En turno
                                    </span>
                                  )}
                                  {emp.esRetardo && (
                                    <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                      +{emp.minutosRetardo}m
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {/* C. EN DESCANSO */}
              {tarjetaActiva === "EN_DESCANSO" && (
                detalleTarjetasHoy.enDescanso.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    Ningún empleado se encuentra en pausa de descanso en este momento.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-zinc-200">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] uppercase text-zinc-500 font-semibold">
                          <th className="py-2 px-3">Empleado</th>
                          <th className="py-2 px-3">Entrada</th>
                          <th className="py-2 px-3">Inicio descanso</th>
                          <th className="py-2 px-3 text-right">Horario</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {detalleTarjetasHoy.enDescanso.map((emp) => (
                          <tr key={emp.empleadoId} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 px-3">
                              <p className="font-semibold text-zinc-900">{emp.nombreCompleto}</p>
                              <p className="text-[10px] text-zinc-400">
                                {emp.numeroEmpleado} • {emp.puesto}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-zinc-600 whitespace-nowrap">
                              {formatearHoraMerida(emp.horaEntrada)}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-amber-800 whitespace-nowrap">
                              {formatearHoraMerida(emp.horaInicioDescanso)}
                            </td>
                            <td className="py-2.5 px-3 text-right text-zinc-600 whitespace-nowrap">
                              {emp.horarioAsignado}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {/* D. HORAS EXTRAS HOY */}
              {tarjetaActiva === "HORAS_EXTRAS" && (
                detalleTarjetasHoy.horasExtrasHoy.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    No se han registrado horas extras acumuladas el día de hoy.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-zinc-200">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] uppercase text-zinc-500 font-semibold">
                          <th className="py-2 px-3">Empleado</th>
                          <th className="py-2 px-3">Horario asignado</th>
                          <th className="py-2 px-3">Entrada / Salida</th>
                          <th className="py-2 px-3 text-right">Tiempo extra</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {detalleTarjetasHoy.horasExtrasHoy.map((emp) => (
                          <tr key={emp.empleadoId} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 px-3">
                              <p className="font-semibold text-zinc-900">{emp.nombreCompleto}</p>
                              <p className="text-[10px] text-zinc-400">
                                {emp.numeroEmpleado} • {emp.puesto}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="text-zinc-700 block">{emp.horarioAsignado}</span>
                              <span className="text-[9px] text-zinc-400">
                                {emp.origenHorario === "INDIVIDUAL" ? "Horario individual" : "Horario general"}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-zinc-700 whitespace-nowrap">
                              {formatearHoraMerida(emp.horaEntrada)} — {formatearHoraMerida(emp.horaSalida)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                                +{formatearMinutosAHoras(emp.minutosExtra)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}

              {/* E. RETARDOS HOY */}
              {tarjetaActiva === "RETARDOS" && (
                detalleTarjetasHoy.retardosHoy.length === 0 ? (
                  <div className="py-10 text-center text-xs text-zinc-500">
                    Sin retardos registrados el día de hoy.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-zinc-200">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] uppercase text-zinc-500 font-semibold">
                          <th className="py-2 px-3">Empleado</th>
                          <th className="py-2 px-3">Entrada programada</th>
                          <th className="py-2 px-3">Entrada real</th>
                          <th className="py-2 px-3 text-right">Retraso</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {detalleTarjetasHoy.retardosHoy.map((emp) => (
                          <tr key={emp.empleadoId} className="hover:bg-zinc-50/70">
                            <td className="py-2.5 px-3">
                              <p className="font-semibold text-zinc-900">{emp.nombreCompleto}</p>
                              <p className="text-[10px] text-zinc-400">
                                {emp.numeroEmpleado} • {emp.puesto}
                              </p>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-zinc-700 whitespace-nowrap">
                              {emp.horaEntradaProgramada}
                              <span className="text-[10px] text-zinc-400 ml-1">
                                (tol. {emp.toleranciaMinutos}m)
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-zinc-900 whitespace-nowrap">
                              {formatearHoraMerida(emp.horaEntradaReal)}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <span className="font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md">
                                +{emp.minutosRetardo} min
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-zinc-100 bg-zinc-50/40 flex items-center justify-between text-[11px] text-zinc-500">
              <span>
                {ultimoRefresco && mounted
                  ? `Actualizado: ${ultimoRefresco.toLocaleTimeString("es-MX", { timeZone: "America/Merida", hour: "2-digit", minute: "2-digit" })}`
                  : "Sincronización en tiempo real activa"}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setTarjetaActiva(null)}
                className="rounded-xl text-xs h-7 px-3"
              >
                Cerrar
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Vista Previa de Selfie Facial */}
      {fotoModalUrl && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xs w-full p-5 shadow-2xl text-center space-y-3 border border-zinc-200 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-zinc-900 flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-blue-600" />
                Validación Facial en Vivo
              </span>
              <button
                type="button"
                onClick={() => setFotoModalUrl(null)}
                className="text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative w-48 h-48 mx-auto rounded-full overflow-hidden border-4 border-blue-600 shadow-md">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={fotoModalUrl} alt="Selfie de asistencia" className="w-full h-full object-cover" />
            </div>

            <p className="text-[10px] text-zinc-500">
              Capturada durante el checado en tiempo real para garantizar identidad inequívoca.
            </p>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setFotoModalUrl(null)}
              className="w-full rounded-xl text-xs"
            >
              Cerrar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
