import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Aplica a todas las rutas excepto archivos estáticos, imágenes, favicon
     * y los endpoints máquina-a-máquina ADMS del checador (/api/checador/adms/*).
     */
    "/((?!_next/static|_next/image|favicon.ico|api/checador/adms/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

