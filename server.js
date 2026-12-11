const express = require('express');
const cors = require('cors');
const path = require('path');
const QRCode = require('qrcode');

const { PORT, MONEDA, UNIDAD, VBA_CARTAGENA_COP_KG } = require('./src/config');
const { iniciarCatalogo, obtenerCatalogo, metaCache } = require('./src/services/catalogo');
const { DataStore } = require('./src/services/dataStore');
const preciosRouter = require('./src/routes/precios');
const { createMarketplaceRouter } = require('./src/routes/marketplace');
const { router: portalRouter } = require('./src/routes/portal');

function createApp(options = {}) {
  const app = express();
  const dataStore = options.dataStore || new DataStore();

  app.disable('x-powered-by');
  app.use(cors({ origin: '*' }));
  app.use(express.json({ limit: '256kb' }));
  app.use('/api', (req, res, next) => {
    req.dataStore = dataStore;
    next();
  });

  app.get('/api', (req, res) => {
    res.json({
      nombre: 'Econova Reto 2 · API de economía circular',
      descripcion:
        'Precios de referencia de reciclaje (plas-tic.org) y cálculo de lotes B2B para Cartagena.',
      endpoints: {
        'GET /api/precios': 'Listado de precios. Filtros: ?categoria=, ?material=',
        'POST /api/precios/refrescar': 'Fuerza la actualización desde la fuente externa.',
        'POST /api/marketplace/calcular-lote':
          'Calcula subtotal, fee de impacto, puntos verdes y VBA de un lote.',
        'GET /api/mapa-calor': 'Puntos críticos y reportes dinámicos de Cartagena.',
        'POST /api/usuarios': 'Crea perfiles de reciclador u organización.',
        'GET /api/marketplace/lotes': 'Lista lotes activos y vendidos.',
        'POST /api/marketplace/lotes': 'Publica un lote de una organización.',
        'GET /api/health': 'Estado de la API y de la caché.',
      },
      documentacion: 'README.md',
    });
  });

  app.get('/api/config', (req, res) => {
    res.json({
      persistencia: dataStore.mode,
      supabase_configurado: dataStore.mode === 'supabase',
    });
  });

  app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });

  app.get('/runtime-config.js', (req, res) => {
    const apiUrl = process.env.API_URL || 'http://localhost:3000/api';
    res.type('application/javascript').send(`window.ECONOVA_API_URL = ${JSON.stringify(apiUrl)};`);
  });

  app.get('/demo-qr', async (req, res, next) => {
    const text = typeof req.query.text === 'string' ? req.query.text : '';
    if (!text || text.length > 200) {
      return res.status(400).json({ error: 'El contenido del código QR debe tener entre 1 y 200 caracteres.' });
    }

    try {
      const svg = await QRCode.toString(text, {
        type: 'svg',
        margin: 1,
        color: { dark: '#17392c', light: '#ffffff' },
      });
      return res.type('image/svg+xml').send(svg);
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/health', (req, res) => {
    const { catalogo } = obtenerCatalogo();
    res.json({
      estado: 'ok',
      hora: new Date().toISOString(),
      catalogo: {
        fuente: catalogo.fuente,
        fecha_referencia: catalogo.fecha_referencia,
        categorias: catalogo.categorias.length,
        materiales: catalogo.categorias.reduce(
          (total, categoria) => total + categoria.materiales.length,
          0,
        ),
      },
      cache: metaCache(),
      modelo: {
        moneda: MONEDA,
        unidad: UNIDAD,
        vba_cartagena_cop_kg: VBA_CARTAGENA_COP_KG,
      },
      persistencia: dataStore.mode,
    });
  });

  app.use('/api/precios', preciosRouter);
  app.use('/api', portalRouter);
  app.use('/api/marketplace', createMarketplaceRouter(dataStore));
  app.use('/demo-data', express.static(path.join(__dirname, 'data'), { index: false }));
  app.use(express.static(path.join(__dirname, 'public')));

  app.use((req, res) => {
    res.status(404).json({
      error: {
        codigo: 'NO_ENCONTRADO',
        mensaje: `Ruta no encontrada: ${req.method} ${req.originalUrl}`,
      },
    });
  });

  // Manejo centralizado de errores: siempre JSON limpio, nunca un stack trace.
  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    if (error?.type === 'entity.parse.failed') {
      return res.status(400).json({
        error: {
          codigo: 'JSON_INVALIDO',
          mensaje: 'El cuerpo de la petición no es JSON válido.',
        },
      });
    }

    if (error.status && error.status < 500) {
      return res.status(error.status).json({
        error: {
          codigo: error.code || error.name || 'VALIDACION',
          mensaje: error.message,
        },
      });
    }

    console.error('[api] Error no controlado:', error);
    return res.status(error.status || 500).json({
      error: {
        codigo: error.code || 'ERROR_INTERNO',
        mensaje: error.status ? error.message : 'Ocurrió un error inesperado. Intenta nuevamente.',
      },
    });
  });

  // Deja la caché lista (fallback inmediato + refresh en segundo plano).
  iniciarCatalogo();

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`API Econova Reto 2 escuchando en http://localhost:${PORT}`);
    console.log(`  GET  http://localhost:${PORT}/api/precios`);
    console.log(`  POST http://localhost:${PORT}/api/marketplace/calcular-lote`);
  });
}

module.exports = { createApp };
