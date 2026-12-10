import assert from "node:assert/strict";
import test from "node:test";
import {
  clasificarOrigenMarcaje,
  extraerMetadatosOrigenAsistencia,
  ORIGEN_BIOMETRICO_ADMS,
  VALIDACION_FACE_ID_REAL,
} from "../lib/asistencias/origen-marcaje";
import {
  HORARIO_LABORAL_DEFAULT,
  procesarJornadaDiaria,
  type EventoAsistenciaSimple,
} from "../lib/lft/calculo-horas";

test("clasifica marcajes del checador físico (DISPOSITIVO / BIOMETRICO_ADMS) como CHECADOR", () => {
  const res = clasificarOrigenMarcaje({
    metodoRegistro: "DISPOSITIVO",
    origenMarcaje: ORIGEN_BIOMETRICO_ADMS,
    modeloDispositivo: "ZKTeco M2-LR",
    numeroSerieDispositivo: "FQQ2251500481",
  });

  assert.equal(res.codigo, "CHECADOR");
  assert.equal(res.etiqueta, "CHECADOR");
  assert.match(res.descripcion, /ZKTeco M2-LR/);
  assert.match(res.descripcion, /FQQ2251500481/);
});

test("clasifica marcajes web con FACE_ID_BIOMETRICO_VERIFICADO como FACE ID", () => {
  const res = clasificarOrigenMarcaje({
    metodoRegistro: "WEB",
    origenMarcaje: "WEB_MOVIL",
    validacionIdentidad: VALIDACION_FACE_ID_REAL,
    similitudFacial: 94.6,
    pruebaDeVida: true,
  });

  assert.equal(res.codigo, "FACE_ID");
  assert.equal(res.etiqueta, "FACE ID");
  assert.match(res.descripcion, /Face ID/i);
  assert.match(res.descripcion, /95%/);
});

test("no etiqueta como FACE ID registros WEB históricos con BIOMETRIA_FOTOGRAFICA sin Face ID", () => {
  const res = clasificarOrigenMarcaje({
    metodoRegistro: "WEB",
    origenMarcaje: "WEB_MOVIL",
    validacionIdentidad: "BIOMETRIA_FOTOGRAFICA",
    similitudFacial: null,
    pruebaDeVida: null,
  });

  assert.equal(res.codigo, "WEB");
  assert.equal(res.etiqueta, "WEB");
});

test("no etiqueta SISTEMA como FACE ID bajo ninguna circunstancia", () => {
  const resSinMeta = clasificarOrigenMarcaje({
    metodoRegistro: "SISTEMA",
  });
  assert.equal(resSinMeta.codigo, "SISTEMA");
  assert.equal(resSinMeta.etiqueta, "SISTEMA");

  const resConMeta = clasificarOrigenMarcaje({
    metodoRegistro: "SISTEMA",
    validacionIdentidad: VALIDACION_FACE_ID_REAL,
  });
  assert.equal(resConMeta.codigo, "SISTEMA");
  assert.equal(resConMeta.etiqueta, "SISTEMA");
});

test("clasifica registros MANUAL conservando el motivo de auditoría", () => {
  const res = clasificarOrigenMarcaje({
    metodoRegistro: "MANUAL",
    origenMarcaje: "ADMINISTRATIVO_MANUAL",
    motivoAjuste: "Corte eléctrico en checador físico",
  });

  assert.equal(res.codigo, "MANUAL");
  assert.equal(res.etiqueta, "MANUAL");
  assert.match(res.descripcion, /Corte eléctrico/);
});

test("extraerMetadatosOrigenAsistencia interpreta metadatos reales de T2 ADMS y de Face ID sin perder campos", () => {
  const metaAdms = extraerMetadatosOrigenAsistencia({
    origen: "BIOMETRICO_ADMS",
    modelo_dispositivo: "ZKTeco M2-LR",
    numero_serie: "FQQ2251500481",
    codigo_biometrico_recibido: "1",
  });
  assert.equal(metaAdms.origenMarcaje, "BIOMETRICO_ADMS");
  assert.equal(metaAdms.modeloDispositivo, "ZKTeco M2-LR");
  assert.equal(metaAdms.numeroSerieDispositivo, "FQQ2251500481");
  assert.equal(metaAdms.validacionIdentidad, null);

  const metaFaceId = extraerMetadatosOrigenAsistencia({
    origen: "WEB_MOVIL",
    validacion_identidad: "FACE_ID_BIOMETRICO_VERIFICADO",
    similitud_facial: 91.2,
    prueba_de_vida: true,
    foto_verificacion: "https://example.invalid/selfie.jpg",
  });
  assert.equal(metaFaceId.origenMarcaje, "WEB_MOVIL");
  assert.equal(metaFaceId.validacionIdentidad, "FACE_ID_BIOMETRICO_VERIFICADO");
  assert.equal(metaFaceId.similitudFacial, 91.2);
  assert.equal(metaFaceId.pruebaDeVida, true);
  assert.equal(metaFaceId.fotoUrl, "https://example.invalid/selfie.jpg");
});

test("procesarJornadaDiaria unifica eventos CHECADOR y FACE ID en la misma jornada sin alterar cálculo LFT", () => {
  // Lunes 2026-12-07 en America/Merida (UTC-6):
  // Entrada 08:00 (CHECADOR), Inicio descanso 13:00 (FACE ID), Fin descanso 14:00 (FACE ID), Salida 18:00 (CHECADOR)
  const eventosMixtos: EventoAsistenciaSimple[] = [
    {
      tipoEvento: "ENTRADA",
      fechaHora: "2026-12-07T14:00:00.000Z",
      metodoRegistro: "DISPOSITIVO",
      origenMarcaje: "BIOMETRICO_ADMS",
      modeloDispositivo: "ZKTeco M2-LR",
      numeroSerieDispositivo: "FQQ2251500481",
    },
    {
      tipoEvento: "INICIO_DESCANSO",
      fechaHora: "2026-12-07T19:00:00.000Z",
      metodoRegistro: "WEB",
      origenMarcaje: "WEB_MOVIL",
      validacionIdentidad: VALIDACION_FACE_ID_REAL,
      similitudFacial: 96,
      pruebaDeVida: true,
    },
    {
      tipoEvento: "FIN_DESCANSO",
      fechaHora: "2026-12-07T20:00:00.000Z",
      metodoRegistro: "WEB",
      origenMarcaje: "WEB_MOVIL",
      validacionIdentidad: VALIDACION_FACE_ID_REAL,
      similitudFacial: 95,
      pruebaDeVida: true,
    },
    {
      tipoEvento: "SALIDA",
      fechaHora: "2026-12-08T00:00:00.000Z",
      metodoRegistro: "DISPOSITIVO",
      origenMarcaje: "BIOMETRICO_ADMS",
      modeloDispositivo: "ZKTeco M2-LR",
      numeroSerieDispositivo: "FQQ2251500481",
    },
  ];

  const jornada = procesarJornadaDiaria(
    eventosMixtos,
    "2026-12-07",
    HORARIO_LABORAL_DEFAULT
  );

  assert.equal(jornada.estadoJornada, "COMPLETA");
  assert.equal(jornada.esRetardo, false);
  assert.equal(jornada.minutosDescanso, 60);
  assert.equal(jornada.minutosTrabajadosEfectivos, 540); // 9h efectivas (10h brutas - 1h comida)
  assert.equal(jornada.horasExtra ?? 0, 0);

  // Confirmar que se conservan los tipos de movimiento y sus orígenes reales
  assert.equal(clasificarOrigenMarcaje(jornada.entrada).etiqueta, "CHECADOR");
  assert.equal(clasificarOrigenMarcaje(jornada.inicioDescanso).etiqueta, "FACE ID");
  assert.equal(clasificarOrigenMarcaje(jornada.finDescanso).etiqueta, "FACE ID");
  assert.equal(clasificarOrigenMarcaje(jornada.salida).etiqueta, "CHECADOR");
});
