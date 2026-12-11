const express = require('express');
const cors = require('cors');

const { PORT, MONEDA, UNIDAD, VBA_CARTAGENA_COP_KG } = require('./src/config');
const { iniciarCatalogo, obtenerCatalogo, metaCache } = require('./src/services/catalogo');
const preciosRouter = require('./src/routes/precios');
const marketplaceRouter = require('./src/routes/marketplace');

function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(cors({ origin: '*' }));
  app.use(express.json({ limit: '256kb' }));

  app.get('/', (req, res) => {
    res.json({
      nombre: 'Econova Reto 2 · API de economía circular',
      descripcion:
        'Precios de referencia de reciclaje (plas-tic.org) y cálculo de lotes B2B para Cartagena.',
      endpoints: {
        'GET /api/precios': 'Listado de precios. Filtros: ?categoria=, ?material=',
        'POST /api/precios/refrescar': 'Fuerza la actualización desde la fuente externa.',
        'POST /api/marketplace/calcular-lote':
          'Calcula subtotal, fee de impacto, puntos verdes y VBA de un lote.',
        'GET /api/health': 'Estado de la API y de la caché.',
      },
      documentacion: 'README.md',
    });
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
    });
  });

  app.use('/api/precios', preciosRouter);
  app.use('/api/marketplace', marketplaceRouter);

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

    console.error('[api] Error no controlado:', error);
    return res.status(500).json({
      error: {
        codigo: 'ERROR_INTERNO',
        mensaje: 'Ocurrió un error inesperado. Intenta nuevamente.',
      },
    });
  });

  // Deja la caché lista (fallback inmediato + refresh en segundo plano).
  iniciarCatalogo();

  return app;
}

const app = createApp();

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`API Econova Reto 2 escuchando en http://localhost:${PORT}`);
    console.log(`  GET  http://localhost:${PORT}/api/precios`);
    console.log(`  POST http://localhost:${PORT}/api/marketplace/calcular-lote`);
  });
}

module.exports = { createApp, app };
