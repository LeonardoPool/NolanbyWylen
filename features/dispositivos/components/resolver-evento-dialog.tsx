"use client";

import * as React from "react";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { notify } from "@/lib/feedback/toast";
import type { AccionResolucionEvento } from "@/lib/validaciones/eventos-biometricos.schema";
import {
  resolverEventoBiometricoAdmin,
  type EventoBiometricoAdminItem,
  type ResolverEventoBiometricoAdminResult,
} from "../actions";
import {
  construirPayloadResolucionAdmin,
  esEventoElegibleResolucionAdmin,
  etiquetaTipoMarcacion,
  formatearFechaHoraMerida,
  puedeAprobarProyeccionSinOverride,
} from "../eventos-bandeja-helpers";

interface ResolverEventoDialogProps {
  isOpen: boolean;
  evento: EventoBiometricoAdminItem | null;
  onClose: () => void;
  onSuccess: (resultado: ResolverEventoBiometricoAdminResult) => void;
}

export function ResolverEventoDialog({
  isOpen,
  evento,
  onClose,
  onSuccess,
}: ResolverEventoDialogProps) {
  const puedeAprobar = evento ? puedeAprobarProyeccionSinOverride(evento) : false;
  const [accion, setAccion] = useState<AccionResolucionEvento>(
    puedeAprobar ? "DESCARTAR_DUPLICADO" : "RECHAZAR"
  );
  const [motivo, setMotivo] = useState("");
  const [confirmado, setConfirmado] = useState(false);
  const [errorLocal, setErrorLocal] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!isOpen || !evento || !esEventoElegibleResolucionAdmin(evento)) return null;

  const eventoActual = evento;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isPending) return;
    setErrorLocal(null);

    const check = construirPayloadResolucionAdmin({
      evento: eventoActual,
      accion,
      motivo,
      confirmado,
    });

    if (!check.ok) {
      setErrorLocal(check.error);
      return;
    }

    startTransition(async () => {
      try {
        const res = await resolverEventoBiometricoAdmin(check.payload);
        if (!res.success) {
          const msg = res.error || "El servidor rechazó la resolución administrativa.";
          setErrorLocal(msg);
          notify.error("Error al resolver evento", msg);
          return;
        }

        notify.success(
          "Resolución administrativa registrada",
          res.message || `Estado actualizado a ${res.estadoProcesamiento ?? "resuelto"}.`
        );
        onSuccess(res);
        onClose();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Error inesperado al comunicarse con el servidor.";
        setErrorLocal(msg);
        notify.error("Error de resolución", msg);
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
        aria-labelledby="resolver-evento-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 bg-[#FAFAFC]">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shadow-xs">
              <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h2
                id="resolver-evento-title"
                className="text-sm font-semibold tracking-tight text-zinc-900"
              >
                Resolución Administrativa de Evento
              </h2>
              <p className="text-[11px] text-zinc-500">
                Cierre auditado exclusivo para eventos en estado PENDIENTE_REVISION.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="text-zinc-400 hover:text-zinc-700 transition-colors p-1 rounded-lg hover:bg-zinc-100 disabled:opacity-50"
            aria-label="Cerrar diálogo de resolución administrativa"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {/* Resumen claro del evento a resolver */}
          <div className="rounded-xl border border-zinc-200/80 bg-[#F9F9FB] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] font-bold text-zinc-900">
                PIN literal: &quot;{eventoActual.codigo_biometrico_recibido ?? "—"}&quot;
              </span>
              <Badge variant="warning">Pendiente revisión</Badge>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-600">
              <span>
                {eventoActual.dispositivo?.nombre ?? eventoActual.numero_serie} (
                <span className="font-mono">{eventoActual.numero_serie}</span>)
              </span>
              <span>
                {etiquetaTipoMarcacion(eventoActual.estado_interpretado)} ·{" "}
                {formatearFechaHoraMerida(eventoActual.fecha_hora_utc)}
              </span>
            </div>
            <p className="text-[11px] text-zinc-600">
              Empleado resuelto:{" "}
              <strong className="text-zinc-900">
                {eventoActual.empleado
                  ? `[${eventoActual.empleado.numero_empleado}] ${eventoActual.empleado.nombre} ${eventoActual.empleado.apellidos}`
                  : "Ninguno (sin vinculación activa en T2)"}
              </strong>
            </p>
            {eventoActual.motivo_revision && (
              <p className="font-mono text-[10px] text-amber-900 bg-amber-50 border border-amber-200/70 rounded-lg px-2 py-1 break-all">
                Motivo T2: {eventoActual.motivo_revision}
              </p>
            )}
          </div>

          {errorLocal && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-rose-800 flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorLocal}</span>
            </div>
          )}

          {/* Selección de acción administrativa */}
          <div className="space-y-2">
            <p className="font-medium text-zinc-700">
              Decisión administrativa <span className="text-rose-500">*</span>
            </p>
            <div className="space-y-2">
              <label className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-white p-3 cursor-pointer hover:border-zinc-400 transition-colors">
                <input
                  type="radio"
                  name="accion_resolucion"
                  value="DESCARTAR_DUPLICADO"
                  checked={accion === "DESCARTAR_DUPLICADO"}
                  onChange={() => {
                    setAccion("DESCARTAR_DUPLICADO");
                    setErrorLocal(null);
                  }}
                  disabled={isPending}
                  className="mt-0.5 accent-zinc-900"
                />
                <div>
                  <p className="font-semibold text-zinc-900">Descartar como duplicado</p>
                  <p className="text-[11px] text-zinc-500">
                    Cierra el evento en estado <code className="font-mono">DESCARTADO_DUPLICADO</code>{" "}
                    sin crear asistencia (ideal para marcajes consecutivos dentro de 60 s).
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-white p-3 cursor-pointer hover:border-zinc-400 transition-colors">
                <input
                  type="radio"
                  name="accion_resolucion"
                  value="RECHAZAR"
                  checked={accion === "RECHAZAR"}
                  onChange={() => {
                    setAccion("RECHAZAR");
                    setErrorLocal(null);
                  }}
                  disabled={isPending}
                  className="mt-0.5 accent-zinc-900"
                />
                <div>
                  <p className="font-semibold text-zinc-900">Rechazar evento</p>
                  <p className="text-[11px] text-zinc-500">
                    Cierra el evento en estado <code className="font-mono">RECHAZADO</code> sin
                    proyectar asistencia ni crear vinculación biométrica.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-start gap-2.5 rounded-xl border p-3 transition-colors ${
                  puedeAprobar
                    ? "border-zinc-200/80 bg-white cursor-pointer hover:border-zinc-400"
                    : "border-zinc-200/60 bg-zinc-50 opacity-65 cursor-not-allowed"
                }`}
              >
                <input
                  type="radio"
                  name="accion_resolucion"
                  value="APROBAR_PROYECCION"
                  checked={accion === "APROBAR_PROYECCION"}
                  onChange={() => {
                    if (!puedeAprobar) return;
                    setAccion("APROBAR_PROYECCION");
                    setErrorLocal(null);
                  }}
                  disabled={isPending || !puedeAprobar}
                  className="mt-0.5 accent-zinc-900"
                />
                <div>
                  <p className="font-semibold text-zinc-900 flex items-center gap-1.5">
                    Aprobar proyección a asistencia
                    {!puedeAprobar && <Badge variant="default">Requiere empleado ya resuelto</Badge>}
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    {puedeAprobar
                      ? "Proyecta a asistencias conservando el empleado y vinculación ya resueltos por T2."
                      : "No habilitado para eventos sin empleado resuelto: esta bandeja no permite asignar empleados arbitrarios ni crear vinculaciones automáticas."}
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Motivo obligatorio (>= 5 caracteres) */}
          <div className="space-y-1.5">
            <label htmlFor="ev_motivo_resolucion" className="font-medium text-zinc-700">
              Motivo administrativo obligatorio <span className="text-rose-500">*</span>
            </label>
            <textarea
              id="ev_motivo_resolucion"
              rows={3}
              required
              minLength={5}
              maxLength={500}
              value={motivo}
              onChange={(e) => {
                setMotivo(e.target.value);
                setErrorLocal(null);
              }}
              placeholder="Ej. Doble lectura confirmada en checador de entrada (mínimo 5 caracteres)"
              disabled={isPending}
              className="w-full rounded-xl border border-zinc-200 bg-[#F9F9FB] px-3 py-2 text-xs text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/5 transition-all resize-none"
            />
            <p className="text-[11px] text-zinc-400 text-right">
              {motivo.trim().length}/500 caracteres (mínimo 5)
            </p>
          </div>

          {/* Confirmación explícita */}
          <label className="flex items-start gap-2.5 rounded-xl border border-zinc-200/80 bg-[#FAF9F6] p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={confirmado}
              onChange={(e) => {
                setConfirmado(e.target.checked);
                setErrorLocal(null);
              }}
              disabled={isPending}
              className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-zinc-900"
            />
            <span className="text-xs text-zinc-700 leading-relaxed">
              Confirmo que revisé este evento biométrico y autorizo registrar esta decisión terminal
              bajo mi identidad administrativa verificada en el servidor.
            </span>
          </label>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100">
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
              type="submit"
              variant={accion === "RECHAZAR" ? "danger" : "primary"}
              size="sm"
              disabled={isPending || !confirmado || motivo.trim().length < 5}
            >
              {isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Guardando resolución...
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Confirmar resolución
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
