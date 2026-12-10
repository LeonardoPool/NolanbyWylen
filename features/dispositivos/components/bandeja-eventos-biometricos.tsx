"use client";

import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Filter,
  Fingerprint,
  Inbox,
  Loader2,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MAX_EVENTOS_REPROCESO } from "@/lib/validaciones/eventos-biometricos.schema";
import {
  consultarEventosBiometricosPendientes,
  type DispositivoResumen,
  type EventoBiometricoAdminItem,
  type ReprocesarEventosBiometricosResult,
  type ResolverEventoBiometricoAdminResult,
} from "../actions";
import {
  FILTROS_BANDEJA_INICIALES,
  construirFiltrosConsultaEventos,
  esEventoElegibleReproceso,
  esEventoElegibleResolucionAdmin,
  etiquetaEstadoEvento,
  etiquetaTipoMarcacion,
  formatearFechaHoraCortaMerida,
  type FiltroEstadoBandeja,
  type FiltrosBandejaEventosState,
} from "../eventos-bandeja-helpers";
import { EventoDetalleDialog } from "./evento-detalle-dialog";
import { ReprocesarEventosDialog } from "./reprocesar-eventos-dialog";
import { ResolverEventoDialog } from "./resolver-evento-dialog";

interface BandejaEventosBiometricosProps {
  dispositivos: DispositivoResumen[];
}

interface ResumenConteosBandeja {
  totalPendientes: number | null;
  pendientesRevision: number | null;
  pendientesConfiguracion: number | null;
  recibidos: number | null;
}

const TAMANO_PAGINA_BANDEJA = 15;

export function BandejaEventosBiometricos({
  dispositivos,
}: BandejaEventosBiometricosProps) {
  // Filtros en edición vs filtros aplicados (consulta real en servidor)
  const [filtrosDraft, setFiltrosDraft] = useState<FiltrosBandejaEventosState>(
    FILTROS_BANDEJA_INICIALES
  );
  const [filtrosAplicados, setFiltrosAplicados] = useState<FiltrosBandejaEventosState>(
    FILTROS_BANDEJA_INICIALES
  );
  const [pagina, setPagina] = useState(1);
  const [permitirReprocesoConfig, setPermitirReprocesoConfig] = useState(false);

  // Estado de datos del servidor
  const [eventos, setEventos] = useState<EventoBiometricoAdminItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPaginas, setTotalPaginas] = useState(0);
  const [resumen, setResumen] = useState<ResumenConteosBandeja>({
    totalPendientes: null,
    pendientesRevision: null,
    pendientesConfiguracion: null,
    recibidos: null,
  });
  const [migracionT2Pendiente, setMigracionT2Pendiente] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [cargandoResumen, setCargandoResumen] = useState(true);
  const [errorConsulta, setErrorConsulta] = useState<string | null>(null);

  // Selección para reproceso en lote (máximo 50)
  const [seleccionIds, setSeleccionIds] = useState<string[]>([]);
  const [avisoOperacion, setAvisoOperacion] = useState<{
    tipo: "success" | "warning" | "error";
    titulo: string;
    detalle: string;
  } | null>(null);

  // Modales (con key para estado limpio al abrir)
  const [eventoDetalle, setEventoDetalle] = useState<EventoBiometricoAdminItem | null>(null);
  const [eventosParaReprocesar, setEventosParaReprocesar] = useState<
    EventoBiometricoAdminItem[]
  >([]);
  const [modalReprocesoKey, setModalReprocesoKey] = useState(0);
  const [eventoParaResolver, setEventoParaResolver] =
    useState<EventoBiometricoAdminItem | null>(null);
  const [modalResolucionKey, setModalResolucionKey] = useState(0);

  const [consultaNonce, setConsultaNonce] = useState(0);
  const [resumenNonce, setResumenNonce] = useState(0);

  useEffect(() => {
    let cancelado = false;

    async function ejecutarResumen() {
      try {
        const [resTotal, resRev, resCfg, resRec] = await Promise.all([
          consultarEventosBiometricosPendientes({ pagina: 1, tamanoPagina: 1 }),
          consultarEventosBiometricosPendientes({
            pagina: 1,
            tamanoPagina: 1,
            estados: ["PENDIENTE_REVISION"],
          }),
          consultarEventosBiometricosPendientes({
            pagina: 1,
            tamanoPagina: 1,
            estados: ["PENDIENTE_CONFIGURACION"],
          }),
          consultarEventosBiometricosPendientes({
            pagina: 1,
            tamanoPagina: 1,
            estados: ["RECIBIDO"],
          }),
        ]);

        if (cancelado) return;

        if (
          resTotal.migracionPendiente ||
          resRev.migracionPendiente ||
          resCfg.migracionPendiente ||
          resRec.migracionPendiente
        ) {
          setMigracionT2Pendiente(true);
          setResumen({
            totalPendientes: null,
            pendientesRevision: null,
            pendientesConfiguracion: null,
            recibidos: null,
          });
          return;
        }

        setResumen({
          totalPendientes: resTotal.success ? resTotal.total : null,
          pendientesRevision: resRev.success ? resRev.total : null,
          pendientesConfiguracion: resCfg.success ? resCfg.total : null,
          recibidos: resRec.success ? resRec.total : null,
        });
      } catch {
        if (cancelado) return;
        setResumen({
          totalPendientes: null,
          pendientesRevision: null,
          pendientesConfiguracion: null,
          recibidos: null,
        });
      } finally {
        if (!cancelado) {
          setCargandoResumen(false);
        }
      }
    }

    void ejecutarResumen();
    return () => {
      cancelado = true;
    };
  }, [resumenNonce]);

  useEffect(() => {
    let cancelado = false;

    async function ejecutarConsulta() {
      try {
        const params = construirFiltrosConsultaEventos(
          filtrosAplicados,
          pagina,
          TAMANO_PAGINA_BANDEJA
        );
        const res = await consultarEventosBiometricosPendientes(params);

        if (cancelado) return;

        if (res.migracionPendiente) {
          setMigracionT2Pendiente(true);
          setEventos([]);
          setTotal(0);
          setTotalPaginas(0);
          setSeleccionIds([]);
          return;
        }

        setMigracionT2Pendiente(false);

        if (!res.success) {
          setEventos([]);
          setTotal(0);
          setTotalPaginas(0);
          setSeleccionIds([]);
          setErrorConsulta(
            res.error || "No se pudieron consultar los eventos biométricos pendientes."
          );
          return;
        }

        setEventos(res.eventos);
        setTotal(res.total);
        setTotalPaginas(res.totalPaginas);
        setSeleccionIds([]);
      } catch (err) {
        if (cancelado) return;
        setEventos([]);
        setTotal(0);
        setTotalPaginas(0);
        setSeleccionIds([]);
        setErrorConsulta(
          err instanceof Error
            ? err.message
            : "Error inesperado al consultar la bandeja de eventos."
        );
      } finally {
        if (!cancelado) {
          setCargando(false);
        }
      }
    }

    void ejecutarConsulta();
    return () => {
      cancelado = true;
    };
  }, [filtrosAplicados, pagina, consultaNonce]);

  function dispararRecargaConsulta() {
    setCargando(true);
    setErrorConsulta(null);
    setConsultaNonce((n) => n + 1);
  }

  function dispararRecargaResumen() {
    setCargandoResumen(true);
    setResumenNonce((n) => n + 1);
  }

  const eventosElegiblesPagina = useMemo(
    () =>
      eventos.filter((ev) => esEventoElegibleReproceso(ev, permitirReprocesoConfig)),
    [eventos, permitirReprocesoConfig]
  );

  const seleccionSet = useMemo(() => new Set(seleccionIds), [seleccionIds]);

  const todosElegiblesSeleccionados = useMemo(() => {
    if (eventosElegiblesPagina.length === 0) return false;
    return eventosElegiblesPagina.every((ev) => seleccionSet.has(ev.id));
  }, [eventosElegiblesPagina, seleccionSet]);

  function handleAplicarFiltros(e: React.FormEvent) {
    e.preventDefault();
    setAvisoOperacion(null);
    setCargando(true);
    setErrorConsulta(null);
    setPagina(1);
    setFiltrosAplicados({ ...filtrosDraft });
  }

  function handleLimpiarFiltros() {
    setAvisoOperacion(null);
    setCargando(true);
    setErrorConsulta(null);
    setFiltrosDraft(FILTROS_BANDEJA_INICIALES);
    setFiltrosAplicados(FILTROS_BANDEJA_INICIALES);
    setPagina(1);
  }

  function handleFiltroRapidoEstado(estado: FiltroEstadoBandeja) {
    setAvisoOperacion(null);
    const siguientes: FiltrosBandejaEventosState = {
      ...filtrosAplicados,
      estado,
    };
    setCargando(true);
    setErrorConsulta(null);
    setFiltrosDraft(siguientes);
    setFiltrosAplicados(siguientes);
    setPagina(1);
  }

  function handleToggleSeleccion(eventoId: string) {
    setSeleccionIds((prev) => {
      if (prev.includes(eventoId)) {
        return prev.filter((id) => id !== eventoId);
      }
      if (prev.length >= MAX_EVENTOS_REPROCESO) {
        return prev;
      }
      return [...prev, eventoId];
    });
  }

  function handleToggleTodosPagina() {
    if (todosElegiblesSeleccionados) {
      setSeleccionIds([]);
      return;
    }
    setSeleccionIds(
      eventosElegiblesPagina.slice(0, MAX_EVENTOS_REPROCESO).map((ev) => ev.id)
    );
  }

  function abrirReprocesoLote(lista: EventoBiometricoAdminItem[]) {
    if (lista.length === 0) return;
    setEventosParaReprocesar(lista.slice(0, MAX_EVENTOS_REPROCESO));
    setModalReprocesoKey((k) => k + 1);
  }

  function abrirResolucion(evento: EventoBiometricoAdminItem) {
    if (!esEventoElegibleResolucionAdmin(evento)) return;
    setEventoParaResolver(evento);
    setModalResolucionKey((k) => k + 1);
  }

  function handleReprocesoCompletado(res: ReprocesarEventosBiometricosResult) {
    if (res.success && res.resumen) {
      const r = res.resumen;
      setAvisoOperacion({
        tipo: r.errores > 0 ? "warning" : "success",
        titulo:
          r.errores > 0
            ? "Reprocesamiento completado con incidencias"
            : "Reprocesamiento confirmado por el servidor",
        detalle: `Solicitados: ${r.totalSolicitados} · Proyectados: ${r.proyectados} · Pend. revisión: ${r.pendientesRevision} · Pend. config.: ${r.pendientesConfiguracion} · Precorte: ${r.precorte} · Omitidos: ${r.omitidos} · Errores: ${r.errores}.`,
      });
    } else if (!res.success) {
      setAvisoOperacion({
        tipo: "error",
        titulo: "Error en reprocesamiento",
        detalle: res.error || "El servidor rechazó la operación.",
      });
    }
    setSeleccionIds([]);
    dispararRecargaConsulta();
    dispararRecargaResumen();
  }

  function handleResolucionExitosa(res: ResolverEventoBiometricoAdminResult) {
    setAvisoOperacion({
      tipo: "success",
      titulo: "Resolución administrativa registrada",
      detalle:
        res.message ||
        `Evento actualizado a ${res.estadoProcesamiento ?? "estado terminal"} bajo auditoría.`,
    });
    setSeleccionIds([]);
    dispararRecargaConsulta();
    dispararRecargaResumen();
  }

  function handleRecargarTodo() {
    setAvisoOperacion(null);
    dispararRecargaConsulta();
    dispararRecargaResumen();
  }

  const hayFiltrosActivos =
    filtrosAplicados.estado !== "TODOS" ||
    filtrosAplicados.dispositivoId !== "todos" ||
    filtrosAplicados.codigoBiometrico.length > 0 ||
    filtrosAplicados.fechaDesde.length > 0 ||
    filtrosAplicados.fechaHasta.length > 0;

  const eventosSeleccionadosObj = useMemo(
    () =>
      eventos.filter(
        (ev) =>
          seleccionSet.has(ev.id) &&
          esEventoElegibleReproceso(ev, permitirReprocesoConfig)
      ),
    [eventos, seleccionSet, permitirReprocesoConfig]
  );

  const rangoDesde = total === 0 ? 0 : (pagina - 1) * TAMANO_PAGINA_BANDEJA + 1;
  const rangoHasta = Math.min(total, pagina * TAMANO_PAGINA_BANDEJA);

  return (
    <section aria-label="Bandeja de eventos biométricos" className="space-y-4">
      <Card>
        <CardHeader className="pb-3 space-y-4">
          {/* Título y acciones superiores */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-sm flex items-center gap-2">
                <Inbox className="h-4 w-4 text-zinc-500" strokeWidth={1.75} />
                Bandeja de eventos biométricos
              </CardTitle>
              <CardDescription>
                Supervisión de eventos T1/T2 que requieren reprocesamiento controlado o resolución
                administrativa auditada.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="whitespace-nowrap"
                disabled={cargando || cargandoResumen}
                onClick={handleRecargarTodo}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 shrink-0 ${cargando ? "animate-spin" : ""}`}
                />
                Actualizar
              </Button>

              <Button
                type="button"
                variant="primary"
                size="sm"
                className="whitespace-nowrap"
                disabled={
                  migracionT2Pendiente ||
                  cargando ||
                  eventosSeleccionadosObj.length === 0
                }
                onClick={() => abrirReprocesoLote(eventosSeleccionadosObj)}
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                Reprocesar lote ({eventosSeleccionadosObj.length}/{MAX_EVENTOS_REPROCESO})
              </Button>
            </div>
          </div>

          {/* Aviso de migración F7.3 pendiente */}
          {migracionT2Pendiente && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <div>
                <p className="font-semibold">
                  Migración T2 pendiente de aplicación en Supabase
                </p>
                <p className="text-amber-800/90 mt-0.5">
                  La migración{" "}
                  <code className="font-mono">
                    20261209000001_t2_vinculaciones_y_trazabilidad.sql
                  </code>{" "}
                  aún no se ha desplegado en producción. La bandeja mostrará los eventos reales en
                  cuanto se autorice su aplicación.
                </p>
              </div>
            </div>
          )}

          {/* Resumen compacto de indicadores (solo categorías reales disponibles en la consulta) */}
          {!migracionT2Pendiente && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => handleFiltroRapidoEstado("TODOS")}
                className={`text-left rounded-xl border px-3.5 py-2.5 transition-all ${
                  filtrosAplicados.estado === "TODOS"
                    ? "border-zinc-900 bg-zinc-50/90 shadow-2xs"
                    : "border-zinc-200/80 bg-[#FAF9F6] hover:border-zinc-300"
                }`}
              >
                <p className="text-[11px] font-medium text-zinc-500">Total pendientes</p>
                <p className="text-lg font-semibold tracking-tight text-zinc-900 mt-0.5">
                  {cargandoResumen && resumen.totalPendientes === null
                    ? "…"
                    : (resumen.totalPendientes ?? "—")}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleFiltroRapidoEstado("PENDIENTE_REVISION")}
                className={`text-left rounded-xl border px-3.5 py-2.5 transition-all ${
                  filtrosAplicados.estado === "PENDIENTE_REVISION"
                    ? "border-amber-600 bg-amber-50/70 shadow-2xs"
                    : "border-zinc-200/80 bg-[#FAF9F6] hover:border-amber-300"
                }`}
              >
                <p className="text-[11px] font-medium text-zinc-500">Pendientes de revisión</p>
                <p className="text-lg font-semibold tracking-tight text-amber-700 mt-0.5">
                  {cargandoResumen && resumen.pendientesRevision === null
                    ? "…"
                    : (resumen.pendientesRevision ?? "—")}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleFiltroRapidoEstado("PENDIENTE_CONFIGURACION")}
                className={`text-left rounded-xl border px-3.5 py-2.5 transition-all ${
                  filtrosAplicados.estado === "PENDIENTE_CONFIGURACION"
                    ? "border-zinc-700 bg-zinc-100/80 shadow-2xs"
                    : "border-zinc-200/80 bg-[#FAF9F6] hover:border-zinc-300"
                }`}
              >
                <p className="text-[11px] font-medium text-zinc-500">Pendientes de config.</p>
                <p className="text-lg font-semibold tracking-tight text-zinc-800 mt-0.5">
                  {cargandoResumen && resumen.pendientesConfiguracion === null
                    ? "…"
                    : (resumen.pendientesConfiguracion ?? "—")}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleFiltroRapidoEstado("RECIBIDO")}
                className={`text-left rounded-xl border px-3.5 py-2.5 transition-all ${
                  filtrosAplicados.estado === "RECIBIDO"
                    ? "border-zinc-700 bg-zinc-100/80 shadow-2xs"
                    : "border-zinc-200/80 bg-[#FAF9F6] hover:border-zinc-300"
                }`}
              >
                <p className="text-[11px] font-medium text-zinc-500">Recibidos (T1)</p>
                <p className="text-lg font-semibold tracking-tight text-zinc-800 mt-0.5">
                  {cargandoResumen && resumen.recibidos === null
                    ? "…"
                    : (resumen.recibidos ?? "—")}
                </p>
              </button>
            </div>
          )}

          {/* Barra de filtros reales */}
          {!migracionT2Pendiente && (
            <form
              onSubmit={handleAplicarFiltros}
              className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3 space-y-2.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                <div className="space-y-1">
                  <label
                    htmlFor="filtro-ev-estado"
                    className="text-[11px] font-medium text-zinc-600 block"
                  >
                    Estado
                  </label>
                  <select
                    id="filtro-ev-estado"
                    value={filtrosDraft.estado}
                    onChange={(e) =>
                      setFiltrosDraft((prev) => ({
                        ...prev,
                        estado: e.target.value as FiltroEstadoBandeja,
                      }))
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                  >
                    <option value="TODOS">Todos los pendientes</option>
                    <option value="PENDIENTE_REVISION">Pendiente de revisión</option>
                    <option value="PENDIENTE_CONFIGURACION">Pendiente de configuración</option>
                    <option value="RECIBIDO">Recibido (T1)</option>
                    <option value="ERROR_PROCESAMIENTO">Error de procesamiento</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filtro-ev-dispositivo"
                    className="text-[11px] font-medium text-zinc-600 block"
                  >
                    Dispositivo
                  </label>
                  <select
                    id="filtro-ev-dispositivo"
                    value={filtrosDraft.dispositivoId}
                    onChange={(e) =>
                      setFiltrosDraft((prev) => ({
                        ...prev,
                        dispositivoId: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                  >
                    <option value="todos">Todos los dispositivos</option>
                    {dispositivos.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nombre} ({d.identificador_serie})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filtro-ev-pin"
                    className="text-[11px] font-medium text-zinc-600 block"
                  >
                    PIN literal
                  </label>
                  <input
                    id="filtro-ev-pin"
                    type="text"
                    inputMode="text"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={50}
                    value={filtrosDraft.codigoBiometrico}
                    onChange={(e) =>
                      setFiltrosDraft((prev) => ({
                        ...prev,
                        codigoBiometrico: e.target.value,
                      }))
                    }
                    placeholder='Exacto: "1", "01", "001"'
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono text-zinc-900 placeholder:font-sans placeholder:text-zinc-400 focus:border-zinc-900 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filtro-ev-desde"
                    className="text-[11px] font-medium text-zinc-600 block"
                  >
                    Desde
                  </label>
                  <input
                    id="filtro-ev-desde"
                    type="date"
                    value={filtrosDraft.fechaDesde}
                    onChange={(e) =>
                      setFiltrosDraft((prev) => ({
                        ...prev,
                        fechaDesde: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="filtro-ev-hasta"
                    className="text-[11px] font-medium text-zinc-600 block"
                  >
                    Hasta
                  </label>
                  <input
                    id="filtro-ev-hasta"
                    type="date"
                    value={filtrosDraft.fechaHasta}
                    onChange={(e) =>
                      setFiltrosDraft((prev) => ({
                        ...prev,
                        fechaHasta: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs text-zinc-900 focus:border-zinc-900 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-zinc-200/60">
                <label
                  htmlFor="filtro-ev-reproceso-cfg"
                  className="flex items-start gap-2 text-[11px] text-zinc-600 cursor-pointer select-none min-w-0"
                >
                  <input
                    id="filtro-ev-reproceso-cfg"
                    name="permitirReprocesoConfig"
                    type="checkbox"
                    checked={permitirReprocesoConfig}
                    onChange={(e) => {
                      setPermitirReprocesoConfig(e.target.checked);
                      setSeleccionIds([]);
                    }}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded border-zinc-300 accent-zinc-900"
                  />
                  <span className="leading-snug">
                    <Settings2 className="h-3.5 w-3.5 text-zinc-400 inline-block mr-1 -mt-0.5 align-middle" />
                    Habilitar reproceso de{" "}
                    <code className="font-mono break-all">PENDIENTE_CONFIGURACION</code> (solo tras
                    calibrar el equipo)
                  </span>
                </label>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  {hayFiltrosActivos && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="whitespace-nowrap"
                      disabled={cargando}
                      onClick={handleLimpiarFiltros}
                    >
                      <X className="h-3.5 w-3.5 shrink-0" />
                      Limpiar
                    </Button>
                  )}
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    className="whitespace-nowrap"
                    disabled={cargando}
                  >
                    <Filter className="h-3.5 w-3.5 shrink-0" />
                    Aplicar filtros
                  </Button>
                </div>
              </div>
            </form>
          )}
        </CardHeader>

        <CardContent className="space-y-3">
          {/* Resultado real de última operación */}
          {avisoOperacion && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
                avisoOperacion.tipo === "success"
                  ? "border-emerald-200 bg-emerald-50/80 text-emerald-900"
                  : avisoOperacion.tipo === "warning"
                    ? "border-amber-200 bg-amber-50/80 text-amber-900"
                    : "border-rose-200 bg-rose-50/80 text-rose-900"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {avisoOperacion.tipo === "success" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-700" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-semibold">{avisoOperacion.titulo}</p>
                  <p className="text-[11px] opacity-90 mt-0.5">{avisoOperacion.detalle}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAvisoOperacion(null)}
                className="p-0.5 rounded hover:bg-black/5"
                aria-label="Ocultar aviso"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Error de consulta */}
          {errorConsulta && !migracionT2Pendiente && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-rose-900">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
                <div>
                  <p className="font-semibold">Error al consultar eventos biométricos</p>
                  <p className="text-rose-800/90 mt-0.5">{errorConsulta}</p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleRecargarTodo}
                className="shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reintentar
              </Button>
            </div>
          )}

          {/* Estado de carga */}
          {cargando && !migracionT2Pendiente && (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-zinc-500">
              <Loader2 className="h-5 w-5 animate-spin text-zinc-400" />
              <p className="text-xs">Consultando eventos biométricos pendientes...</p>
            </div>
          )}

          {/* Tabla vacía */}
          {!cargando && !errorConsulta && !migracionT2Pendiente && eventos.length === 0 && (
            <div className="py-10 text-center space-y-2">
              <div className="mx-auto h-10 w-10 rounded-xl bg-zinc-100 text-zinc-400 flex items-center justify-center">
                <Inbox className="h-5 w-5" />
              </div>
              <p className="text-xs font-medium text-zinc-700">
                No hay eventos biométricos pendientes para los filtros seleccionados
              </p>
              <p className="text-[11px] text-zinc-500">
                Los eventos históricos excluidos y los ya proyectados no aparecen en esta bandeja de
                intervención.
              </p>
            </div>
          )}

          {/* Tabla compacta administrativa */}
          {!cargando && !errorConsulta && !migracionT2Pendiente && eventos.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200/80 text-[11px] font-semibold text-zinc-500">
                      <th className="py-2 pr-1.5 w-6">
                        <input
                          id="ev-seleccionar-todos"
                          name="seleccionarTodosEventos"
                          type="checkbox"
                          checked={todosElegiblesSeleccionados}
                          disabled={eventosElegiblesPagina.length === 0}
                          onChange={handleToggleTodosPagina}
                          aria-label="Seleccionar todos los eventos elegibles de esta página"
                          className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900 disabled:opacity-40"
                        />
                      </th>
                      <th className="py-2 px-1.5">Fecha y hora</th>
                      <th className="py-2 px-1.5">Dispositivo</th>
                      <th className="py-2 px-1.5">PIN</th>
                      <th className="py-2 px-1.5">Marcación</th>
                      <th className="py-2 px-1.5">Estado</th>
                      <th className="py-2 px-1.5">Empleado</th>
                      <th className="py-2 px-1.5">Motivo</th>
                      <th className="py-2 pl-1.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 text-[11px]">
                    {eventos.map((ev) => {
                      const badge = etiquetaEstadoEvento(ev.estado_procesamiento);
                      const elegibleReproceso = esEventoElegibleReproceso(
                        ev,
                        permitirReprocesoConfig
                      );
                      const elegibleResolucion = esEventoElegibleResolucionAdmin(ev);
                      const seleccionado = seleccionSet.has(ev.id);

                      return (
                        <tr
                          key={ev.id}
                          className="hover:bg-zinc-50/70 transition-colors align-middle"
                        >
                          <td className="py-2 pr-1.5">
                            <input
                              id={`ev-sel-${ev.id}`}
                              name="eventoSeleccionado"
                              type="checkbox"
                              checked={seleccionado}
                              disabled={
                                !elegibleReproceso ||
                                (!seleccionado && seleccionIds.length >= MAX_EVENTOS_REPROCESO)
                              }
                              onChange={() => handleToggleSeleccion(ev.id)}
                              aria-label={`Seleccionar evento ${ev.id}`}
                              className="h-3.5 w-3.5 rounded border-zinc-300 accent-zinc-900 disabled:opacity-30"
                            />
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <p
                              className="text-zinc-900 font-medium font-mono flex items-center gap-1"
                              title={
                                ev.fecha_hora_dispositivo
                                  ? `Equipo: ${ev.fecha_hora_dispositivo}`
                                  : undefined
                              }
                            >
                              <Clock className="h-3 w-3 text-zinc-400 shrink-0" />
                              {formatearFechaHoraCortaMerida(
                                ev.fecha_hora_utc ?? ev.recibido_en_nolan_utc
                              )}
                            </p>
                            {ev.fecha_hora_dispositivo && (
                              <p className="text-[10px] font-mono text-zinc-400 truncate max-w-[130px]">
                                {ev.fecha_hora_dispositivo}
                              </p>
                            )}
                          </td>

                          <td className="py-2 px-1.5">
                            <p
                              className="font-medium text-zinc-800 truncate max-w-[125px]"
                              title={ev.dispositivo?.nombre ?? "Sin catálogo"}
                            >
                              {ev.dispositivo?.nombre ?? "Sin catálogo"}
                            </p>
                            <p className="text-[10px] font-mono text-zinc-500 whitespace-nowrap">
                              {ev.numero_serie}
                            </p>
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-zinc-900 bg-white border border-zinc-300 px-1.5 py-0.5 rounded-md">
                              <Fingerprint className="h-3 w-3 text-zinc-400 shrink-0" />
                              {ev.codigo_biometrico_recibido ?? "—"}
                            </span>
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap text-zinc-700">
                            {etiquetaTipoMarcacion(ev.estado_interpretado)}
                          </td>

                          <td className="py-2 px-1.5 whitespace-nowrap">
                            <Badge variant={badge.variant}>{badge.label}</Badge>
                          </td>

                          <td className="py-2 px-1.5">
                            {ev.empleado ? (
                              <div
                                className="flex items-center gap-1 max-w-[135px]"
                                title={`[${ev.empleado.numero_empleado}] ${ev.empleado.nombre} ${ev.empleado.apellidos}`}
                              >
                                <span className="font-mono text-[10px] bg-zinc-100 border border-zinc-200 px-1 py-0.5 rounded text-zinc-700 shrink-0">
                                  {ev.empleado.numero_empleado}
                                </span>
                                <span className="text-zinc-900 font-medium truncate">
                                  {ev.empleado.nombre} {ev.empleado.apellidos}
                                </span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-zinc-400 whitespace-nowrap">
                                Sin asignar
                              </span>
                            )}
                          </td>

                          <td className="py-2 px-1.5 max-w-[140px]">
                            <p
                              className="text-[10px] text-zinc-600 truncate font-mono"
                              title={ev.motivo_revision ?? "Sin motivo registrado"}
                            >
                              {ev.motivo_revision ?? "—"}
                            </p>
                          </td>

                          <td className="py-2 pl-1.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setEventoDetalle(ev)}
                                title="Ver detalle y trazabilidad"
                              >
                                <Eye className="h-3.5 w-3.5 shrink-0" />
                                Ver
                              </Button>

                              {elegibleReproceso && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px]"
                                  onClick={() => abrirReprocesoLote([ev])}
                                >
                                  <RotateCcw className="h-3 w-3 shrink-0" />
                                  Reprocesar
                                </Button>
                              )}

                              {elegibleResolucion && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-[11px] border-amber-300 text-amber-900 hover:bg-amber-50"
                                  onClick={() => abrirResolucion(ev)}
                                >
                                  <ShieldAlert className="h-3 w-3 shrink-0" />
                                  Resolver
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Paginación real de servidor */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-3 border-t border-zinc-200/70 text-[11px] text-zinc-500">
                <span>
                  Mostrando{" "}
                  <strong className="text-zinc-800">
                    {rangoDesde}–{rangoHasta}
                  </strong>{" "}
                  de <strong className="text-zinc-800">{total}</strong> evento
                  {total === 1 ? "" : "s"} · Página{" "}
                  <strong className="text-zinc-800">{pagina}</strong> de{" "}
                  <strong className="text-zinc-800">{Math.max(1, totalPaginas)}</strong>
                </span>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={cargando || pagina <= 1}
                    onClick={() => {
                      setCargando(true);
                      setErrorConsulta(null);
                      setPagina((p) => Math.max(1, p - 1));
                    }}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Anterior
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={cargando || pagina >= totalPaginas}
                    onClick={() => {
                      setCargando(true);
                      setErrorConsulta(null);
                      setPagina((p) => (p < totalPaginas ? p + 1 : p));
                    }}
                  >
                    Siguiente
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Modales de la bandeja */}
      <EventoDetalleDialog
        isOpen={eventoDetalle !== null}
        evento={eventoDetalle}
        onClose={() => setEventoDetalle(null)}
      />

      <ReprocesarEventosDialog
        key={`reprocesar-${modalReprocesoKey}`}
        isOpen={eventosParaReprocesar.length > 0}
        eventos={eventosParaReprocesar}
        permitirReprocesoConfig={permitirReprocesoConfig}
        onClose={() => setEventosParaReprocesar([])}
        onCompleted={handleReprocesoCompletado}
      />

      <ResolverEventoDialog
        key={`resolver-${modalResolucionKey}`}
        isOpen={eventoParaResolver !== null}
        evento={eventoParaResolver}
        onClose={() => setEventoParaResolver(null)}
        onSuccess={handleResolucionExitosa}
      />
    </section>
  );
}
