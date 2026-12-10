"use client";

import * as React from "react";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { notify } from "@/lib/feedback/toast";
import { MAX_EVENTOS_REPROCESO } from "@/lib/validaciones/eventos-biometricos.schema";
import {
  reprocesarEventosBiometricos,
  type EventoBiometricoAdminItem,
  type ReprocesarEventosBiometricosResult,
} from "../actions";
import {
  etiquetaEstadoEvento,
  etiquetaTipoMarcacion,
  formatearFechaHoraMerida,
  validarLoteReprocesoUi,
} from "../eventos-bandeja-helpers";

interface ReprocesarEventosDialogProps {
  isOpen: boolean;
  eventos: EventoBiometricoAdminItem[];
  permitirReprocesoConfig: boolean;
  onClose: () => void;
  onCompleted: (resultado: ReprocesarEventosBiometricosResult) => void;
}

export function ReprocesarEventosDialog({
  isOpen,
  eventos,
  permitirReprocesoConfig,
  onClose,
  onCompleted,
}: ReprocesarEventosDialogProps) {
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [resultadoServidor, setResultadoServidor] =
    useState<ReprocesarEventosBiometricosResult | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!isOpen || eventos.length === 0) return null;

  const eventosPorId = new Map(eventos.map((e) => [e.id, e]));
  const validacionPrevia = validarLoteReprocesoUi(
    eventos.map((e) => e.id),
    eventosPorId,
    permitirReprocesoConfig
  );

  function handleConfirmar() {
    if (isPending) return;
    setErrorLocal(null);

    if (!validacionPrevia.ok) {
      setErrorLocal(validacionPrevia.error);
      return;
    }

    const payload = {
      eventoIds: validacionPrevia.eventoIds,
      permitirReprocesoConfig: validacionPrevia.permitirReprocesoConfig,
    };

    startTransition(async () => {
      try {
        const res = await reprocesarEventosBiometricos(payload);
        setResultadoServidor(res);

        if (!res.success) {
          const msg = res.error || "El servidor rechazó el reprocesamiento.";
          setErrorLocal(msg);
          notify.error("Error al reprocesar", msg);
          return;
        }

        const resumen = res.resumen;
        if (resumen && resumen.errores > 0) {
          notify.warning(
            "Reprocesamiento finalizado con incidencias",
            `Procesados: ${resumen.procesados}, omitidos: ${resumen.omitidos}, errores: ${resumen.errores}.`
          );
        } else if (resumen) {
          notify.success(
            "Reprocesamiento completado",
            `Proyectados: ${resumen.proyectados} · En revisión: ${resumen.pendientesRevision} · Omitidos: ${resumen.omitidos}.`
          );
        }

        onCompleted(res);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Error inesperado al comunicarse con el servidor.";
        setErrorLocal(msg);
        notify.error("Error de reprocesamiento", msg);
      }
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200/90 shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reprocesar-eventos-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 bg-[#FAFAFC]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shadow-xs">
              <RefreshCw className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2
                id="reprocesar-eventos-title"
                className="text-sm font-semibold tracking-tight text-zinc-900"
              >
                Reprocesar Eventos Biométricos (T2)
              </h2>
              <p className="text-[11px] text-zinc-500">
                Ejecución explícita y auditada sobre {eventos.length} evento
                {eventos.length === 1 ? "" : "s"} (límite máximo: {MAX_EVENTOS_REPROCESO}).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="text-zinc-400 hover:text-zinc-700 transition-colors p-1 rounded-lg hover:bg-zinc-100 disabled:opacity-50"
            aria-label="Cerrar diálogo de reprocesamiento"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {errorLocal && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorLocal}</span>
            </div>
          )}

          {!resultadoServidor ? (
            <>
              <div className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3.5 space-y-1.5 text-zinc-700">
                <p className="font-semibold text-zinc-900">
                  Se intentará reprocesar{" "}
                  <span className="font-mono">{eventos.length}</span> evento
                  {eventos.length === 1 ? "" : "s"} mediante la RPC T2 del servidor.
                </p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  El servidor verificará en PostgreSQL las reglas de precorte histórico, dispositivo
                  activo, tolerancias calibradas, vinculación biométrica literal activa y ventana
                  anti-duplicado de 60 segundos. Ningún evento proyectado o excluido será modificado.
                </p>
                {permitirReprocesoConfig && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5 mt-2">
                    Modo activo: incluye eventos en{" "}
                    <code className="font-mono">PENDIENTE_CONFIGURACION</code> (solo efectivo si el
                    dispositivo ya fue calibrado).
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-zinc-200/80 overflow-hidden">
                <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200/70 text-[11px] font-semibold text-zinc-600">
                  Eventos incluidos en el lote ({eventos.length})
                </div>
                <ul className="divide-y divide-zinc-100 max-h-48 overflow-y-auto">
                  {eventos.map((ev) => {
                    const badge = etiquetaEstadoEvento(ev.estado_procesamiento);
                    return (
                      <li
                        key={ev.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-zinc-900">
                            PIN &quot;{ev.codigo_biometrico_recibido ?? "—"}&quot;
                          </span>
                          <span className="text-zinc-400 mx-1.5">·</span>
                          <span className="text-zinc-700">
                            {etiquetaTipoMarcacion(ev.estado_interpretado)}
                          </span>
                          <span className="block text-[10px] text-zinc-500 truncate">
                            {ev.numero_serie} · {formatearFechaHoraMerida(ev.fecha_hora_utc)}
                          </span>
                        </div>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {resultadoServidor.success && resultadoServidor.resumen && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 space-y-2">
                  <p className="font-semibold text-emerald-900 flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    Resultado confirmado por el servidor
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="bg-white rounded-lg border border-emerald-200/70 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">Proyectados</span>
                      <strong className="text-emerald-700 text-sm">
                        {resultadoServidor.resumen.proyectados}
                      </strong>
                    </div>
                    <div className="bg-white rounded-lg border border-amber-200/70 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">A revisión</span>
                      <strong className="text-amber-700 text-sm">
                        {resultadoServidor.resumen.pendientesRevision}
                      </strong>
                    </div>
                    <div className="bg-white rounded-lg border border-zinc-200 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">Omitidos</span>
                      <strong className="text-zinc-800 text-sm">
                        {resultadoServidor.resumen.omitidos}
                      </strong>
                    </div>
                    <div className="bg-white rounded-lg border border-zinc-200 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">Pend. config.</span>
                      <strong className="text-zinc-800 text-sm">
                        {resultadoServidor.resumen.pendientesConfiguracion}
                      </strong>
                    </div>
                    <div className="bg-white rounded-lg border border-zinc-200 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">Precorte</span>
                      <strong className="text-zinc-800 text-sm">
                        {resultadoServidor.resumen.precorte}
                      </strong>
                    </div>
                    <div className="bg-white rounded-lg border border-rose-200/70 px-2.5 py-1.5">
                      <span className="text-zinc-500 block">Errores</span>
                      <strong className="text-rose-700 text-sm">
                        {resultadoServidor.resumen.errores}
                      </strong>
                    </div>
                  </div>
                </div>
              )}

              {resultadoServidor.resultados && resultadoServidor.resultados.length > 0 && (
                <div className="rounded-xl border border-zinc-200/80 overflow-hidden">
                  <div className="px-3 py-2 bg-zinc-50 border-b border-zinc-200/70 text-[11px] font-semibold text-zinc-600">
                    Detalle por evento
                  </div>
                  <ul className="divide-y divide-zinc-100 max-h-48 overflow-y-auto">
                    {resultadoServidor.resultados.map((item) => (
                      <li
                        key={item.eventoId}
                        className="px-3 py-2 flex items-start justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-zinc-800 truncate">{item.eventoId}</p>
                          {item.motivo && (
                            <p className="text-[10px] text-zinc-500 break-words mt-0.5">
                              {item.motivo}
                            </p>
                          )}
                        </div>
                        <Badge
                          variant={
                            item.estadoProcesamiento === "PROYECTADO"
                              ? "success"
                              : item.resultado.startsWith("ERROR")
                                ? "danger"
                                : item.omitido
                                  ? "default"
                                  : "warning"
                          }
                        >
                          {item.resultado}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-6 py-3.5 border-t border-zinc-100 bg-[#FAFAFC]">
          {!resultadoServidor ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                disabled={isPending}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={isPending || !validacionPrevia.ok}
                onClick={handleConfirmar}
              >
                {isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Reprocesando...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Confirmar reproceso ({eventos.length})
                  </>
                )}
              </Button>
            </>
          ) : (
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              Cerrar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
