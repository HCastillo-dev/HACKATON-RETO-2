const crypto = require('crypto');
const express = require('express');
const { ErrorValidacion, calcularLote } = require('../services/marketplace');
const { buscarMaterial } = require('../services/catalogo');
const { coordinatesForZone, getHeatmap } = require('../services/heatmap');
const { REWARDS } = require('../services/rewards');

const router = express.Router();
const CEDULA_PATTERN = /^\d{5,12}$/;

function requireCedula(value) {
  const cedula = String(value || '').trim();
  if (!CEDULA_PATTERN.test(cedula)) {
    const error = new Error('La cédula debe contener entre 5 y 12 dígitos.');
    error.status = 400;
    throw error;
  }
  return cedula;
}

function validateInput(operation) {
  return (req, res, next) => {
    Promise.resolve().then(() => operation(req, res, next)).catch(next);
  };
}

router.get('/usuarios/:cedula', validateInput(async (req, res) => {
  const cedula = requireCedula(req.params.cedula);
  const user = await req.dataStore.findUser(cedula);
  if (!user) return res.status(404).json({ error: { codigo: 'USUARIO_NO_ENCONTRADO', mensaje: 'No existe un perfil con esa cédula.' } });
  return res.json(user);
}));

router.post('/usuarios/consultar', validateInput(async (req, res) => {
  const cedula = requireCedula(req.body?.cedula);
  const user = await req.dataStore.findUser(cedula);
  return res.json({ existe: Boolean(user), usuario: user });
}));

router.post('/usuarios', validateInput(async (req, res) => {
  const { nombre, rol } = req.body || {};
  const cedula = requireCedula(req.body?.cedula);
  if (typeof nombre !== 'string' || nombre.trim().length < 2 || nombre.trim().length > 80) {
    return res.status(400).json({ error: { codigo: 'NOMBRE_INVALIDO', mensaje: 'Ingresa un nombre de entre 2 y 80 caracteres.' } });
  }
  if (!['reciclador', 'organizacion'].includes(rol)) {
    return res.status(400).json({ error: { codigo: 'ROL_INVALIDO', mensaje: 'El rol debe ser reciclador u organizacion.' } });
  }
  const user = await req.dataStore.registerUser({ cedula, nombre: nombre.trim(), rol });
  return res.status(201).json(user);
}));

router.post('/entregas', validateInput(async (req, res) => {
  const { material_id: materialId, cantidad_kg: quantity, zona } = req.body || {};
  const cedula = requireCedula(req.body?.cedula);
  const amount = Number(quantity);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
    return res.status(400).json({ error: { codigo: 'CANTIDAD_INVALIDA', mensaje: 'La cantidad debe ser un valor mayor que 0 kg.' } });
  }
  const coordinates = coordinatesForZone(zona);
  if (!coordinates) {
    return res.status(400).json({ error: { codigo: 'ZONA_INVALIDA', mensaje: 'Selecciona una zona de recolección disponible.' } });
  }
  const found = buscarMaterial(materialId);
  if (!found) throw new ErrorValidacion(`Material no reconocido: "${materialId}".`);
  const calculation = calcularLote({ material: materialId, cantidad_kg: amount, precio_personalizado_kg: null });
  const result = await req.dataStore.registerDelivery({
    cedula,
    material_id: calculation.transaccion.material.id,
    material_nombre: calculation.transaccion.material.nombre,
    categoria: calculation.transaccion.material.categoria,
    cantidad_kg: amount,
    puntos: calculation.puntos_verdes_generados.total_puntos,
    zona,
    ...coordinates,
    intensidad: Math.min(1, Math.max(0.2, amount / 100)),
  });
  return res.status(201).json({ ...result, calculo: calculation });
}));

router.get('/canjes/catalogo', (req, res) => res.json({ recompensas: REWARDS }));

router.post('/canjes', validateInput(async (req, res) => {
  const cedula = requireCedula(req.body?.cedula);
  const reward = REWARDS.find((item) => item.id === req.body?.recompensa_id);
  if (!reward) {
    return res.status(400).json({ error: { codigo: 'RECOMPENSA_INVALIDA', mensaje: 'Selecciona una recompensa disponible.' } });
  }
  const redemption = await req.dataStore.redeemPoints({
    cedula,
    nombre_beneficio: reward.nombre,
    puntos: reward.puntos,
    valor_cop: reward.valor_cop,
    codigo: `CTG-RWD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
  });
  return res.status(201).json({ ...redemption, recompensa: reward });
}));

router.get('/mapa-calor', validateInput(async (req, res) => res.json(await getHeatmap(req.dataStore))));

router.post('/mapa-calor/reportes', validateInput(async (req, res) => {
  const { latitud, longitud, zona, tipo } = req.body || {};
  const latitude = Number(latitud);
  const longitude = Number(longitud);
  const intensity = Number(req.body?.intensidad ?? 0.6);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: { codigo: 'COORDENADAS_INVALIDAS', mensaje: 'Las coordenadas no son válidas.' } });
  }
  if (!Number.isFinite(intensity) || intensity < 0.1 || intensity > 1) {
    return res.status(400).json({ error: { codigo: 'INTENSIDAD_INVALIDA', mensaje: 'La intensidad debe estar entre 0,1 y 1.' } });
  }
  const report = await req.dataStore.createMapReport({
    fuente: 'reporte_ciudadano',
    tipo: typeof tipo === 'string' && tipo.trim() ? tipo.trim().slice(0, 100) : 'Foco de residuos plásticos',
    zona: typeof zona === 'string' ? zona.trim().slice(0, 100) : '',
    latitud: latitude,
    longitud: longitude,
    intensidad: intensity,
    cantidad_kg: Number.isFinite(Number(req.body?.cantidad_kg)) ? Number(req.body.cantidad_kg) : null,
  });
  return res.status(201).json(report);
}));

module.exports = { router: router, requireCedula };
