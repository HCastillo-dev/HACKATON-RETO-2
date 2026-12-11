/* Change this URL when deploying the API to production. */
const API_URL = window.ECONOVA_API_URL || 'http://localhost:3000/api';
const FALLBACK_URL = '/demo-data/fallback-2025-05.json';
const REWARDS = [
  { name: 'Bono Mercado D1 / Ara', value: 20000, points: 2000, icon: '▣' },
  { name: 'Recarga celular · datos y minutos', value: 10000, points: 1000, icon: '▤' },
  { name: 'Bono Olímpica', value: 30000, points: 3000, icon: '◉' },
  { name: 'Kit mantenimiento carretilla', value: 25000, points: 2500, icon: '⚒' },
];
const ZONES = ['La Boquilla / Playas', 'Caño Juan Angola', 'Ciénaga de la Virgen', 'Centro Histórico / Bocagrande', 'Zona Industrial / Mamonal', 'Mercado de Bazurto'];
const state = {
  categories: [],
  materials: [],
  apiOnline: false,
  lots: [],
  walletPoints: 2450,
  deliverySequence: 842,
  currentCalculation: null,
  currentPurchase: null,
  lastCalculationLocal: false,
  activityKg: 0,
  activityPoints: 0,
};
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const money = (value) => `$ ${Math.round(Number(value) || 0).toLocaleString('es-CO')} COP`;
const number = (value) => Math.round(Number(value) || 0).toLocaleString('es-CO');
const escapeHTML = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const categoryFor = (materialId) => state.categories.find((category) => category.materiales.some((material) => material.id === materialId));
const materialById = (id) => state.materials.find((material) => material.id === id);

async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 6500);
  try {
    const response = await fetch(`${API_URL}${path}`, { ...options, signal: controller.signal, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.mensaje || `Error HTTP ${response.status}`);
    return payload;
  } finally {
    window.clearTimeout(timeout);
  }
}

function calculateLocally(materialId, quantity, customPrice = null) {
  const material = materialById(materialId);
  if (!material) throw new Error('No encontramos el material seleccionado en el catálogo.');
  const kg = Number(quantity);
  const price = customPrice == null || customPrice === '' ? Number(material.precio_kg) : Number(customPrice);
  const subtotal = Math.round(kg * price);
  const fee = Math.round(subtotal * 0.1);
  const fund = Math.round(subtotal * 0.06);
  return {
    transaccion: { material: { id: material.id, nombre: material.nombre, categoria: categoryFor(material.id)?.categoria || '' }, cantidad_kg: kg, precio_kg: price },
    subtotal_lote: subtotal,
    fee_impacto_empresa: fee,
    total_a_pagar_empresa: subtotal + fee,
    desglose_fee: { fondo_puntos_recicladores: fund, ingreso_neto_plataforma: Math.round(subtotal * 0.04) },
    puntos_verdes_generados: { total_puntos: Math.round(fund / 10) },
    vba_estimado_veolia: { total_estimado_cop: Math.round(kg * 174.94), cantidad_kg: kg },
  };
}

async function calculate(materialId, quantity, customPrice = null) {
  try {
    const result = await request('/marketplace/calcular-lote', {
      method: 'POST',
      body: JSON.stringify({ material: materialId, cantidad_kg: Number(quantity), precio_personalizado_kg: customPrice == null || customPrice === '' ? null : Number(customPrice) }),
    });
    state.lastCalculationLocal = false;
    return result;
  } catch (error) {
    if (!state.materials.length) throw error;
    state.lastCalculationLocal = true;
    $('#api-status').textContent = 'Modo demo local';
    return calculateLocally(materialId, quantity, customPrice);
  }
}

async function loadCatalog() {
  try {
    const response = await request('/precios');
    state.categories = response.categorias || [];
    state.apiOnline = state.categories.length > 0;
  } catch (error) {
    try {
      const response = await fetch(FALLBACK_URL);
      if (!response.ok) throw new Error(`No fue posible leer los precios de respaldo (${response.status}).`);
      const fallback = await response.json();
      state.categories = (fallback.categorias || []).map((category) => ({
        id: category.id,
        categoria: category.nombre || category.categoria,
        materiales: category.materiales,
      }));
      state.apiOnline = false;
    } catch (fallbackError) {
      console.error('[Cartagena Circular] No se pudo cargar el catálogo:', fallbackError);
      $('#api-status').textContent = 'Sin catálogo';
      showToast('No se pudo cargar el catálogo de precios. Verifica la conexión del servidor.', true);
      return;
    }
  }
  state.materials = state.categories.flatMap((category) => category.materiales.map((material) => ({ ...material, categoria: category.categoria, categoriaId: category.id })));
  $('#api-status').textContent = state.apiOnline ? 'API conectada' : 'Modo demo local';
  renderMaterialOptions();
  seedLots();
  renderAll();
}

function renderMaterialOptions() {
  const select = $('#material-select');
  select.innerHTML = state.categories.map((category) => `<optgroup label="${escapeHTML(category.categoria)}">${category.materiales.map((material) => `<option value="${escapeHTML(material.id)}">${escapeHTML(material.nombre)} · ${money(material.precio_kg)}/kg</option>`).join('')}</optgroup>`).join('');
  const preferred = state.materials.find((material) => material.id === 'pet_cristal_compactado') || state.materials[0];
  if (preferred) select.value = preferred.id;
  $('#filter-category').innerHTML = '<option value="">Todas las categorías</option>' + state.categories.map((category) => `<option value="${escapeHTML(category.id)}">${escapeHTML(category.categoria)}</option>`).join('');
  updatePriceHint();
}

function findMaterial(category, query) {
  const normalized = (value) => String(value || '').toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const collection = category?.materiales || state.materials;
  return collection.find((material) => normalized(`${material.id} ${material.nombre}`).includes(normalized(query))) || collection[0];
}

function seedLots() {
  const seed = [
    { id: 'CTG-LOT-241', material: 'pet_cristal_compactado', kg: 600, zone: ZONES[0], org: 'Asociación Recicla Cartagena · El Bosque', people: 18, trace: 'Playas / La Boquilla' },
    { id: 'CTG-LOT-238', material: 'rigido_soplado_blanco', kg: 450, zone: ZONES[1], org: 'Centro de Acopio Bazurto', people: 12, trace: 'Caño Juan Angola' },
    { id: 'CTG-LOT-236', material: 'flexible_retal_limpio_pe', kg: 320, zone: ZONES[2], org: 'Cooperativa Renacer del Caribe', people: 9, trace: 'Ciénaga de la Virgen' },
    { id: 'CTG-LOT-232', material: 'papel_carton_compactado', kg: 500, zone: ZONES[5], org: 'Asociación Recicla Cartagena · El Bosque', people: 16, trace: 'Mercado de Bazurto' },
    { id: 'CTG-LOT-229', material: 'pet_cristal_suelto', kg: 280, zone: ZONES[3], org: 'Fundación Guardianes del Manglar', people: 11, trace: 'Centro Histórico / Bocagrande' },
    { id: 'CTG-LOT-225', material: 'otros_ps_envases', kg: 300, zone: ZONES[4], org: 'Centro de Acopio Mamonal', people: 8, trace: 'Zona Industrial / Mamonal' },
  ];
  state.lots = seed.map((item) => {
    const material = materialById(item.material) || state.materials[0];
    return { ...item, material: material?.id, name: material?.nombre || 'Material reciclable', category: material?.categoria || '', categoryId: material?.categoriaId || '', price: Number(material?.precio_kg) || 0, status: 'available', created: false, points: null };
  });
}

function showToast(message, isError = false) {
  const toast = document.createElement('div');
  toast.className = `toast ${isError ? 'error' : 'success'}`;
  toast.textContent = message;
  $('#toast-region').appendChild(toast);
  window.setTimeout(() => toast.remove(), 3700);
}

function setView(view) {
  if (!$('#view-' + view)) return;
  $$('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${view}`));
  $$('.role-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.view === view));
  $('.role-nav').classList.remove('mobile-open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderAll() {
  renderRewards();
  renderWallet();
  renderQr('member-qr', 'CTG-00842');
  renderMetrics();
  renderOrganizationLots();
  renderMarket();
  updateMarketTotals();
}

function renderMetrics() {
  const seedKg = 18640;
  const deliveredKg = state.lots.reduce((sum, lot) => sum + (lot.status === 'sold' ? lot.kg : 0), 0) + state.activityKg;
  const recovered = seedKg + deliveredKg;
  const points = 28140 + state.activityPoints + state.lots.filter((lot) => lot.status === 'sold').reduce((sum, lot) => sum + Number(lot.points || 0), 0);
  $('#metric-kg').innerHTML = `${number(recovered)} <small>kg</small>`;
  $('#metric-points').textContent = number(points);
  $('#metric-vba').innerHTML = `${(recovered / 1000).toFixed(1).replace('.', ',')} <small>t</small>`;
  $('#metric-co2').innerHTML = `${number(Math.round(recovered * 1.8))} <small>kg</small>`;
}

function renderWallet() {
  $('#wallet-points').textContent = number(state.walletPoints);
  $('#wallet-cop').textContent = money(state.walletPoints * 10);
  const progress = Math.min(100, (state.walletPoints / REWARDS[0].points) * 100);
  $('.wallet-progress span').style.width = `${progress}%`;
  $('.wallet-next span').textContent = state.walletPoints >= REWARDS[0].points ? '¡Ya puedes canjear tu bono mercado!' : `Te faltan ${number(REWARDS[0].points - state.walletPoints)} puntos para el bono mercado`;
  $('.wallet-next b').textContent = `${Math.round(progress)}%`;
}

function renderRewards() {
  $('#rewards-list').innerHTML = REWARDS.map((reward, index) => `<div class="reward-row"><span class="reward-icon">${reward.icon}</span><span class="reward-name">${escapeHTML(reward.name)}<small class="reward-value">${money(reward.value)} · ${number(reward.points)} pts</small></span><button class="reward-action" data-reward="${index}">Canjear</button></div>`).join('');
}

function renderQr(elementId, seed) {
  const target = document.getElementById(elementId);
  if (!target) return;
  target.textContent = 'Generando código QR…';
  fetch(`/demo-qr?text=${encodeURIComponent(seed)}`)
    .then((response) => {
      if (!response.ok) throw new Error(`El servicio de códigos QR respondió ${response.status}.`);
      return response.text();
    })
    .then((svg) => {
      target.innerHTML = svg;
      const code = target.querySelector('svg');
      if (code) {
        code.setAttribute('role', 'img');
        code.setAttribute('aria-label', `Código QR de trazabilidad ${seed}`);
      }
    })
    .catch((error) => {
      target.textContent = 'QR temporalmente no disponible';
      console.error('[Cartagena Circular] No se pudo generar el código QR:', error);
    });
}

function updatePriceHint() {
  const material = materialById($('#material-select').value);
  if (!material) return;
  $('#price-input').value = material.precio_kg;
  $('#material-price-hint').textContent = `Referencia Acoplásticos: ${money(material.precio_kg)} / kg`;
  queueCalculation();
}

let calcTimer;
async function queueCalculation() {
  window.clearTimeout(calcTimer);
  calcTimer = window.setTimeout(updateCalculation, 320);
}

async function updateCalculation() {
  const material = $('#material-select').value;
  const quantity = Number($('#quantity-input').value);
  const price = Number($('#price-input').value);
  if (!material || quantity <= 0 || price <= 0) {
    $('#calc-state').textContent = 'Completa cantidad y material';
    $('#calc-subtotal').textContent = '$ 0';
    $('#calc-points').innerHTML = '0 <i>pts</i>';
    $('#calc-vba').textContent = '$ 0';
    state.currentCalculation = null;
    return;
  }
  $('#calc-state').textContent = 'Actualizando…';
  try {
    const result = await calculate(material, quantity, price);
    state.currentCalculation = result;
    $('#calc-state').textContent = state.lastCalculationLocal ? 'Cálculo local de respaldo' : 'Calculado con API';
    $('#calc-subtotal').textContent = money(result.subtotal_lote);
    $('#calc-points').innerHTML = `${number(result.puntos_verdes_generados.total_puntos)} <i>pts</i>`;
    $('#calc-vba').textContent = money(result.vba_estimado_veolia.total_estimado_cop);
  } catch (error) {
    $('#calc-state').textContent = 'No fue posible calcular';
    showToast(error.message, true);
  }
}

function renderOrganizationLots() {
  const ownLots = state.lots.filter((lot) => lot.created);
  const tableLots = [...ownLots, ...state.lots.filter((lot) => !lot.created)].slice(0, 6);
  $('#organization-lots').innerHTML = tableLots.map((lot) => `<tr><td>${escapeHTML(lot.id)}<small>${escapeHTML(lot.name)}</small></td><td>${escapeHTML(lot.zone)}</td><td>${number(lot.kg)} kg</td><td>${money(lot.price)}</td><td><span class="status-tag ${lot.status === 'sold' ? 'status-sold' : ''}">${lot.status === 'sold' ? 'Vendido / Reservado' : 'Disponible'}</span></td></tr>`).join('');
  $('#org-lot-count').textContent = String(state.lots.filter((lot) => lot.status === 'available').length).padStart(2, '0');
  $('#org-kg-total').innerHTML = `${number(state.lots.filter((lot) => lot.status === 'available').reduce((sum, lot) => sum + lot.kg, 0))} <i>kg</i>`;
  $('#active-lot-total').textContent = String(state.lots.filter((lot) => lot.status === 'available').length);
}

function updateMarketTotals() {
  const available = state.lots.filter((lot) => lot.status === 'available');
  const kg = available.reduce((sum, lot) => sum + lot.kg, 0);
  $('#market-kg-total').innerHTML = `${number(kg)} <small>kg</small>`;
  $('#market-lot-total').textContent = String(available.length).padStart(2, '0');
}

function renderMarket() {
  const category = $('#filter-category').value;
  const zone = $('#filter-origin').value;
  const status = $('#filter-status').value;
  const lots = state.lots.filter((lot) => (!category || lot.categoryId === category) && (!zone || lot.zone === zone) && (status === 'all' || (status === 'sold' ? lot.status === 'sold' : lot.status === 'available')));
  $('#result-count').textContent = `${lots.length} ${lots.length === 1 ? 'lote disponible' : 'lotes disponibles'}`;
  if (!lots.length) {
    $('#market-lots').innerHTML = '<div class="market-empty">No encontramos lotes con estos filtros. Prueba otra categoría o zona.</div>';
    return;
  }
  $('#market-lots').innerHTML = lots.map((lot) => {
    const subtotal = Math.round(lot.kg * lot.price);
    const statusText = lot.status === 'available' ? 'Disponible' : 'Vendido / Reservado';
    return `<article class="lot-card"><div class="lot-card-top"><div><span class="material-mark">♻</span><div class="lot-category">${escapeHTML(lot.category)}</div></div><span class="lot-state ${lot.status === 'sold' ? 'sold' : ''}">${statusText}</span></div><h3>${escapeHTML(lot.name)}</h3><div class="lot-org">${escapeHTML(lot.org)} · Decreto 1381/2024</div><div class="lot-quantity"><div><small>CANTIDAD DISPONIBLE</small><strong>${number(lot.kg)} <small>kg</small></strong></div><div class="lot-price"><small>PRECIO POR KG</small><strong>${money(lot.price)}</strong></div></div><div class="lot-subtotal"><span>Valor del material</span><b>${money(subtotal)}</b></div><div class="lot-trace"><span>◈</span> Origen auditado: ${escapeHTML(lot.trace)}</div><div class="lot-beneficiaries">♧ <b>${number(lot.people)} recicladores beneficiados</b> · Cartagena</div><div class="lot-passport"><span>▦</span> Pasaporte digital · ${escapeHTML(lot.id)}</div><button class="button button-dark lot-buy" data-buy="${escapeHTML(lot.id)}" ${lot.status === 'sold' ? 'disabled' : ''}><span>${lot.status === 'sold' ? 'Lote reservado' : 'Comprar lote'}</span><b>↗</b></button></article>`;
  }).join('');
}

function addChatMessage(text, kind) {
  const message = document.createElement('div');
  message.className = kind === 'user' ? 'user-message' : 'bot-message';
  message.textContent = text;
  const time = document.createElement('span');
  time.className = 'chat-time';
  time.textContent = 'Ahora';
  message.appendChild(time);
  $('#chat-area').appendChild(message);
  $('#chat-area').scrollTop = $('#chat-area').scrollHeight;
}

async function answerRecycler(text) {
  const cleanText = text.trim();
  if (!cleanText) return;
  addChatMessage(cleanText, 'user');
  const normalized = cleanText.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const kgMatch = cleanText.match(/(\d+(?:[.,]\d+)?)/);
  const kg = kgMatch ? Number(kgMatch[1].replace(',', '.')) : 25;
  let material = findMaterial(null, normalized.includes('rigid') ? 'rigido_soplado_blanco' : normalized.includes('carton') ? 'carton compactado' : normalized.includes('vidrio') ? 'vidrio entero' : 'pet_cristal_compactado');
  const possible = state.materials.find((item) => normalized.includes(item.id.replace(/_/g, ' ')) || normalized.includes(item.nombre.toLocaleLowerCase('es').normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
  if (possible) material = possible;
  if (normalized.includes('pet') && !possible) material = materialById('pet_cristal_compactado') || material;
  let result;
  try {
    result = await calculate(material.id, kg, null);
  } catch (error) {
    showToast(error.message, true);
    return;
  }
  const response = document.createElement('div');
  response.className = 'bot-message bot-result';
  const closest = normalized.includes('boquilla') ? [
    ['Asociación Recicla Cartagena · El Bosque', '3,2 km', result.transaccion.precio_kg],
    ['Centro de Acopio Bazurto', '8,6 km', Math.round(result.transaccion.precio_kg * .96)],
    ['Punto Verde La Boquilla', '1,4 km', Math.round(result.transaccion.precio_kg * .92)],
  ] : [
    ['Centro de Acopio Bazurto', '2,1 km', result.transaccion.precio_kg],
    ['Asociación Recicla Cartagena · El Bosque', '4,8 km', Math.round(result.transaccion.precio_kg * .98)],
    ['Cooperativa Renacer del Caribe', '6,3 km', Math.round(result.transaccion.precio_kg * .94)],
  ];
  state.deliverySequence += 1;
  const code = `CTG-${state.deliverySequence}`;
  response.innerHTML = `<b>¡Buen material! ${escapeHTML(number(kg))} kg de ${escapeHTML(material.nombre)}.</b><br>Estos puntos aliados están cerca de ti:<div>${closest.map((location) => `<div class="location-row"><span class="location-pin">⌖</span><span><b>${escapeHTML(location[0])}</b><small>${escapeHTML(location[1])} · ${money(location[2])}/kg</small></span></div>`).join('')}</div><br>Ganarías <b>${number(result.puntos_verdes_generados.total_puntos)} Puntos Verdes</b> por esta entrega.<br>Presenta este código o tu carné en el centro:<br><span class="delivery-code">#${code}</span><span class="chat-time">Ahora</span>`;
  $('#chat-area').appendChild(response);
  $('#chat-area').scrollTop = $('#chat-area').scrollHeight;
  $('#member-code').textContent = String(state.deliverySequence).padStart(5, '0');
  renderQr('member-qr', code);
  state.lastDelivery = { material, kg, result, code };
  showToast(`Código de entrega ${code} listo para presentar.`);
}

function redeemReward(index) {
  const reward = REWARDS[index];
  if (!reward) return;
  if (state.walletPoints < reward.points) {
    showToast(`Te faltan ${number(reward.points - state.walletPoints)} Puntos Verdes para este canje.`, true);
    return;
  }
  state.walletPoints -= reward.points;
  renderWallet();
  showToast(`¡Canje exitoso! ${reward.name} está listo.`);
}

function openPurchase(lotId) {
  const lot = state.lots.find((item) => item.id === lotId);
  if (!lot || lot.status !== 'available') return;
  state.currentPurchase = { lot, calculation: null };
  const backdrop = $('#modal-backdrop');
  backdrop.classList.add('open');
  backdrop.setAttribute('aria-hidden', 'false');
  $('#purchase-content').innerHTML = '<div class="modal-kicker">CÁLCULO TRANSPARENTE · LEY REP</div><h2 id="modal-title">Preparando tu compra…</h2><p class="modal-subtitle">Consultando precio, aporte de impacto y trazabilidad.</p><div class="modal-loading">Un momento…</div>';
  calculate(lot.material, lot.kg, lot.price).then((result) => {
    if (state.currentPurchase?.lot.id !== lot.id) return;
    state.currentPurchase.calculation = result;
    $('#purchase-content').innerHTML = `<div class="modal-kicker">CÁLCULO TRANSPARENTE · LEY REP</div><h2 id="modal-title">Confirma tu lote circular</h2><p class="modal-subtitle">${escapeHTML(lot.name)} · ${escapeHTML(lot.org)}</p><div class="purchase-summary"><div><small>MATERIAL</small><b>${escapeHTML(lot.category)}</b></div><div><small>CANTIDAD</small><b>${number(lot.kg)} kg</b></div><div><small>ORIGEN</small><b>${escapeHTML(lot.zone)}</b></div></div><div class="fee-breakdown"><div class="fee-row"><span>Valor del material · 100% para el centro de acopio</span><strong>${money(result.subtotal_lote)}</strong></div><div class="fee-row emphasis"><span>Tasa de impacto y trazabilidad · 10%</span><strong>+ ${money(result.fee_impacto_empresa)}</strong></div><div class="fee-row"><span>↳ Fondo Puntos Verdes para recicladores · 6%</span><strong>${money(result.desglose_fee.fondo_puntos_recicladores)}</strong></div><div class="fee-row"><span>↳ Sostenibilidad de la plataforma · 4%</span><strong>${money(result.desglose_fee.ingreso_neto_plataforma)}</strong></div></div><div class="fee-total"><span>Total a pagar por la empresa</span><strong>${money(result.total_a_pagar_empresa)}</strong></div><p class="impact-explain">Esta compra genera <b>${number(result.puntos_verdes_generados.total_puntos)} Puntos Verdes</b>, estima <b>${money(result.vba_estimado_veolia.total_estimado_cop)}</b> en VBA para el reporte normativo y beneficia a ${lot.people} recicladores de oficio.</p><button class="button button-dark modal-action" id="confirm-purchase">Confirmar compra y generar certificado <span>↗</span></button><button class="modal-cancel" id="cancel-purchase">Volver al catálogo</button>`;
    $('#confirm-purchase').addEventListener('click', () => confirmPurchase(lot.id));
    $('#cancel-purchase').addEventListener('click', closeModal);
  }).catch((error) => {
    $('#purchase-content').innerHTML = `<div class="modal-kicker">NO SE PUDO CALCULAR</div><h2 id="modal-title">Revisa la conexión</h2><p class="modal-subtitle">${escapeHTML(error.message)}</p><button class="button button-outline" id="cancel-purchase">Cerrar</button>`;
    $('#cancel-purchase').addEventListener('click', closeModal);
  });
}

function confirmPurchase(lotId) {
  const purchase = state.currentPurchase;
  if (!purchase || purchase.lot.id !== lotId || !purchase.calculation) return;
  const { lot, calculation } = purchase;
  lot.status = 'sold';
  lot.points = calculation.puntos_verdes_generados.total_puntos;
  state.walletPoints += lot.points;
  renderWallet();
  renderOrganizationLots();
  renderMarket();
  updateMarketTotals();
  renderMetrics();
  const certificateId = `REP-CTG-${new Date().getFullYear()}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  $('#purchase-content').innerHTML = `<div class="certificate"><span class="certificate-seal">✓</span><div class="modal-kicker">CERTIFICADO DIGITAL · ECONOMÍA CIRCULAR</div><h2 id="modal-title">¡Compra con impacto!</h2><p class="certificate-lead">Esta operación contribuye a la gestión responsable de materiales y a la economía circular en Cartagena, Colombia.</p><span class="certificate-id">${certificateId}</span><div class="certificate-details"><div><small>MATERIAL APROVECHADO</small><b>${escapeHTML(lot.name)}</b></div><div><small>CANTIDAD CERTIFICADA</small><b>${number(lot.kg)} kg · ${(lot.kg / 1000).toFixed(3).replace('.', ',')} t</b></div><div><small>ORGANIZACIÓN ALIADA</small><b>${escapeHTML(lot.org)}</b></div><div><small>ORIGEN AUDITADO</small><b>${escapeHTML(lot.trace)}</b></div><div><small>IMPACTO SOCIAL</small><b>${lot.people} recicladores beneficiados</b></div><div><small>APORTE A PUNTOS VERDES</small><b>${number(lot.points)} puntos</b></div></div><div class="qr-card" style="width:max-content;margin:0 auto 13px"><div class="qr-pattern" id="certificate-qr"></div><span>CONSULTA DE TRAZABILIDAD · ${certificateId}</span></div><p class="certificate-note">Registro demostrativo para la gestión de economía circular y reportes de responsabilidad extendida del productor (Ley REP). El VBA se presenta como estimación informativa.</p><div class="certificate-actions"><button class="button button-dark" id="print-certificate">Imprimir / guardar PDF <span>↗</span></button><button class="button button-outline" id="done-certificate">Finalizar</button></div></div>`;
  renderQr('certificate-qr', certificateId);
  $('#print-certificate').addEventListener('click', () => window.print());
  $('#done-certificate').addEventListener('click', closeModal);
  showToast(`Compra confirmada. ${number(lot.points)} Puntos Verdes acreditados.`);
}

function closeModal() {
  $('#modal-backdrop').classList.remove('open');
  $('#modal-backdrop').setAttribute('aria-hidden', 'true');
  state.currentPurchase = null;
}

function publishLot(event) {
  event.preventDefault();
  const material = materialById($('#material-select').value);
  const kg = Number($('#quantity-input').value);
  const price = Number($('#price-input').value);
  const zone = $('#origin-select').value;
  if (!material || kg <= 0 || price <= 0 || !zone) {
    showToast('Completa material, cantidad, precio y zona para publicar.', true);
    return;
  }
  const result = state.currentCalculation || calculateLocally(material.id, kg, price);
  const id = `CTG-LOT-${String(Math.floor(240 + Math.random() * 700)).padStart(3, '0')}`;
  const codes = $('#contributors-input').value.split(',').map((code) => code.trim()).filter(Boolean);
  const lot = {
    id, material: material.id, name: material.nombre, category: material.categoria, categoryId: material.categoriaId,
    kg, zone, org: 'Asociación Recicla Cartagena · El Bosque', people: Math.max(codes.length, 1) + ($('#independent-check').checked ? 1 : 0),
    trace: zone.split(' / ')[0], price, status: 'available', created: true, points: result.puntos_verdes_generados.total_puntos,
  };
  state.lots.unshift(lot);
  renderOrganizationLots();
  renderMarket();
  updateMarketTotals();
  renderMetrics();
  $('#lot-form').reset();
  updatePriceHint();
  queueCalculation();
  showToast(`Lote ${id} publicado con pasaporte de trazabilidad.`);
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-view], [data-go], [data-view-link]');
  if (target) {
    event.preventDefault();
    setView(target.dataset.view || target.dataset.go || target.dataset.viewLink);
  }
  const buyButton = event.target.closest('[data-buy]');
  if (buyButton) openPurchase(buyButton.dataset.buy);
  const rewardButton = event.target.closest('[data-reward]');
  if (rewardButton) redeemReward(Number(rewardButton.dataset.reward));
  const quickReply = event.target.closest('[data-chat]');
  if (quickReply) answerRecycler(quickReply.dataset.chat);
});

$('#mobile-menu').addEventListener('click', () => $('.role-nav').classList.toggle('mobile-open'));
$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#chat-input');
  answerRecycler(input.value);
  input.value = '';
});
$('#scan-qr').addEventListener('click', () => {
  const newDelivery = state.lastDelivery && !state.lastDelivery.scanned;
  const bonus = newDelivery ? state.lastDelivery.result.puntos_verdes_generados.total_puntos : 250;
  state.walletPoints += bonus;
  state.activityPoints += bonus;
  if (newDelivery) {
    state.activityKg += state.lastDelivery.kg;
    state.lastDelivery.scanned = true;
  }
  renderWallet();
  renderMetrics();
  showToast(`Escaneo validado. +${number(bonus)} Puntos Verdes en tu billetera.`);
});
$('#material-select').addEventListener('change', updatePriceHint);
$('#quantity-input').addEventListener('input', queueCalculation);
$('#price-input').addEventListener('input', queueCalculation);
$('#lot-form').addEventListener('submit', publishLot);
['filter-category', 'filter-origin', 'filter-status'].forEach((id) => $(`#${id}`).addEventListener('change', renderMarket));
$('#modal-close').addEventListener('click', closeModal);
$('#modal-backdrop').addEventListener('click', (event) => { if (event.target.id === 'modal-backdrop') closeModal(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeModal(); });

loadCatalog();
