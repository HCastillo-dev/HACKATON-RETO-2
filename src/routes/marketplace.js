const express = require('express');
const { calcularLote, ErrorValidacion } = require('../services/marketplace');

const router = express.Router();

/**
 * POST /api/marketplace/calcular-lote
 * Body: { material, cantidad_kg, precio_personalizado_kg }
 */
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

module.exports = router;
