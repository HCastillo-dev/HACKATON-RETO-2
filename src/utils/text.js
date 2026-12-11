const ENTIDADES = {
  quot: '"',
  amp: '&',
  lt: '<',
  gt: '>',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
};

/**
 * Decodifica entidades HTML (nominales y numéricas) presentes en los
 * atributos `data-settings` de Elementor/JetElements.
 */
function decodificarHtml(texto) {
  return String(texto).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entidad) => {
    if (entidad[0] === '#') {
      const hex = entidad[1].toLowerCase() === 'x';
      const codigo = hex ? parseInt(entidad.slice(2), 16) : parseInt(entidad.slice(1), 10);
      if (!Number.isFinite(codigo)) return match;
      try {
        return String.fromCodePoint(codigo);
      } catch {
        return match;
      }
    }
    return Object.prototype.hasOwnProperty.call(ENTIDADES, entidad) ? ENTIDADES[entidad] : match;
  });
}

/**
 * Normaliza texto para búsquedas: sin tildes, minúsculas, sin signos.
 * "Plástico Rígido" -> "plastico rigido"
 */
function normalizarTexto(texto) {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Convierte "PET Cristal Compactado" -> "pet_cristal_compactado". */
function slugify(texto) {
  return normalizarTexto(texto).replace(/\s+/g, '_');
}

/** Redondeo monetario a N decimales evitando errores de coma flotante. */
function redondear(valor, decimales = 2) {
  const factor = 10 ** decimales;
  return Math.round((Number(valor) + Number.EPSILON) * factor) / factor;
}

/** Convierte a número aceptando strings tipo "500" o "500,5". */
function aNumero(valor) {
  if (typeof valor === 'string') {
    const limpio = valor.trim().replace(/\s/g, '').replace(',', '.');
    if (limpio === '') return NaN;
    return Number(limpio);
  }
  return Number(valor);
}

module.exports = { decodificarHtml, normalizarTexto, slugify, redondear, aNumero };
