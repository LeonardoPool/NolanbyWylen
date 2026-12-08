import type { NextRequest } from "next/server";
import { procesarIngestaAdms } from "@/lib/checador/adms-ingesta-handler";

/**
 * Endpoint máquina-a-máquina para ingesta biométrica ADMS (exclusivamente T1).
 *
 * Seguridad:
 * - Autentica por dispositivo vía `X-Device-SN` + `Authorization: Bearer <token>`
 *   verificado en tiempo constante contra `public.dispositivos.token_hash`.
 * - Mantiene `SUPABASE_SERVICE_ROLE_KEY` exclusivamente en el servidor.
 * - Invoca únicamente `public.ingestar_evento_biometrico_crudo` (nunca T2).
 */
export async function POST(request: NextRequest): Promise<Response> {
  return procesarIngestaAdms(request);
}

