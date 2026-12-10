"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Fingerprint,
  Link2,
  ShieldCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { EventoBiometricoAdminItem } from "../actions";
import {
  etiquetaEstadoEvento,
  etiquetaTipoMarcacion,
  formatearFechaHoraMerida,
} from "../eventos-bandeja-helpers";

interface EventoDetalleDialogProps {
  isOpen: boolean;
  evento: EventoBiometricoAdminItem | null;
  onClose: () => void;
}

export function EventoDetalleDialog({
  isOpen,
  evento,
  onClose,
}: EventoDetalleDialogProps) {
  if (!isOpen || !evento) return null;

  const badgeEstado = etiquetaEstadoEvento(evento.estado_procesamiento);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-950/60 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-white border border-zinc-200/90 shadow-2xl overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="evento-detalle-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 bg-[#FAFAFC]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-9 w-9 rounded-xl bg-zinc-900 text-white flex items-center justify-center shadow-xs shrink-0">
              <Fingerprint className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="evento-detalle-title"
                  className="text-sm font-semibold tracking-tight text-zinc-900"
                >
                  Detalle de Evento Biométrico
                </h2>
                <Badge variant={badgeEstado.variant}>{badgeEstado.label}</Badge>
              </div>
              <p className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                ID: {evento.id}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 transition-colors p-1 rounded-lg hover:bg-zinc-100"
            aria-label="Cerrar detalle del evento"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {/* Bloque principal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3 space-y-1">
              <p className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                <Fingerprint className="h-3.5 w-3.5 text-zinc-400" />
                PIN literal recibido
              </p>
              <p className="font-mono text-sm font-bold text-zinc-900">
                {evento.codigo_biometrico_recibido !== null
                  ? `"${evento.codigo_biometrico_recibido}"`
                  : "— (vacío)"}
              </p>
              <p className="text-[11px] text-zinc-500">
                Tipo: <span className="font-medium text-zinc-800">{etiquetaTipoMarcacion(evento.estado_interpretado)}</span>
                {evento.codigo_estado_original !== null && (
                  <span className="font-mono text-zinc-400">
                    {" "}
                    (cód. {evento.codigo_estado_original})
                  </span>
                )}
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3 space-y-1">
              <p className="text-[11px] font-medium text-zinc-500 flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-zinc-400" />
                Dispositivo de origen
              </p>
              <p className="font-semibold text-zinc-900 truncate">
                {evento.dispositivo?.nombre ?? "Dispositivo no enlazado"}
              </p>
              <p className="text-[11px] font-mono text-zinc-500">
                SN: {evento.numero_serie}
                {evento.dispositivo?.modelo ? ` · ${evento.dispositivo.modelo}` : ""}
              </p>
            </div>
          </div>

          {/* Motivo de revisión / error */}
          {evento.motivo_revision && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 flex items-start gap-2.5 text-amber-950">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
              <div className="space-y-0.5 min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                  Motivo / diagnóstico del estado
                </p>
                <p className="font-mono text-[11px] break-all leading-relaxed">
                  {evento.motivo_revision}
                </p>
              </div>
            </div>
          )}

          {/* Fechas y reloj */}
          <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5" />
              Marcas de tiempo ({evento.zona_horaria_referencia})
            </p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
              <div>
                <dt className="text-zinc-500">Hora reportada por equipo</dt>
                <dd className="font-mono text-zinc-900 mt-0.5">
                  {evento.fecha_hora_dispositivo || "—"}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Hora normalizada (Mérida)</dt>
                <dd className="text-zinc-900 mt-0.5">
                  {formatearFechaHoraMerida(evento.fecha_hora_utc)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Recibido en receptor ADMS</dt>
                <dd className="text-zinc-900 mt-0.5">
                  {formatearFechaHoraMerida(evento.recibido_en_receptor_utc)}
                </dd>
              </div>
              <div>
                <dt className="text-zinc-500">Recibido en NOLAN (T1)</dt>
                <dd className="text-zinc-900 mt-0.5">
                  {formatearFechaHoraMerida(evento.recibido_en_nolan_utc)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Trazabilidad disponible */}
          <div className="rounded-xl border border-zinc-200/80 bg-white p-3.5 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5" />
              Trazabilidad e identidad
            </p>
            <dl className="space-y-2 text-[11px]">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-zinc-100">
                <dt className="text-zinc-500 shrink-0">UUID de origen (idempotencia T1)</dt>
                <dd className="font-mono text-zinc-800 break-all sm:text-right">
                  {evento.origen_event_uuid}
                </dd>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-zinc-100">
                <dt className="text-zinc-500 shrink-0">Empleado asociado</dt>
                <dd className="text-zinc-900 font-medium sm:text-right">
                  {evento.empleado
                    ? `[${evento.empleado.numero_empleado}] ${evento.empleado.nombre} ${evento.empleado.apellidos}`
                    : "Sin empleado asociado"}
                </dd>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-zinc-100">
                <dt className="text-zinc-500 shrink-0">Vinculación biométrica utilizada</dt>
                <dd className="font-mono text-zinc-800 break-all sm:text-right">
                  {evento.vinculacion_biometrica_id ?? "Sin vinculación enlazada"}
                </dd>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-zinc-100">
                <dt className="text-zinc-500 shrink-0">Asistencia proyectada</dt>
                <dd className="font-mono text-zinc-800 flex items-center sm:justify-end gap-1 break-all">
                  {evento.asistencia_id ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                      {evento.asistencia_id}
                    </>
                  ) : (
                    "Sin asistencia generada"
                  )}
                </dd>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1 border-b border-zinc-100">
                <dt className="text-zinc-500 shrink-0">Duplicado probable (T1)</dt>
                <dd className="text-zinc-800 sm:text-right">
                  {evento.es_duplicado_probable
                    ? `Sí (ref. ${evento.duplicado_de_evento_id ?? "N/D"})`
                    : "No"}
                </dd>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-3 py-1">
                <dt className="text-zinc-500 flex items-center gap-1 shrink-0">
                  <ShieldCheck className="h-3.5 w-3.5 text-zinc-400" />
                  Último procesamiento / revisor
                </dt>
                <dd className="text-zinc-800 sm:text-right">
                  {evento.procesado_en ? formatearFechaHoraMerida(evento.procesado_en) : "Sin procesar"}
                  {evento.revisado_por_perfil_id && (
                    <span className="block font-mono text-[10px] text-zinc-400 break-all">
                      Revisor: {evento.revisado_por_perfil_id}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end px-6 py-3.5 border-t border-zinc-100 bg-[#FAFAFC]">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cerrar
          </Button>
        </div>
      </div>
    </div>
  );
}
