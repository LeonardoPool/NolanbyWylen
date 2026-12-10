import type { NextRequest } from "next/server";
import { procesarIngestaAdms } from "@/lib/checador/adms-ingesta-handler";

/**
 * Endpoint máquina-a-máquina para ingesta biométrica ADMS (T1 obligatorio + T2 opcional por flag).
 *
 * Seguridad:
 * - Autentica por dispositivo vía `X-Device-SN` + `Authorization: Bearer <token>`
 *   verificado en tiempo constante contra `public.dispositivos.token_hash`.
 * - Mantiene `SUPABASE_SERVICE_ROLE_KEY` exclusivamente en el servidor.
 * - Persiste siempre vía `public.ingestar_evento_biometrico_crudo` (T1).
 * - Invoca `public.proyectar_evento_biometrico` (T2) únicamente si
 *   `ADMS_T2_AUTO_PROJECT_ENABLED === "true"`, en transacción independiente y con errores aislados.
 */
export async function POST(request: NextRequest): Promise<Response> {
  return procesarIngestaAdms(request);
}

