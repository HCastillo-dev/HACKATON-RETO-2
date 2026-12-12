/**
 * Verificación de humo de la API (sin dependencias externas).
 * Levanta el servidor en un puerto efímero y prueba ambos endpoints.
 *
 *   npm run verify
 */
const assert = require('assert');
const { once } = require('events');
const { createApp } = require('../server');
const { DataStore } = require('../src/services/dataStore');

const resultados = [];

async function probar(nombre, fn) {
  try {
    const detalle = await fn();
    resultados.push({ ok: true, nombre, detalle });
  } catch (error) {
    resultados.push({ ok: false, nombre, error: error.message });
  }
}

function aprox(actual, esperado, tolerancia = 0.01) {
  assert.ok(
    Math.abs(Number(actual) - Number(esperado)) <= tolerancia,
    `esperado ${esperado}, recibido ${actual}`,
  );
}

async function json(ruta, opciones) {
  const respuesta = await fetch(ruta, opciones);
  const cuerpo = await respuesta.json();
  return { respuesta, cuerpo };
}

(async () => {
  const app = createApp({ dataStore: new DataStore({ useSupabase: false, filePath: null }) });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    await probar('GET /api/health responde 200 con JSON y CORS', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/health`);
      assert.strictEqual(respuesta.status, 200);
      assert.strictEqual(cuerpo.estado, 'ok');
      assert.strictEqual(respuesta.headers.get('access-control-allow-origin'), '*');
      return `fuente=${cuerpo.catalogo.fuente}, materiales=${cuerpo.catalogo.materiales}`;
    });

    await probar('GET /api/precios devuelve el catálogo completo', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/precios`);
      assert.strictEqual(respuesta.status, 200);
      assert.ok(Array.isArray(cuerpo.categorias));
      assert.strictEqual(cuerpo.categorias.length, 7, 'deben ser 7 categorías');
      assert.ok(cuerpo.meta.total_materiales >= 30, 'debe haber al menos 30 materiales');
      assert.match(cuerpo.meta.fecha_referencia, /^\d{4}-\d{2}$/);
      assert.ok(['live_scrape', 'cached_reference'].includes(cuerpo.meta.fuente));
      return `ref=${cuerpo.meta.fecha_referencia}, fuente=${cuerpo.meta.fuente}, total=${cuerpo.meta.total_materiales}`;
    });

    await probar('GET /api/precios?categoria=PET filtra correctamente', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/precios?categoria=PET`);
      assert.strictEqual(respuesta.status, 200);
      assert.strictEqual(cuerpo.categorias.length, 1);
      assert.strictEqual(cuerpo.categorias[0].categoria, 'PET');
      const ids = cuerpo.categorias[0].materiales.map((m) => m.id);
      assert.ok(ids.includes('pet_cristal_compactado'), 'falta pet_cristal_compactado');
      assert.ok(ids.includes('pet_verde'), 'falta pet_verde');
      return `materiales PET=${ids.length}`;
    });

    await probar('GET /api/precios?categoria=inexistente devuelve lista vacía (200)', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/precios?categoria=inexistente`);
      assert.strictEqual(respuesta.status, 200);
      assert.strictEqual(cuerpo.meta.total_materiales, 0);
      return 'sin error 500';
    });

    await probar('POST calcular-lote usa el precio de referencia y cuadra el desglose', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/marketplace/calcular-lote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ material: 'pet_cristal_compactado', cantidad_kg: 500, precio_personalizado_kg: null }),
      });
      assert.strictEqual(respuesta.status, 200);
      const precio = cuerpo.transaccion.precio_kg;
      assert.ok(precio > 0);
      aprox(cuerpo.subtotal_lote, precio * 500);
      aprox(cuerpo.fee_impacto_empresa, cuerpo.subtotal_lote * 0.1);
      aprox(cuerpo.total_a_pagar_empresa, cuerpo.subtotal_lote * 1.1);
      aprox(cuerpo.desglose_fee.fondo_puntos_recicladores, cuerpo.subtotal_lote * 0.06);
      aprox(cuerpo.desglose_fee.ingreso_neto_plataforma, cuerpo.subtotal_lote * 0.04);
      aprox(cuerpo.puntos_verdes_generados.total_puntos, cuerpo.desglose_fee.fondo_puntos_recicladores / 10);
      aprox(cuerpo.vba_estimado_veolia.total_estimado_cop, 500 * 174.94);
      return `precio=${precio} COP/kg, subtotal=${cuerpo.subtotal_lote}`;
    });

    await probar('POST calcular-lote respeta precio_personalizado_kg', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/marketplace/calcular-lote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ material: 'pet_verde', cantidad_kg: 100, precio_personalizado_kg: 1000 }),
      });
      assert.strictEqual(respuesta.status, 200);
      assert.strictEqual(cuerpo.transaccion.origen_precio, 'personalizado');
      aprox(cuerpo.subtotal_lote, 100000);
      aprox(cuerpo.fee_impacto_empresa, 10000);
      aprox(cuerpo.total_a_pagar_empresa, 110000);
      aprox(cuerpo.desglose_fee.fondo_puntos_recicladores, 6000);
      aprox(cuerpo.desglose_fee.ingreso_neto_plataforma, 4000);
      aprox(cuerpo.puntos_verdes_generados.total_puntos, 600);
      aprox(cuerpo.puntos_verdes_generados.puntos_por_kg, 6);
      return '100 kg x 1000 COP = 110000 COP';
    });

    await probar('POST calcular-lote valida entradas incorrectas (400)', async () => {
      const casos = [
        { body: { cantidad_kg: 100 }, etiqueta: 'material ausente' },
        { body: { material: 'material_fantasma', cantidad_kg: 100 }, etiqueta: 'material inválido' },
        { body: { material: 'pet_verde', cantidad_kg: 0 }, etiqueta: 'cantidad 0' },
        { body: { material: 'pet_verde', cantidad_kg: 10, precio_personalizado_kg: -5 }, etiqueta: 'precio negativo' },
      ];
      for (const caso of casos) {
        const { respuesta, cuerpo } = await json(`${base}/api/marketplace/calcular-lote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(caso.body),
        });
        assert.strictEqual(respuesta.status, 400, caso.etiqueta);
        assert.strictEqual(cuerpo.error.codigo, 'VALIDACION', caso.etiqueta);
      }
      return `${casos.length} casos rechazados`;
    });

    await probar('POST /api/admin/usuarios rechaza peticiones sin x-admin-key (401)', async () => {
      const { respuesta, cuerpo } = await json(`${base}/api/admin/usuarios`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cedula: '1047412345', nombre: 'Carlos Perez', rol: 'reciclador', organizacion_asociada: 'Asociacion Recicla Cartagena', puntos_iniciales: 0 }),
      });
      assert.strictEqual(respuesta.status, 401);
      assert.strictEqual(cuerpo.error.codigo, 'NO_AUTORIZADO');

      const sinKeyCsv = await json(`${base}/api/admin/usuarios/csv`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csv: 'cedula,nombre,rol,organizacion\n1047498765,Maria Gomez,organizacion,Centro Acopio El Bosque' }),
      });
      assert.strictEqual(sinKeyCsv.respuesta.status, 401);
      return 'creaci?n individual y CSV protegidas';
    });

    await probar('Admin registra usuario individual y lote CSV; la c?dula queda validada para acceso', async () => {
      const admin = { 'Content-Type': 'application/json', 'x-admin-key': 'CTG-ADMIN-2026' };
      const individual = await json(`${base}/api/admin/usuarios`, {
        method: 'POST',
        headers: admin,
        body: JSON.stringify({ cedula: '1047412345', nombre: 'Carlos Perez', rol: 'reciclador', organizacion_asociada: 'Asociacion Recicla Cartagena', puntos_iniciales: 10 }),
      });
      assert.strictEqual(individual.respuesta.status, 201);
      assert.strictEqual(individual.cuerpo.usuario.cedula, '1047412345');
      assert.strictEqual(individual.cuerpo.usuario.organizacion_asociada, 'Asociacion Recicla Cartagena');
      assert.strictEqual(individual.cuerpo.usuario.puntos_verdes, 10);

      const csv = [
        'cedula;nombre;rol;organizacion',
        '1047412345;Carlos Perez;reciclador;Asociacion Recicla Cartagena',
        '1047498765;Maria Gomez;organizacion;Centro Acopio El Bosque',
        ';Sin Cedula;reciclador;X',
      ].join('\n');
      const lote = await json(`${base}/api/admin/usuarios/csv`, {
        method: 'POST',
        headers: admin,
        body: JSON.stringify({ csv }),
      });
      assert.strictEqual(lote.respuesta.status, 201);
      assert.strictEqual(lote.cuerpo.resumen.registrados, 1);
      assert.strictEqual(lote.cuerpo.resumen.duplicados, 1);
      assert.strictEqual(lote.cuerpo.resumen.invalidos, 1);
      assert.match(lote.cuerpo.mensaje, /1 usuarios registrados correctamente, 1 duplicados omitidos/);

      const consultaOk = await json(`${base}/api/usuarios/consultar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cedula: '1047498765', rol: 'organizacion' }),
      });
      assert.strictEqual(consultaOk.respuesta.status, 200);
      assert.strictEqual(consultaOk.cuerpo.existe, true);
      assert.strictEqual(consultaOk.cuerpo.usuario.nombre, 'Maria Gomez');

      const consultaDenegada = await json(`${base}/api/usuarios/consultar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cedula: '9999999999', rol: 'reciclador' }),
      });
      assert.strictEqual(consultaDenegada.respuesta.status, 403);
      assert.match(consultaDenegada.cuerpo.error.mensaje, /C?dula no registrada en el censo oficial/);
      return `registrados=${lote.cuerpo.resumen.registrados}, duplicados=${lote.cuerpo.resumen.duplicados}`;
    });

    await probar('JSON malformado y rutas inexistentes responden JSON (400/404)', async () => {
      const invalido = await fetch(`${base}/api/marketplace/calcular-lote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{material:',
      });
      assert.strictEqual(invalido.status, 400);
      assert.strictEqual((await invalido.json()).error.codigo, 'JSON_INVALIDO');

      const inexistente = await fetch(`${base}/api/no-existe`);
      assert.strictEqual(inexistente.status, 404);
      assert.strictEqual((await inexistente.json()).error.codigo, 'NO_ENCONTRADO');
      return 'errores controlados';
    });
  } finally {
    server.close();
  }

  console.log('\nVerificación de la API');
  console.log('======================');
  for (const resultado of resultados) {
    if (resultado.ok) {
      console.log(`[OK]   ${resultado.nombre}${resultado.detalle ? ` (${resultado.detalle})` : ''}`);
    } else {
      console.log(`[FAIL] ${resultado.nombre}: ${resultado.error}`);
    }
  }

  const fallos = resultados.filter((r) => !r.ok).length;
  console.log(`\n${resultados.length - fallos}/${resultados.length} pruebas exitosas.`);
  process.exitCode = fallos ? 1 : 0;
})().catch((error) => {
  console.error('Error inesperado en la verificación:', error);
  process.exitCode = 1;
});
