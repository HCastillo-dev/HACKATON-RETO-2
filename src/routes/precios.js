const express = require('express');
const { listarPrecios, refrescarCatalogo, metaCache } = require('../services/catalogo');

const router = express.Router();

/**
 * GET /api/precios
 * GET /api/precios?categoria=PET
 * GET /api/precios?categoria=plastico-flexible&material=pe
 */
router.get('/', (req, res) => {
  const { categoria, material } = req.query;
  res.json(listarPrecios({ categoria, material }));
});

/** POST /api/precios/refrescar — fuerza un scrape inmediato (útil para demos). */
router.post('/refrescar', async (req, res) => {
  const estado = await refrescarCatalogo();
  const enVivo = estado.catalogo.fuente === 'live_scrape';
  res.json({
    ok: enVivo,
    mensaje: enVivo
      ? 'Precios actualizados desde la fuente.'
      : 'La fuente no respondió; se mantiene la caché/fallback.',
    fecha_referencia: estado.catalogo.fecha_referencia,
    fuente: estado.catalogo.fuente,
    total_materiales: estado.catalogo.categorias.reduce(
      (total, categoria) => total + categoria.materiales.length,
      0,
    ),
    cache: metaCache(),
  });
});

module.exports = router;
