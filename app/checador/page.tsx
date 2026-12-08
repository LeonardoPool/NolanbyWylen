import { Suspense } from "react";
import type { Metadata } from "next";
import { obtenerSesionEmpleadoActual } from "@/features/checador/actions";
import { PortalEmpleado } from "@/features/checador/components/portal-empleado";

export const metadata: Metadata = {
  title: "Portal de Asistencia del Empleado | NOLAN",
  description: "Registro de asistencia móvil con geocerca GPS para Servicio Mecánico López.",
};

async function ChecadorConSesion() {
  const sesionInicial = await obtenerSesionEmpleadoActual();

  return (
    <PortalEmpleado
      initialSession={
        sesionInicial.authenticated
          ? {
              empleado: sesionInicial.empleado,
              configuracion: sesionInicial.configuracion,
              permisosViaje: sesionInicial.permisosViaje,
              tieneBiometriaFacial: sesionInicial.tieneBiometriaFacial,
            }
          : null
      }
      initialSessionError={
        sesionInicial.authenticated ? null : (sesionInicial.error ?? null)
      }
    />
  );
}

export default function ChecadorPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-zinc-400 text-xs">
          Cargando checador...
        </div>
      }
    >
      <ChecadorConSesion />
    </Suspense>
  );
}
