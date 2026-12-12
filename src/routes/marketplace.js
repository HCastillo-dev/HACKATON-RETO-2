const crypto = require('crypto');
const express = require('express');
const { calcularLote, ErrorValidacion } = require('../services/marketplace');
const { buscarMaterial } = require('../services/catalogo');
const { requireCedula } = require('./portal');
const { coordinatesForZone } = require('../services/heatmap');

function createMarketplaceRouter(dataStore) {
  const router = express.Router();
  const asyncRoute = (handler) => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);
  const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  function requireUuid(value, fieldName) {
    const text = String(value || '').trim();
    if (!UUID_PATTERN.test(text)) throw new ErrorValidacion(`${fieldName} no es vÃ¡lido.`);
    return text;
  }

  function safeText(value, maxLength) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(0, maxLength);
  }

  router.post('/calcular-lote', (req, res, next) => {
    try {
      res.json(calcularLote(req.body || {}));
    } catch (error) {
      if (error instanceof ErrorValidacion) {
        return res.status(400).json({
          error: {
            codigo: 'VALIDACION',
            mensaje: error.message,
            detalles: error.detalles,
          },
        });
      }
      return next(error);
    }
  });

  router.get('/lotes', asyncRoute(async (req, res) => {
    const estado = req.query.estado;
    if (estado && !['disponible', 'vendido'].includes(estado)) {
      return res.status(400).json({ error: { codigo: 'ESTADO_INVALIDO', mensaje: 'Estado de lote no vÃ¡lido.' } });
    }
    const organizationCedula = req.query.organizacion_cedula
      ? requireCedula(req.query.organizacion_cedula)
      : null;
    if (organizationCedula) {
      const organization = await dataStore.findUser(organizationCedula);
      if (!organization || organization.rol !== 'organizacion') {
        return res.status(403).json({ error: { codigo: 'ORGANIZACION_INVALIDA', mensaje: 'La cÃ©dula no corresponde a una organizaciÃ³n registrada.' } });
      }
    }
    const lotes = await dataStore.listLots({
      estado,
      categoria: req.query.categoria,
      organizacion_cedula: organizationCedula,
    });
    return res.json({ lotes });
  }));

  router.post('/lotes', asyncRoute(async (req, res) => {
    const { material_id: materialId, cantidad_kg: quantity, precio_kg: customPrice } = req.body || {};
    const organizationCedula = requireCedula(req.body?.organizacion_cedula);
    const zona = safeText(req.body?.zona, 100);
    const material = buscarMaterial(materialId);
    if (!material) throw new ErrorValidacion(`Material no reconocido: "${materialId}".`);
    const amount = Number(quantity);
    const price = customPrice == null || customPrice === '' ? null : Number(customPrice);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      throw new ErrorValidacion('La cantidad debe ser mayor que cero y estar dentro de un rango válido.');
    }
    const effectivePrice = price == null ? material.material.precio_kg : price;
    if (!Number.isFinite(effectivePrice) || effectivePrice <= 0 || effectivePrice > 100000000) {
      throw new ErrorValidacion('El precio debe ser mayor que cero y estar dentro de un rango válido.');
    }
    if (!zona) throw new ErrorValidacion('La zona de origen es obligatoria.');
    if (!coordinatesForZone(zona)) throw new ErrorValidacion('Selecciona una zona de origen disponible.');
    const contributors = Array.isArray(req.body?.contribuyentes_cedulas)
      ? [...new Set(req.body.contribuyentes_cedulas.map((value) => String(value || '').trim()).filter((value) => /^\d{5,12}$/.test(value)))].slice(0, 100)
      : [];
    const calculation = calcularLote({ material: materialId, cantidad_kg: amount, precio_personalizado_kg: price });
    const lot = await dataStore.createLot({
      id: crypto.randomUUID(),
      material_id: material.material.id,
      material_nombre: material.material.nombre,
      categoria: material.categoria.nombre,
      categoria_id: material.categoria.id,
      cantidad_kg: amount,
      precio_kg: calculation.transaccion.precio_kg,
      zona,
      organizacion_cedula: organizationCedula,
      contribuyentes_cedulas: contributors,
      puntos_generados: calculation.puntos_verdes_generados.total_puntos,
    });
    return res.status(201).json(lot);
  }));

  router.post('/lotes/:id/ofertas', asyncRoute(async (req, res) => {
    const lotId = requireUuid(req.params.id, 'El lote');
    const price = Number(req.body?.precio_ofertado_kg);
    if (!Number.isFinite(price) || price <= 0 || price > 100000000) {
      throw new ErrorValidacion('El precio de la contraoferta debe ser mayor que cero y estar dentro de un rango válido.');
    }
    const offer = await dataStore.createOffer({
      lote_id: lotId,
      empresa_nombre: safeText(req.body?.empresa_nombre, 100) || 'Empresa compradora',
      precio_ofertado_kg: price,
      comentario: safeText(req.body?.comentario, 500),
    });
    return res.status(201).json(offer);
  }));

  router.get('/ofertas', asyncRoute(async (req, res) => {
    const organizationCedula = requireCedula(req.query.organizacion_cedula);
    const user = await dataStore.findUser(organizationCedula);
    if (!user || user.rol !== 'organizacion') {
      return res.status(403).json({ error: { codigo: 'ORGANIZACION_INVALIDA', mensaje: 'La cÃ©dula no corresponde a una organizaciÃ³n registrada.' } });
    }
    return res.json({ ofertas: await dataStore.listOffersForOrganization(organizationCedula) });
  }));

  router.patch('/ofertas/:id/responder', asyncRoute(async (req, res) => {
    const offerId = requireUuid(req.params.id, 'La oferta');
    const organizationCedula = requireCedula(req.body?.organizacion_cedula);
    const action = req.body?.accion;
    if (!['aceptar', 'rechazar'].includes(action)) throw new ErrorValidacion('La respuesta debe ser aceptar o rechazar.');
    const offers = await dataStore.listOffersForOrganization(organizationCedula);
    const offer = offers.find((item) => item.id === offerId);
    if (!offer) return res.status(404).json({ error: { codigo: 'OFERTA_NO_ENCONTRADA', mensaje: 'No encontramos esta oferta para la organización.' } });
    const lots = await dataStore.listLots();
    const lot = lots.find((item) => item.id === offer.lote_id);
    if (!lot) return res.status(404).json({ error: { codigo: 'LOTE_NO_ENCONTRADO', mensaje: 'El lote relacionado ya no existe.' } });
    const calculation = action === 'aceptar'
      ? calcularLote({ material: lot.material_id, cantidad_kg: lot.cantidad_kg, precio_personalizado_kg: offer.precio_ofertado_kg })
      : null;
    const result = await dataStore.respondToOffer({
      offerId,
      organizationCedula,
      action,
      points: calculation?.puntos_verdes_generados.total_puntos || 0,
    });
    return res.json({ ...result, ...(calculation ? { calculo: calculation } : {}) });
  }));

  router.post('/lotes/:id/comprar', asyncRoute(async (req, res) => {
    const lotId = requireUuid(req.params.id, 'El lote');
    const lots = await dataStore.listLots({ estado: 'disponible' });
    const lot = lots.find((item) => item.id === lotId);
    if (!lot) return res.status(404).json({ error: { codigo: 'LOTE_NO_DISPONIBLE', mensaje: 'Este lote ya no está disponible.' } });
    const calculation = calcularLote({
      material: lot.material_id,
      cantidad_kg: lot.cantidad_kg,
      precio_personalizado_kg: lot.precio_kg,
    });
    const purchased = await dataStore.purchaseLot({
      lotId: lot.id,
      points: calculation.puntos_verdes_generados.total_puntos,
    });
    return res.json({ lote: purchased, calculo: calculation });
  }));

  return router;
}

module.exports = { createMarketplaceRouter };
