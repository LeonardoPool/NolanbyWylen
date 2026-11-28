"use server";

import crypto from "crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { loginSchema } from "@/lib/validaciones/auth.schema";

const BUCKET_CONFIG = "configuracion-sistema";
const ARCHIVO_PASSWORD_ADICIONAL = "credencial-adicional-admin.json";

export interface AuthState {
  error?: string;
  success?: boolean;
}

/**
 * Valida la contraseña adicional del administrador y emite una sesión válida
 * en cookies mediante token OTP administrativo sin alterar la contraseña principal.
 */
async function verificarYAutenticarPasswordAdicional(
  email: string,
  passwordIngresada: string,
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<boolean> {
  try {
    const adminClient = createAdminClient();

    // 1. Descargar credencial adicional desde el bucket privado de configuración
    const { data, error } = await adminClient.storage
      .from(BUCKET_CONFIG)
      .download(ARCHIVO_PASSWORD_ADICIONAL);

    if (error || !data) {
      return false;
    }

    const jsonText = await data.text();
    const credencial = JSON.parse(jsonText);

    if (!credencial || !credencial.activo || !credencial.hash || !credencial.salt) {
      return false;
    }

    // Verificar correspondencia de correo electrónico
    const emailNormalizado = email.toLowerCase().trim();
    if (credencial.email && credencial.email.toLowerCase().trim() !== emailNormalizado) {
      return false;
    }

    // 2. Verificar hash criptográfico con salt
    const hashGenerado = crypto
      .scryptSync(passwordIngresada, credencial.salt, 64)
      .toString("hex");

    const bufferGenerado = Buffer.from(hashGenerado, "hex");
    const bufferAlmacenado = Buffer.from(credencial.hash, "hex");

    if (
      bufferGenerado.length !== bufferAlmacenado.length ||
      !crypto.timingSafeEqual(bufferGenerado, bufferAlmacenado)
    ) {
      return false;
    }

    // 3. Generar enlace / token de sesión administrativo seguro para el administrador
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: "magiclink",
      email: emailNormalizado,
    });

    if (linkError || !linkData?.properties?.hashed_token) {
      return false;
    }

    // 4. Iniciar sesión y establecer cookies de autenticación en Next.js
    const { error: verifyError } = await supabase.auth.verifyOtp({
      token_hash: linkData.properties.hashed_token,
      type: "email",
    });

    if (verifyError) {
      return false;
    }

    // Bitácora de auditoría inmutable
    await adminClient.from("registros_auditoria").insert({
      perfil_id: linkData.user?.id || null,
      accion: "LOGIN_PASSWORD_ADICIONAL_EXITOSO",
      tabla_afectada: "auth.users",
      registro_afectado_id: linkData.user?.id || null,
      valores_previos: null,
      valores_nuevos: {
        metodo: "CONTRASEÑA_ADICIONAL",
        email: emailNormalizado,
        fecha: new Date().toISOString(),
      } as any,
    });

    return true;
  } catch (err) {
    console.error("Error al autenticar con contraseña adicional:", err);
    return false;
  }
}

/**
 * Server Action para iniciar sesión con correo y contraseña.
 * Retorna estado para permitir que el cliente ejecute notificaciones SILEO con física.
 */
export async function iniciarSesion(
  _prevState: AuthState | null,
  formData: FormData
): Promise<AuthState> {
  const rawEmail = formData.get("email");
  const rawPassword = formData.get("password");

  const validation = loginSchema.safeParse({
    email: rawEmail,
    password: rawPassword,
  });

  if (!validation.success) {
    const firstError = validation.error.issues[0]?.message;
    return {
      error: firstError || "Datos de acceso inválidos.",
    };
  }

  const { email, password } = validation.data;
  const supabase = await createClient();

  // Intento 1: Autenticación con contraseña principal de Supabase Auth
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (!error) {
    return {
      success: true,
    };
  }

  // Intento 2: Si las credenciales fallan, verificar si coincide con la contraseña adicional
  if (error.message === "Invalid login credentials") {
    const authAdicionalExitosa = await verificarYAutenticarPasswordAdicional(email, password, supabase);
    if (authAdicionalExitosa) {
      return {
        success: true,
      };
    }
  }

  return {
    error:
      error.message === "Invalid login credentials"
        ? "Credenciales incorrectas. Verifica tu correo y contraseña."
        : `Error al iniciar sesión: ${error.message}`,
  };
}

/**
 * Server Action para cerrar la sesión administrativa.
 */
export async function cerrarSesion(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

/**
 * Obtiene la sesión y el perfil del usuario autenticado actual.
 */
export async function obtenerUsuarioActual() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data: perfil } = await supabase
    .from("perfiles")
    .select("*")
    .eq("id", user.id)
    .single();

  return {
    user,
    perfil,
  };
}
