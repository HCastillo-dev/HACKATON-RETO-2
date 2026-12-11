const { normalizarTexto, slugify } = require('../utils/text');

// Orden exacto de las pestañas de la página de origen.
const CATEGORIAS_POR_DEFECTO = [
  { id: 'papel-y-carton', nombre: 'Papel y cartón' },
  { id: 'vidrio', nombre: 'Vidrio' },
  { id: 'pet', nombre: 'PET' },
  { id: 'plastico-rigido', nombre: 'Plástico rígido' },
  { id: 'plastico-flexible', nombre: 'Plástico flexible' },
  { id: 'otros-plasticos', nombre: 'Otros plásticos' },
  { id: 'metales', nombre: 'Metales' },
];

/**
 * Mapa estable etiqueta de la gráfica -> identificador legible del marketplace.
 * Las llaves son el resultado de normalizarTexto() sobre la etiqueta original.
 * Si aparece una etiqueta nueva en la web, se genera un id automáticamente.
 */
const MATERIALES = {
  'papel y carton': {
    'carton suelto': { id: 'papel_carton_suelto', nombre: 'Cartón suelto' },
    'carton compactado': { id: 'papel_carton_compactado', nombre: 'Cartón compactado' },
    'plegadiza suelta': { id: 'papel_plegadiza_suelta', nombre: 'Plegadiza suelta' },
    'plegadiza compactada': { id: 'papel_plegadiza_compactada', nombre: 'Plegadiza compactada' },
    'archivo blanco': { id: 'papel_archivo_blanco', nombre: 'Archivo blanco' },
    'archivo mezclado': { id: 'papel_archivo_mezclado', nombre: 'Archivo mezclado' },
    periodico: { id: 'papel_periodico', nombre: 'Periódico' },
    tetrapack: { id: 'papel_tetrapack', nombre: 'Tetrapack' },
    'plegadiza de primera blanca': {
      id: 'papel_plegadiza_primera',
      nombre: 'Plegadiza de primera (blanca)',
    },
    'plegadiza de segunda cafe': {
      id: 'papel_plegadiza_segunda',
      nombre: 'Plegadiza de segunda (café)',
    },
  },
  vidrio: {
    'vidrio entero': { id: 'vidrio_entero', nombre: 'Vidrio entero' },
    'separado por colores y destruido': {
      id: 'vidrio_separado_colores',
      nombre: 'Vidrio separado por colores y destruido',
    },
  },
  pet: {
    'cristal sin compactar': { id: 'pet_cristal_sin_compactar', nombre: 'PET cristal sin compactar' },
    'cristal por beneficiar': { id: 'pet_cristal_por_beneficiar', nombre: 'PET cristal por beneficiar' },
    'cristal compactado': { id: 'pet_cristal_compactado', nombre: 'PET cristal compactado' },
    verde: { id: 'pet_verde', nombre: 'PET verde' },
    ambar: { id: 'pet_ambar', nombre: 'PET ámbar' },
    'aceite o aseo': { id: 'pet_aceite_aseo', nombre: 'PET aceite o aseo' },
    'lamina bandejas': { id: 'pet_lamina_bandejas', nombre: 'PET lámina (bandejas)' },
    'cristal suelto': { id: 'pet_cristal_suelto', nombre: 'PET cristal suelto' },
  },
  'plastico rigido': {
    'natural blanco': { id: 'rigido_soplado_blanco', nombre: 'Plástico rígido soplado blanco' },
    'mezclado de colores': { id: 'rigido_soplado_color', nombre: 'Plástico rígido soplado color' },
    'pasta vasija': { id: 'rigido_pasta_vasija', nombre: 'Plástico rígido pasta/vasija' },
  },
  'plastico flexible': {
    'plastico color pe': { id: 'flexible_color_pe', nombre: 'Plástico flexible color (PE)' },
    'retal limpio transparente pos industrial o comercial pe': {
      id: 'flexible_retal_limpio_pe',
      nombre: 'Plástico flexible retal limpio (PE)',
    },
    'retal sucio transparente pos industrial o comercial pe': {
      id: 'flexible_retal_sucio_pe',
      nombre: 'Plástico flexible retal sucio (PE)',
    },
    'pp monomaterial': { id: 'flexible_pp_monomaterial', nombre: 'PP monomaterial' },
    'flexible metalizado y o no metalizado tipo chirrion': {
      id: 'flexible_chirrion',
      nombre: 'PP laminado / chirrión',
    },
    'mezclado de plasticos flexibles': {
      id: 'flexible_mezclado',
      nombre: 'Mezclado de plásticos flexibles',
    },
  },
  'otros plasticos': {
    'ps laminas neveras bloques': {
      id: 'otros_ps_laminas',
      nombre: 'PS láminas, neveras y bloques',
    },
    'ps envases y empaques': { id: 'otros_ps_envases', nombre: 'PS envases y empaques (icopor)' },
    'pvc tuberia': { id: 'otros_pvc_tuberia', nombre: 'PVC tubería' },
  },
  metales: {
    chatarra: { id: 'metal_chatarra', nombre: 'Chatarra ferrosa' },
    'lata aluminio de empaque clausen': {
      id: 'metal_lata_aluminio',
      nombre: 'Lata / aluminio de empaque',
    },
  },
};

// Sinónimos extra aceptados por el endpoint de marketplace.
const ALIASES_EXTRA = {
  pet_cristal_suelto: ['pet suelto', 'cristal suelto', 'pet cristal'],
  pet_cristal_sin_compactar: ['pet sin compactar', 'cristal sin compactar'],
  pet_cristal_compactado: ['pet compactado', 'cristal compactado', 'pet cristal compactado'],
  pet_cristal_por_beneficiar: ['pet por beneficiar', 'cristal por beneficiar'],
  pet_verde: ['verde'],
  pet_ambar: ['ambar'],
  rigido_soplado_blanco: ['soplado blanco', 'natural blanco', 'hdpe blanco', 'rigido blanco'],
  rigido_soplado_color: ['soplado color', 'mezclado de colores', 'hdpe color', 'rigido color'],
  rigido_pasta_vasija: ['pasta vasija', 'pasta y vasija'],
  flexible_color_pe: ['pe color', 'plastico color pe', 'flexible color'],
  flexible_retal_limpio_pe: ['retal limpio', 'retal limpio pe', 'pe retal limpio'],
  flexible_retal_sucio_pe: ['retal sucio', 'retal sucio pe'],
  flexible_pp_monomaterial: ['pp', 'polipropileno monomaterial'],
  flexible_chirrion: ['chirrion', 'pp laminado', 'laminado chirrion', 'pp chirrion'],
  flexible_mezclado: ['flexible mezclado', 'mezclado flexible'],
  otros_ps_laminas: ['ps laminas', 'ps neveras', 'ps bloques'],
  otros_ps_envases: ['ps icopor', 'icopor', 'ps envases', 'ps empaques', 'icopor ps'],
  otros_pvc_tuberia: ['pvc', 'pvc tuberia'],
  metal_chatarra: ['chatarra'],
  metal_lata_aluminio: ['lata', 'aluminio', 'lata aluminio'],
  papel_carton_suelto: ['carton', 'carton suelto'],
  papel_carton_compactado: ['carton compactado'],
  vidrio_entero: ['vidrio'],
  vidrio_separado_colores: ['vidrio separado', 'vidrio por colores'],
};

function categoriaIdDesdeNombre(nombre) {
  const encontrada = CATEGORIAS_POR_DEFECTO.find(
    (categoria) => normalizarTexto(categoria.nombre) === normalizarTexto(nombre),
  );
  return encontrada ? encontrada.id : slugify(nombre);
}

/**
 * Resuelve la etiqueta de una serie de la gráfica a un material del marketplace.
 * @param {string} categoriaNombre Nombre de la pestaña (ej. "PET").
 * @param {string} etiqueta Etiqueta de la serie (ej. "Cristal compactado").
 */
function resolverMaterial(categoriaNombre, etiqueta) {
  const llaveCategoria = normalizarTexto(categoriaNombre);
  const llaveEtiqueta = normalizarTexto(etiqueta);
  const mapaCategoria = MATERIALES[llaveCategoria] || {};
  const base = mapaCategoria[llaveEtiqueta] || {
    id: `${slugify(categoriaNombre)}_${slugify(etiqueta)}`,
    nombre: String(etiqueta).trim(),
  };

  const aliases = [
    base.id,
    base.nombre,
    etiqueta,
    ...(ALIASES_EXTRA[base.id] || []),
  ]
    .map((alias) => normalizarTexto(alias))
    .filter(Boolean);

  return {
    id: base.id,
    nombre: base.nombre,
    aliases: [...new Set(aliases)],
  };
}

module.exports = {
  CATEGORIAS_POR_DEFECTO,
  MATERIALES,
  resolverMaterial,
  categoriaIdDesdeNombre,
};
