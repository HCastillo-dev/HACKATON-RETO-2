const crypto = require('crypto');
const express = require('express');
const { ErrorValidacion, calcularLote } = require('../services/marketplace');
const { buscarMaterial } = require('../services/catalogo');
const { coordinatesForZone, getHeatmap } = require('../services/heatmap');
const { REWARDS } = require('../services/rewards');
const { ADMIN_SECRET_KEY } = require('../config');

const router = express.Router();
const CEDULA_PATTERN = /^\d{5,12}$/;
const ZONA_MAX = 100;
const TIPO_MAX = 100;
const NAME_MAX = 80;
const ORG_MAX = 120;
const ACCESS_DENIED_MESSAGE = 'Cédula no registrada en el censo oficial. Solicita tu alta con el administrador de tu organización o del programa.';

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

function asOptionalText(value, maxLength) {
  if (value == null) return '';
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return null;
  return trimmed;
}

function safeText(value, maxLength) {
  const text = asOptionalText(value, maxLength);
  return text == null ? '' : text;
}

function normalizeRole(value) {
  const role = String(value || '').trim().toLowerCase();
  return ['reciclador', 'organizacion'].includes(role) ? role : '';
}

function parseCsvRows(content) {
  const text = String(content || '').replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) return [];
  const delimiter = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : ',';

  function splitLine(line) {
    const cells = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
      } else if (char === delimiter && !quoted) {
        cells.push(current.trim());
        current = '';
      } else {
        current += char;
      }
    }
    cells.push(current.trim());
    return cells;
  }

  const first = splitLine(lines[0]).map((cell) => cell.toLowerCase());
  const hasHeader = first.includes('cedula') || first.includes('nombre') || first.includes('rol');
  const header = hasHeader ? first : ['cedula', 'nombre', 'rol', 'organizacion'];
  const start = hasHeader ? 1 : 0;
  return lines.slice(start).map((line, index) => {
    const cells = splitLine(line);
    const row = {};
    header.forEach((key, keyIndex) => {
      row[key] = cells[keyIndex] ?? '';
    });
    return { rowNumber: start + index + 1, row };
  });
}

function requireAdmin(req, res, next) {
  const provided = String(req.get('x-admin-key') || '').trim();
  if (!provided || provided !== String(ADMIN_SECRET_KEY)) {
    return res.status(401).json({ error: { codigo: 'NO_AUTORIZADO', mensaje: 'Clave maestra de administrador inválida.' } });
  }
  return next();
}

function normalizeUserPayload(payload, rowNumber) {
  const cedula = String(payload?.cedula || '').trim();
  const nombre = safeText(payload?.nombre, NAME_MAX);
  const rol = normalizeRole(payload?.rol);
  const organizacion = safeText(payload?.organizacion_asociada ?? payload?.organizacion ?? payload?.organizacionAsociada, ORG_MAX);
  const puntosRaw = payload?.puntos_iniciales ?? payload?.puntos ?? 0;
  const puntosIniciales = Number(puntosRaw === '' || puntosRaw == null ? 0 : puntosRaw);
  const errors = [];
  if (!CEDULA_PATTERN.test(cedula)) errors.push('cédula inválida');
  if (nombre.length < 2) errors.push('nombre inválido');
  if (!rol) errors.push('rol inválido');
  if (!Number.isInteger(puntosIniciales) || puntosIniciales < 0 || puntosIniciales > 100000000) errors.push('puntos_iniciales inválidos');
  return {
    rowNumber,
    ok: errors.length === 0,
    errors,
    value: {
      cedula,
      nombre,
      rol,
      organizacion_asociada: organizacion,
      puntos_iniciales: puntosIniciales,
    },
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
  const requestedRole = req.body?.rol == null ? '' : normalizeRole(req.body?.rol);
  if (req.body?.rol != null && !requestedRole) {
    return res.status(400).json({ error: { codigo: 'ROL_INVALIDO', mensaje: 'El rol debe ser reciclador u organizacion.' } });
  }
  const user = await req.dataStore.findUser(cedula);
  if (!user || (requestedRole && user.rol !== requestedRole)) {
    return res.status(403).json({
      error: {
        codigo: 'ACCESO_DENEGADO',
        mensaje: ACCESS_DENIED_MESSAGE,
      },
      existe: false,
    });
  }
  return res.json({ existe: true, usuario: user });
}));

router.post('/admin/login', validateInput(async (req, res) => {
  const key = String(req.body?.clave || req.body?.key || '').trim();
  if (!key || key !== String(ADMIN_SECRET_KEY)) {
    return res.status(401).json({ error: { codigo: 'NO_AUTORIZADO', mensaje: 'Clave maestra incorrecta.' } });
  }
  return res.json({ ok: true });
}));

router.get('/admin/usuarios', requireAdmin, validateInput(async (req, res) => {
  const usuarios = await req.dataStore.listUsers();
  return res.json({ usuarios });
}));

router.post('/admin/usuarios', requireAdmin, validateInput(async (req, res) => {
  const normalized = normalizeUserPayload(req.body || {});
  if (!normalized.ok) {
    return res.status(400).json({ error: { codigo: 'VALIDACION', mensaje: `Datos inválidos: ${normalized.errors.join(', ')}.` } });
  }
  const existing = await req.dataStore.findUser(normalized.value.cedula);
  if (existing) {
    return res.status(409).json({ error: { codigo: 'USUARIO_EXISTENTE', mensaje: 'Ya existe un usuario con esa cédula.' } });
  }
  const user = await req.dataStore.registerUser(normalized.value);
  return res.status(201).json({ usuario: user });
}));

router.post('/admin/usuarios/csv', requireAdmin, validateInput(async (req, res) => {
  const csv = typeof req.body?.csv === 'string' ? req.body.csv : '';
  if (!csv.trim()) {
    return res.status(400).json({ error: { codigo: 'CSV_INVALIDO', mensaje: 'Adjunta un archivo CSV con contenido.' } });
  }
  const rows = parseCsvRows(csv);
  if (!rows.length) {
    return res.status(400).json({ error: { codigo: 'CSV_INVALIDO', mensaje: 'El CSV no contiene filas para importar.' } });
  }

  const summary = { registrados: 0, duplicados: 0, invalidos: 0, errores: [] };
  const seen = new Set();
  const valid = [];
  for (const entry of rows) {
    const normalized = normalizeUserPayload(entry.row, entry.rowNumber);
    if (!normalized.ok) {
      summary.invalidos += 1;
      summary.errores.push(`Fila ${entry.rowNumber}: ${normalized.errors.join(', ')}`);
      continue;
    }
    if (seen.has(normalized.value.cedula)) {
      summary.duplicados += 1;
      summary.errores.push(`Fila ${entry.rowNumber}: c?dula duplicada en el archivo`);
      continue;
    }
    seen.add(normalized.value.cedula);
    const existing = await req.dataStore.findUser(normalized.value.cedula);
    if (existing) {
      summary.duplicados += 1;
      summary.errores.push(`Fila ${entry.rowNumber}: c?dula ya registrada`);
      continue;
    }
    valid.push(normalized.value);
  }

  if (valid.length) {
    const inserted = await req.dataStore.registerUsersBatch(valid);
    summary.registrados = inserted.inserted;
    summary.duplicados += inserted.duplicates;
    for (const err of inserted.errors || []) summary.errores.push(err);
  }

  return res.status(201).json({
    ok: true,
    resumen: summary,
    mensaje: `${summary.registrados} usuarios registrados correctamente, ${summary.duplicados} duplicados omitidos, ${summary.invalidos} filas inv?lidas.`,
  });
}));

router.post('/entregas', validateInput(async (req, res) => {
  const { material_id: materialId, cantidad_kg: quantity } = req.body || {};
  const zona = asOptionalText(req.body?.zona, ZONA_MAX);
  const cedula = requireCedula(req.body?.cedula);
  const amount = Number(quantity);
  if (zona === null || !zona) {
    return res.status(400).json({ error: { codigo: 'ZONA_INVALIDA', mensaje: 'Selecciona una zona de recolección disponible.' } });
  }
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
  const { latitud, longitud } = req.body || {};
  const zona = asOptionalText(req.body?.zona, ZONA_MAX);
  const tipo = asOptionalText(req.body?.tipo, TIPO_MAX);
  const latitude = Number(latitud);
  const longitude = Number(longitud);
  const intensity = Number(req.body?.intensidad ?? 0.6);
  if (zona === null || tipo === null) {
    return res.status(400).json({ error: { codigo: 'DATOS_INVALIDOS', mensaje: 'Los campos de texto no son válidos.' } });
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: { codigo: 'COORDENADAS_INVALIDAS', mensaje: 'Las coordenadas no son válidas.' } });
  }
  if (!Number.isFinite(intensity) || intensity < 0.1 || intensity > 1) {
    return res.status(400).json({ error: { codigo: 'INTENSIDAD_INVALIDA', mensaje: 'La intensidad debe estar entre 0,1 y 1.' } });
  }
  const rawQuantity = req.body?.cantidad_kg;
  const cantidadKg = rawQuantity == null || rawQuantity === '' ? null : Number(rawQuantity);
  if (cantidadKg !== null && (!Number.isFinite(cantidadKg) || cantidadKg < 0 || cantidadKg > 1000000)) {
    return res.status(400).json({ error: { codigo: 'CANTIDAD_INVALIDA', mensaje: 'La cantidad reportada no es válida.' } });
  }
  const report = await req.dataStore.createMapReport({
    fuente: 'reporte_ciudadano',
    tipo: tipo || 'Foco de residuos plásticos',
    zona: zona || '',
    latitud: latitude,
    longitud: longitude,
    intensidad: intensity,
    cantidad_kg: cantidadKg,
  });
  return res.status(201).json(report);
}));

module.exports = { router: router, requireCedula, requireAdmin };
