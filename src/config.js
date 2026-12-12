const path = require('path');

const RAIZ = path.join(__dirname, '..');

module.exports = {
  RAIZ,
  PORT: Number(process.env.PORT) || 3000,

  // Fuente de datos
  FUENTE_URL: process.env.FUENTE_URL || 'https://plas-tic.org/estudios-de-mercado/',
  SCRAPE_TIMEOUT_MS: Number(process.env.SCRAPE_TIMEOUT_MS) || 5000,
  CACHE_TTL_MS: (Number(process.env.CACHE_TTL_HORAS) || 12) * 60 * 60 * 1000,

  // Almacenamiento local
  CACHE_FILE: path.join(RAIZ, 'data', 'cache', 'precios-cache.json'),
  FALLBACK_FILE: path.join(RAIZ, 'data', 'fallback-2025-05.json'),

  // Modelo de negocio
  MONEDA: 'COP',
  UNIDAD: 'kg',
  FEE_IMPACTO_EMPRESA: 0.1, // 10% adicional sobre el subtotal
  FEE_FONDO_RECICLADORES: 0.06, // 6% del subtotal
  FEE_PLATAFORMA: 0.04, // 4% del subtotal
  VALOR_PUNTO_COP: 10, // 1 Punto Verde = 10 COP
  VBA_CARTAGENA_COP_KG: 174.94, // Valor Base de Aprovechamiento (informativo)
  ADMIN_SECRET_KEY: process.env.ADMIN_SECRET_KEY || 'CTG-ADMIN-2026',
};
