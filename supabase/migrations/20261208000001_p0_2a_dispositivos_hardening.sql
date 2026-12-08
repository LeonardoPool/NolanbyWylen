-- =============================================================================
-- PROYECTO: NOLAN by WYLEN
-- MIGRACIÓN: 20261208000001_p0_2a_dispositivos_hardening.sql
-- ALCANCE: P0-2A (1/3) — Columnas operativas aditivas y aislamiento completo de
--          token_hash en public.dispositivos. Sin alta ni activación de equipos.
-- =============================================================================

BEGIN;

ALTER TABLE public.dispositivos
    ADD COLUMN IF NOT EXISTS ubicacion VARCHAR(150),
    ADD COLUMN IF NOT EXISTS zona_horaria VARCHAR(64) NOT NULL DEFAULT 'America/Merida',
    ADD COLUMN IF NOT EXISTS fecha_inicio_operacion_utc TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS tolerancia_adelanto_segundos INTEGER,
    ADD COLUMN IF NOT EXISTS tolerancia_atraso_segundos INTEGER;

ALTER TABLE public.dispositivos
    DROP CONSTRAINT IF EXISTS dispositivos_chk_tolerancia_adelanto,
    DROP CONSTRAINT IF EXISTS dispositivos_chk_tolerancia_atraso,
    DROP CONSTRAINT IF EXISTS dispositivos_chk_zona_horaria_no_vacia;

ALTER TABLE public.dispositivos
    ADD CONSTRAINT dispositivos_chk_tolerancia_adelanto
        CHECK (tolerancia_adelanto_segundos IS NULL OR (tolerancia_adelanto_segundos BETWEEN 60 AND 3600)),
    ADD CONSTRAINT dispositivos_chk_tolerancia_atraso
        CHECK (tolerancia_atraso_segundos IS NULL OR (tolerancia_atraso_segundos >= 300)),
    ADD CONSTRAINT dispositivos_chk_zona_horaria_no_vacia
        CHECK (pg_catalog.length(pg_catalog.btrim(zona_horaria)) > 0);

COMMENT ON COLUMN public.dispositivos.ubicacion IS 'Ubicación física del equipo biométrico';
COMMENT ON COLUMN public.dispositivos.zona_horaria IS 'Identificador IANA de zona horaria del dispositivo';
COMMENT ON COLUMN public.dispositivos.fecha_inicio_operacion_utc IS 'Instante UTC real de autorización operativa; NULL mantiene modo solo-ledger';
COMMENT ON COLUMN public.dispositivos.tolerancia_adelanto_segundos IS 'Desfase máximo positivo permitido (segundos); NULL mantiene PENDIENTE_CONFIGURACION';
COMMENT ON COLUMN public.dispositivos.tolerancia_atraso_segundos IS 'Desfase máximo negativo permitido (segundos); NULL mantiene PENDIENTE_CONFIGURACION';

ALTER TABLE public.dispositivos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Usuarios autenticados pueden ver estado de dispositivos" ON public.dispositivos;
DROP POLICY IF EXISTS "Solo administradores pueden gestionar dispositivos" ON public.dispositivos;
DROP POLICY IF EXISTS "dispositivos_select_politica" ON public.dispositivos;
DROP POLICY IF EXISTS "dispositivos_insert_politica" ON public.dispositivos;
DROP POLICY IF EXISTS "dispositivos_update_politica" ON public.dispositivos;
DROP POLICY IF EXISTS "dispositivos_admin_select" ON public.dispositivos;

CREATE POLICY "dispositivos_admin_select"
    ON public.dispositivos FOR SELECT
    TO authenticated
    USING (public.es_administrador());

DO $$
DECLARE
    v_prev_sp TEXT;
    v_total INTEGER;
    v_pol RECORD;
    v_qual_norm TEXT;
BEGIN
    v_prev_sp := pg_catalog.current_setting('search_path');
    PERFORM pg_catalog.set_config('search_path', 'pg_catalog, pg_temp', true);

    SELECT pg_catalog.count(*)
      INTO v_total
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'dispositivos';

    IF v_total <> 1 THEN
        PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);
        RAISE EXCEPTION 'Se esperaba exactamente 1 política en public.dispositivos, encontradas: %', v_total;
    END IF;

    SELECT policyname, permissive, cmd, roles, qual, with_check
      INTO v_pol
      FROM pg_catalog.pg_policies
     WHERE schemaname = 'public'
       AND tablename = 'dispositivos'
     LIMIT 1;

    v_qual_norm := pg_catalog.regexp_replace(COALESCE(v_pol.qual, ''), '\s+', '', 'g');
    WHILE v_qual_norm ~ '^\(.*\)$' LOOP
        v_qual_norm := pg_catalog.substring(v_qual_norm FROM 2 FOR pg_catalog.length(v_qual_norm) - 2);
    END LOOP;

    PERFORM pg_catalog.set_config('search_path', v_prev_sp, true);

    IF v_pol.policyname <> 'dispositivos_admin_select'
        OR v_pol.permissive <> 'PERMISSIVE'
        OR v_pol.cmd <> 'SELECT'
        OR v_pol.roles IS DISTINCT FROM ARRAY['authenticated']::name[]
        OR v_qual_norm <> 'public.es_administrador()'
        OR v_pol.with_check IS NOT NULL
    THEN
        RAISE EXCEPTION 'Política inválida en public.dispositivos: nombre=%, permissive=%, cmd=%, roles=%, qual=%, with_check=%',
            v_pol.policyname, v_pol.permissive, v_pol.cmd, v_pol.roles, v_pol.qual, v_pol.with_check;
    END IF;
END;
$$;

REVOKE ALL ON public.dispositivos FROM PUBLIC, anon, authenticated;
REVOKE SELECT (token_hash), INSERT (token_hash), UPDATE (token_hash)
    ON public.dispositivos FROM PUBLIC, anon, authenticated;

GRANT SELECT (
    id,
    identificador_serie,
    nombre,
    modelo,
    direccion_ip,
    ubicacion,
    zona_horaria,
    fecha_inicio_operacion_utc,
    tolerancia_adelanto_segundos,
    tolerancia_atraso_segundos,
    activo,
    fecha_baja,
    ultimo_contacto,
    fecha_creacion
) ON public.dispositivos TO authenticated;

GRANT ALL ON public.dispositivos TO service_role;

COMMIT;
