import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { obtenerEstadoModuloDispositivos } from "@/features/dispositivos/actions";
import { DispositivosVista } from "@/features/dispositivos/components/dispositivos-vista";
import { Card, CardContent } from "@/components/ui/card";
import { Loader2 } from "lucide-react";

export const metadata: Metadata = {
  title: "Dispositivos y Vinculaciones Biométricas",
  description:
    "Administración explícita, literal y auditable de vinculaciones entre empleados y dispositivos biométricos.",
};

async function DispositivosContenido() {
  await connection();
  const estadoInicial = await obtenerEstadoModuloDispositivos();

  return <DispositivosVista estadoInicial={estadoInicial} />;
}

function DispositivosSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <div className="h-6 w-72 bg-zinc-200 rounded-lg" />
          <div className="h-3 w-96 bg-zinc-100 rounded" />
        </div>
        <div className="h-9 w-36 bg-zinc-200 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-20 bg-zinc-100 border border-zinc-200/60 rounded-xl"
          />
        ))}
      </div>
      <Card>
        <CardContent className="p-12 flex flex-col items-center justify-center text-zinc-400">
          <Loader2 className="h-6 w-6 animate-spin mb-2 text-zinc-400" />
          <span className="text-xs">
            Cargando dispositivos y vinculaciones biométricas...
          </span>
        </CardContent>
      </Card>
    </div>
  );
}

export default function DispositivosPage() {
  return (
    <Suspense fallback={<DispositivosSkeleton />}>
      <DispositivosContenido />
    </Suspense>
  );
}

