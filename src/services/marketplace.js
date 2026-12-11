const {
  MONEDA,
  UNIDAD,
  FEE_IMPACTO_EMPRESA,
  FEE_FONDO_RECICLADORES,
  FEE_PLATAFORMA,
  VALOR_PUNTO_COP,
  VBA_CARTAGENA_COP_KG,
} = require('../config');
const { redondear, aNumero } = require('../utils/text');
const { obtenerCatalogo, buscarMaterial } = require('./catalogo');

class ErrorValidacion extends Error {
  constructor(mensaje, detalles = {}) {
    super(mensaje);
    this.name = 'ErrorValidacion';
    this.status = 400;
    this.detalles = detalles;
  }
}

/**
 * Calcula el desglose de una transacción B2B de un lote de material reciclable.
 * @param {{material:string, cantidad_kg:number|string, precio_personalizado_kg?:number|string|null}} entrada
 */
function calcularLote(entrada = {}) {
  const { material, cantidad_kg, precio_personalizado_kg } = entrada;
  const { catalogo } = obtenerCatalogo();

  if (!material || typeof material !== 'string') {
    throw new ErrorValidacion('El campo "material" es obligatorio.', {
      ejemplo: 'pet_cristal_compactado',
    });
  }

  const encontrado = buscarMaterial(material);
  if (!encontrado) {
    throw new ErrorValidacion(`Material no reconocido: "${material}".`, {
      sugerencia: 'Consulta GET /api/precios para ver los identificadores disponibles.',
    });
  }

  const cantidad = aNumero(cantidad_kg);
  if (!Number.isFinite(cantidad) || cantidad <= 0) {
    throw new ErrorValidacion('"cantidad_kg" debe ser un número mayor que 0.', {
      recibido: cantidad_kg ?? null,
    });
  }

  const precioPersonalizado = precio_personalizado_kg == null ? null : aNumero(precio_personalizado_kg);
  if (precioPersonalizado !== null && (!Number.isFinite(precioPersonalizado) || precioPersonalizado <= 0)) {
    throw new ErrorValidacion('"precio_personalizado_kg" debe ser nulo o un número mayor que 0.', {
      recibido: precio_personalizado_kg,
    });
  }

  const { material: materialRef, categoria } = encontrado;
  const precioKg = precioPersonalizado ?? materialRef.precio_kg;
  const origenPrecio = precioPersonalizado === null ? 'referencia_web' : 'personalizado';

  const subtotal = redondear(cantidad * precioKg);
  const feeImpacto = redondear(subtotal * FEE_IMPACTO_EMPRESA);
  const totalEmpresa = redondear(subtotal + feeImpacto);

  const fondoRecicladores = redondear(subtotal * FEE_FONDO_RECICLADORES);
  const ingresoPlataforma = redondear(subtotal * FEE_PLATAFORMA);

  // Equivalencia: 1 Punto Verde = VALOR_PUNTO_COP. Los puntos se acreditan
  // sobre el fondo destinado a los recicladores.
  const puntosTotales = redondear(fondoRecicladores / VALOR_PUNTO_COP);
  const puntosPorKg = redondear(puntosTotales / cantidad);

  const vbaTotal = redondear(cantidad * VBA_CARTAGENA_COP_KG);

  return {
    transaccion: {
      material: {
        id: materialRef.id,
        nombre: materialRef.nombre,
        categoria: categoria.nombre,
      },
      cantidad_kg: redondear(cantidad),
      precio_kg: redondear(precioKg),
      origen_precio: origenPrecio,
      moneda: MONEDA,
      unidad: UNIDAD,
      fecha_referencia: catalogo.fecha_referencia,
      fuente: catalogo.fuente,
    },
    subtotal_lote: subtotal,
    fee_impacto_empresa: feeImpacto,
    total_a_pagar_empresa: totalEmpresa,
    desglose_fee: {
      fondo_puntos_recicladores: fondoRecicladores,
      ingreso_neto_plataforma: ingresoPlataforma,
      porcentaje_fondo: `${FEE_FONDO_RECICLADORES * 100}%`,
      porcentaje_plataforma: `${FEE_PLATAFORMA * 100}%`,
      porcentaje_fee_impacto: `${FEE_IMPACTO_EMPRESA * 100}%`,
      // Control de consistencia: 6% + 4% = 10% del subtotal
      total_distribuido: redondear(fondoRecicladores + ingresoPlataforma),
    },
    puntos_verdes_generados: {
      valor_punto_cop: VALOR_PUNTO_COP,
      tasa_conversion: `1 punto = ${VALOR_PUNTO_COP} COP`,
      base_calculo_cop: fondoRecicladores,
      total_puntos: puntosTotales,
      puntos_por_kg: puntosPorKg,
    },
    vba_estimado_veolia: {
      valor_base_cop_kg: VBA_CARTAGENA_COP_KG,
      cantidad_kg: redondear(cantidad),
      total_estimado_cop: vbaTotal,
      nota:
        'Valor Base de Aprovechamiento (VBA) informativo para Cartagena. ' +
        'Es el monto que la organización de recicladores puede gestionar ante el operador de aseo.',
    },
  };
}

module.exports = { calcularLote, ErrorValidacion };
