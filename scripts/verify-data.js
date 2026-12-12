const assert = require('assert');
const { once } = require('events');
const { createApp } = require('../server');
const { DataStore } = require('../src/services/dataStore');

const ADMIN_KEY = 'CTG-ADMIN-2026';

async function json(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  return { response, payload };
}

function post(body, headers = {}) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) };
}

(async () => {
  const store = new DataStore({ useSupabase: false, filePath: null });
  const server = createApp({ dataStore: store }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const recyclerId = '1234567890';
  const organizationId = '900123456';
  const adminHeaders = { 'x-admin-key': ADMIN_KEY };

  try {
    const config = await json(`${base}/config`);
    assert.strictEqual(config.payload.persistencia, 'local');
    const emptyLots = await json(`${base}/marketplace/lotes`);
    assert.deepStrictEqual(emptyLots.payload.lotes, [], 'el cat?logo comienza vac?o');

    // Autoregistro p?blico deshabilitado: c?dula no censada debe ser rechazada.
    const deniedLookup = await json(`${base}/usuarios/consultar`, post({ cedula: recyclerId, rol: 'reciclador' }));
    assert.strictEqual(deniedLookup.response.status, 403);
    assert.ok(String(deniedLookup.payload.error.mensaje).includes('censo oficial'));

    const recycler = await json(`${base}/admin/usuarios`, post({
      cedula: recyclerId,
      nombre: 'Recicladora de prueba',
      rol: 'reciclador',
      organizacion_asociada: 'Independiente',
      puntos_iniciales: 0,
    }, adminHeaders));
    assert.strictEqual(recycler.response.status, 201);
    const existingUserLookup = await json(`${base}/usuarios/consultar`, post({ cedula: recyclerId, rol: 'reciclador' }));
    assert.strictEqual(existingUserLookup.response.status, 200);
    assert.strictEqual(existingUserLookup.payload.existe, true);
    assert.strictEqual(existingUserLookup.payload.usuario.cedula, recyclerId);
    const wrongRole = await json(`${base}/usuarios/consultar`, post({ cedula: recyclerId, rol: 'organizacion' }));
    assert.strictEqual(wrongRole.response.status, 403);

    const organization = await json(`${base}/admin/usuarios`, post({
      cedula: organizationId,
      nombre: 'Acopio de prueba',
      rol: 'organizacion',
      organizacion_asociada: 'Centro Acopio El Bosque',
      puntos_iniciales: 0,
    }, adminHeaders));
    assert.strictEqual(organization.response.status, 201);
    const duplicate = await json(`${base}/admin/usuarios`, post({ cedula: recyclerId, nombre: 'Duplicada', rol: 'reciclador' }, adminHeaders));
    assert.strictEqual(duplicate.response.status, 409);

    const delivery = await json(`${base}/entregas`, post({
      cedula: recyclerId,
      material_id: 'pet_cristal_compactado',
      cantidad_kg: 25,
      zona: 'Ca\u00f1o Juan Angola',
    }));
    assert.strictEqual(delivery.response.status, 201);
    assert.ok(delivery.payload.calculo.puntos_verdes_generados.total_puntos > 0);

    const lotBody = {
      material_id: 'pet_cristal_compactado',
      cantidad_kg: 50,
      precio_kg: 2512,
      zona: 'Ca\u00f1o Juan Angola',
      organizacion_cedula: organizationId,
      contribuyentes_cedulas: [recyclerId],
    };
    const firstLot = await json(`${base}/marketplace/lotes`, post(lotBody));
    assert.strictEqual(firstLot.response.status, 201);
    const offer = await json(`${base}/marketplace/lotes/${firstLot.payload.id}/ofertas`, post({
      precio_ofertado_kg: 2350,
      empresa_nombre: 'Comprador de prueba',
      comentario: 'Entrega prioritaria',
    }));
    assert.strictEqual(offer.response.status, 201);
    const offers = await json(`${base}/marketplace/ofertas?organizacion_cedula=${organizationId}`);
    assert.strictEqual(offers.payload.ofertas.length, 1);
    const accepted = await json(`${base}/marketplace/ofertas/${offer.payload.id}/responder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ organizacion_cedula: organizationId, accion: 'aceptar' }),
    });
    assert.strictEqual(accepted.payload.lote.estado, 'vendido');
    assert.strictEqual(accepted.payload.lote.precio_kg, 2350);

    const secondLot = await json(`${base}/marketplace/lotes`, post({ ...lotBody, cantidad_kg: 40 }));
    const purchase = await json(`${base}/marketplace/lotes/${secondLot.payload.id}/comprar`, post({}));
    assert.strictEqual(purchase.payload.lote.estado, 'vendido');
    assert.strictEqual(purchase.payload.calculo.total_a_pagar_empresa, 110528);

    const beforeRedeem = await json(`${base}/usuarios/${recyclerId}`);
    assert.ok(beforeRedeem.payload.puntos_verdes >= 1000, 'la entrega y ventas acreditan puntos al reciclador');
    const redemption = await json(`${base}/canjes`, post({ cedula: recyclerId, recompensa_id: 'recarga-celular' }));
    assert.strictEqual(redemption.response.status, 201);
    assert.match(redemption.payload.canje.codigo, /^CTG-RWD-[A-F0-9]{6}$/);
    assert.strictEqual(redemption.payload.usuario.puntos_verdes, beforeRedeem.payload.puntos_verdes - 1000);
    const insufficient = await json(`${base}/canjes`, post({ cedula: recyclerId, recompensa_id: 'bono-olimpica' }));
    assert.strictEqual(insufficient.response.status, 409);

    const report = await json(`${base}/mapa-calor/reportes`, post({
      tipo: 'Pl?sticos acumulados',
      zona: 'Ca\u00f1o Juan Angola',
      latitud: 10.4285,
      longitud: -75.5250,
      intensidad: 0.8,
    }));
    assert.strictEqual(report.response.status, 201);
    const map = await json(`${base}/mapa-calor`);
    assert.strictEqual(map.payload.centro.latitud, 10.3910);
    assert.strictEqual(map.payload.centro.longitud, -75.4794);
    assert.strictEqual(map.payload.fuentes.puntos_criticos, 7);
    assert.ok(map.payload.puntos.length >= 9, 'el mapa combina focos cr?ticos con entregas y reportes');
    assert.ok(map.payload.puntos.some((point) => point.id === report.payload.id));

    const invalidId = await json(`${base}/usuarios/cedula-no-numerica`);
    assert.strictEqual(invalidId.response.status, 400);
    console.log('Flujos locales verificados: acceso censado, entregas/puntos, publicaci?n, ofertas, compras, canjes y mapa.');
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
})().catch((error) => {
  console.error('Fall? la verificaci?n de flujos de datos:', error);
  process.exitCode = 1;
});
