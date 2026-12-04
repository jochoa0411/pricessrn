// ── Cotización REAL — conecta con el sistema LGM (ventas-cotizaciones) ──
// A diferencia de generarPDF() (local, muestra "Solicitado vs Cobrado" y el
// desperdicio de corte — solo para uso interno), esta función crea una
// cotización real en el ERP con líneas limpias (descripción/cantidad/precio/
// total, sin detalle de scrap) y la envía por correo usando la misma
// plantilla que el resto del sistema. El navegador nunca ve el PDF: la
// entrega es el correo.
//
// El dispositivo NO necesita Tailscale: COT_API_BASE es un relay público angosto
// (Tailscale Funnel, certificado real) que solo expone las rutas que este
// cotizador necesita (crear cotización real + buscador de NIT) — el resto
// del ERP (login, datos de otras empresas) sigue privado en el servidor real.
// La API key es pública (vive en este repo) — el servidor la limita con
// rate-limit estricto; si se filtra o se abusa, se rota desde el .env del
// servidor sin tocar este archivo.
var COT_API_BASE = 'https://mac-mini-de-jose.tail2b51ca.ts.net';
var COT_API_KEY  = 'd866cc818c2333d59cc866fb254104632015258f7f7d36f8dd3b687f1c23072b';

function _emailValido(v){ return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||'').trim()); }

// ── Sesión del vendedor (login real del ERP) ───────────────────────────────
// Reemplaza el campo "Tu correo" de texto libre: la identidad de quien cotiza
// ahora viene de sus credenciales reales del sistema, verificadas por el
// servidor (POST /login emite un token acotado — solo sirve para estas rutas,
// ver middleware/cotizadorMovilAuth.js en el backend). La sesión PERMANECE
// iniciada en el teléfono: el token dura 30 días y se renueva solo al abrir la
// app si tiene más de un día. No hay cierre por inactividad; el servidor
// revalida en cada petición que la cuenta siga activa, con permiso y con la
// misma contraseña, y quien pierda el teléfono puede ser bloqueado desde el ERP
// (suspender la cuenta o cambiar la contraseña). «Cerrar sesión» sigue en el menú.
var COT_SESSION_KEY = 'cotSesion';
var SESION_RENOVAR_MS = 24 * 3600 * 1000;

// Iconos del ojo (mostrar / ocultar contraseña) — SVG en vez de emoji.
var _EYE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
var _EYE_OFF_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.7 5.1A11 11 0 0 1 12 5c6.5 0 10 7 10 7a13.4 13.4 0 0 1-1.7 2.4M6.6 6.6A13.4 13.4 0 0 0 2 12s3.5 7 10 7a11 11 0 0 0 5.4-1.4"/><path d="M3 3l18 18M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

function _cargarSesion(){
  try {
    var raw = localStorage.getItem(COT_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}
function _guardarSesion(sesion){ localStorage.setItem(COT_SESSION_KEY, JSON.stringify(sesion)); }

function _mostrarLogin(){
  setTimeout(function(){ LGM.emit('sesion:cambio'); }, 0);
  document.getElementById('loginGate').classList.remove('hidden');
  document.getElementById('appShell').classList.add('hidden');
  var passEl = document.getElementById('loginPassword');
  var toggleBtn = document.getElementById('btnTogglePass');
  if (passEl) passEl.type = 'password';
  if (toggleBtn) { toggleBtn.innerHTML = _EYE_SVG; toggleBtn.setAttribute('aria-label', 'Mostrar contraseña'); }
  _mostrarLoginForm();
}

// ── Recuperar contraseña con código (dentro de la misma tarjeta de login) ──
var _recoverIdentifier = '';

function _mostrarLoginForm(){
  document.getElementById('loginStepCreds').classList.remove('hidden');
  document.getElementById('loginStepRecover1').classList.add('hidden');
  document.getElementById('loginStepRecover2').classList.add('hidden');
}
function _mostrarRecuperarPaso1(){
  document.getElementById('loginStepCreds').classList.add('hidden');
  document.getElementById('loginStepRecover1').classList.remove('hidden');
  document.getElementById('loginStepRecover2').classList.add('hidden');
}
function _mostrarRecuperarPaso2(){
  document.getElementById('loginStepCreds').classList.add('hidden');
  document.getElementById('loginStepRecover1').classList.add('hidden');
  document.getElementById('loginStepRecover2').classList.remove('hidden');
}

async function solicitarCodigoRecuperacion(){
  var userEl = document.getElementById('recoverUsername');
  var input = (userEl.value || '').trim();
  if (!input) { toast('Ingresa tu usuario o correo', 'err'); return; }
  _recoverIdentifier = input;

  var btns = [document.getElementById('btnRecoverStep1'), document.getElementById('btnReenviarCodigo')].filter(Boolean);
  btns.forEach(function(b){ b.disabled = true; });

  try {
    var r = await fetch(COT_API_BASE + '/api/ventas/cotizaciones-publicas/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': COT_API_KEY },
      body: JSON.stringify({ username: input }),
    });
    await r.json().catch(function(){ return {}; });
    toast('Si tu cuenta puede usar el cotizador, revisa tu correo — te llegará un código.');
    _mostrarRecuperarPaso2();
  } catch (e) {
    toast('Sin conexión al sistema — revisa tu conexión a internet', 'err');
  } finally {
    btns.forEach(function(b){ b.disabled = false; });
  }
}

async function restablecerConCodigo(){
  var code = (document.getElementById('recoverCode').value || '').trim();
  var pass = (document.getElementById('recoverPassword').value || '').trim();
  var pass2 = (document.getElementById('recoverPassword2').value || '').trim();
  if (!code) { toast('Ingresa el código de recuperación', 'err'); return; }
  if (!pass || pass.length < 8) { toast('La contraseña debe tener al menos 8 caracteres', 'err'); return; }
  if (pass !== pass2) { toast('Las contraseñas no coinciden', 'err'); return; }

  var btn = document.getElementById('btnRecoverStep2');
  var textoOriginal = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Restableciendo...';

  try {
    var r = await fetch(COT_API_BASE + '/api/ventas/cotizaciones-publicas/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': COT_API_KEY },
      body: JSON.stringify({ username: _recoverIdentifier, code: code, password: pass }),
    });
    var data = await r.json().catch(function(){ return {}; });
    if (!r.ok) {
      toast(data.error || 'No se pudo restablecer la contraseña', 'err');
      return;
    }
    toast('Contraseña actualizada — ya puedes ingresar');
    document.getElementById('recoverCode').value = '';
    document.getElementById('recoverPassword').value = '';
    document.getElementById('recoverPassword2').value = '';
    document.getElementById('recoverUsername').value = '';
    _mostrarLoginForm();
  } catch (e) {
    toast('Sin conexión al sistema — revisa tu conexión a internet', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
}

function _toggleLoginPass(){
  var passEl = document.getElementById('loginPassword');
  var toggleBtn = document.getElementById('btnTogglePass');
  if (passEl.type === 'password') { passEl.type = 'text'; toggleBtn.innerHTML = _EYE_OFF_SVG; toggleBtn.setAttribute('aria-label', 'Ocultar contraseña'); }
  else { passEl.type = 'password'; toggleBtn.innerHTML = _EYE_SVG; toggleBtn.setAttribute('aria-label', 'Mostrar contraseña'); }
}
function _mostrarApp(sesion){
  setTimeout(function(){ LGM.emit('sesion:cambio'); LGM.emit('sesion:iniciada'); }, 0);
  document.getElementById('loginGate').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  var nom = (sesion.nombre || '').trim();
  document.getElementById('navUserNombre').textContent = nom;
  document.getElementById('navUserCorreo').textContent = sesion.correo || '';
  document.getElementById('navUserIni').textContent = (nom.split(/\s+/).slice(0, 2).map(function(w){ return w.charAt(0); }).join('') || '?').toUpperCase();
  renovarSesionSiHaceFalta(sesion);
  verificarAccesoFacturas();
  _cliCargarLocal();
  _renderRecientes();
  sincronizarClientes(true, true);
  setTimeout(function(){ if (!_misCot) cargarMisCotizaciones(false); }, 1500);   // precarga: el menú muestra el total y «Mis cotizaciones» abre al instante
  if (typeof syncPrecios === 'function') syncPrecios(false);
}

function _cerrarSesion(mensaje){
  localStorage.removeItem(COT_SESSION_KEY);
  _mostrarLogin();
  if (mensaje) toast(mensaje, 'err');
}
function cerrarSesionManual(){ _cerrarSesion(); }

// ── Facturas FEL (XML cargados en el PFS). Solo lectura. Visible únicamente si el servidor da permiso. ──
var _fel = { dir: '', vista: 'facturas', nit: '', lista: [], clientes: [], timer: null, reqId: 0, verPagadas: false, estado: null };
function _felMostrarNav(ok){ var n = document.getElementById('navFacturas'); if (n) n.style.display = ok ? '' : 'none'; }
async function verificarAccesoFacturas(){
  var sesion = _cargarSesion();
  if (!sesion || !sesion.token) { _felMostrarNav(false); return; }
  try { var r = await _api('/fel/acceso'); _felMostrarNav(!!(r.ok && r.data.puede)); }
  catch (e) { _felMostrarNav(false); }
}
function felBuscarDiferido(){ clearTimeout(_fel.timer); _fel.timer = setTimeout(cargarFacturasFel, 350); }
function felDireccion(d){
  _fel.dir = d;
  document.querySelectorAll('[data-fel-dir]').forEach(function(b){
    var on = b.getAttribute('data-fel-dir') === d;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  cargarFacturasFel();
}
function felCambiarVista(v){
  _fel.vista = v; _fel.nit = '';
  document.querySelectorAll('[data-fel-vista]').forEach(function(b){
    var on = b.getAttribute('data-fel-vista') === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.getElementById('felDirSeg').style.display = v === 'facturas' ? '' : 'none';
  document.getElementById('felFiltro').placeholder = v === 'facturas' ? 'Buscar por cliente, NIT, serie o número…' : 'Buscar cliente o NIT…';
  document.getElementById('felCtrls').style.display = '';
  cargarFacturasFel();
}
async function cargarFacturasFel(){
  if (_fel.vista === 'clientes') return _fel.nit ? cargarEstadoFel(_fel.nit) : cargarClientesFel();
  var el = document.getElementById('felList');
  var id = ++_fel.reqId;
  var q = (document.getElementById('felFiltro').value || '').trim();
  var qs = [];
  if (q) qs.push('q=' + encodeURIComponent(q));
  if (_fel.dir) qs.push('direccion=' + _fel.dir);
  el.innerHTML = '<p class="muted">Cargando…</p>';
  try {
    var r = await _api('/fel' + (qs.length ? '?' + qs.join('&') : ''));
    if (id !== _fel.reqId) return;   // respuesta vieja: ya se pidió otra
    if (!r.ok) { el.innerHTML = '<p class="muted">' + _esc(r.data.error || 'No se pudieron cargar las facturas') + '</p>'; return; }
    _fel.lista = r.data.documentos || [];
    renderFacturasFel(r.data.truncado);
  } catch (e) {
    if (!e.handled && id === _fel.reqId) el.innerHTML = '<p class="muted">Sin conexión al sistema — revisa tu internet y toca Actualizar.</p>';
  }
}
function renderFacturasFel(truncado){
  var el = document.getElementById('felList');
  if (!_fel.lista.length) { el.innerHTML = '<p class="mq-empty">No hay facturas con ese criterio.</p>'; return; }
  el.innerHTML = _fel.lista.map(function(d){
    var contraparte = d.direccion === 'EMITIDO' ? d.receptor_nombre : d.emisor_nombre;
    var numero = (d.serie || '') + (d.serie && d.numero ? '-' : '') + (d.numero || '') || d.uuid.slice(0, 8);
    var fecha = d.fecha_emision ? new Date(d.fecha_emision + 'T12:00:00').toLocaleDateString('es-GT', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    var anulada = d.estatus === 'ANULADO';
    return '<article class="mq-card">'
      + '<header class="mq-card-h"><div class="mq-cli"><span class="mq-folio">' + _esc(d.tipo_dte + ' ' + numero) + '</span><strong>' + _esc(contraparte || '—') + '</strong></div>'
      + '<span class="mq-tot">' + _fmtMoneda(d.total, d.moneda) + '</span></header>'
      + '<div class="mq-meta">' + _esc([fecha, d.direccion === 'EMITIDO' ? 'Emitida' : 'Recibida', anulada ? 'ANULADA' : ''].filter(Boolean).join(' · ')) + '</div>'
      + '<div class="mq-acts"><button type="button" class="mq-pill" onclick="accionFacturaPdf(' + Number(d.id) + ')">Ver / imprimir PDF</button></div>'
      + '</article>';
  }).join('') + (truncado ? '<p class="mq-empty">Hay más de 300 resultados: afina la búsqueda.</p>' : '');
}
// ── Por cliente y estado de cuenta ──
async function cargarClientesFel(){
  var el = document.getElementById('felList');
  var id = ++_fel.reqId;
  var q = (document.getElementById('felFiltro').value || '').trim();
  el.innerHTML = '<p class="muted">Cargando…</p>';
  try {
    var r = await _api('/fel/clientes' + (q ? '?q=' + encodeURIComponent(q) : ''));
    if (id !== _fel.reqId) return;
    if (!r.ok) { el.innerHTML = '<p class="muted">' + _esc(r.data.error || 'No se pudo cargar la cartera') + '</p>'; return; }
    _fel.clientes = r.data.clientes || [];
    renderClientesFel();
  } catch (e) {
    if (!e.handled && id === _fel.reqId) el.innerHTML = '<p class="muted">Sin conexión al sistema — revisa tu internet y toca Actualizar.</p>';
  }
}
function renderClientesFel(){
  var el = document.getElementById('felList');
  var C = _fel.clientes;
  if (!C.length) { el.innerHTML = '<p class="mq-empty">No hay clientes con ese criterio.</p>'; return; }
  el.innerHTML = C.map(function(c, i){
    var saldo = c.saldos.map(function(s){ return _fmtMoneda(s.saldo, s.moneda); }).join(' · ');
    return '<button type="button" class="mq-card" style="text-align:left;width:100%;cursor:pointer;font:inherit" onclick="felAbrirEstado(' + i + ')">'
      + '<header class="mq-card-h"><div class="mq-cli"><span class="mq-folio">' + _esc(c.nit || 'Sin NIT') + '</span><strong>' + _esc(c.nombre || '—') + '</strong></div></header>'
      + '<div class="mq-meta">' + c.facturas + (c.facturas === 1 ? ' factura' : ' facturas') + ' · Saldo ' + _esc(saldo) + '</div>'
      + '</button>';
  }).join('');
}
function felAbrirEstado(idx){
  var c = _fel.clientes[idx];
  if (!c) return;
  _fel.nit = c.nit;
  _fel.verPagadas = false;
  document.getElementById('felCtrls').style.display = 'none';
  cargarEstadoFel(c.nit);
}
function felVolverClientes(){
  _fel.nit = '';
  document.getElementById('felCtrls').style.display = '';
  cargarClientesFel();
}
function _felVolverBtn(){ return '<button type="button" class="mq-pill" onclick="felVolverClientes()">← Clientes</button>'; }
async function cargarEstadoFel(nit){
  var el = document.getElementById('felList');
  var id = ++_fel.reqId;
  el.innerHTML = '<p class="muted">Cargando estado de cuenta…</p>';
  try {
    var r = await _api('/fel/estado?nit=' + encodeURIComponent(nit));
    if (id !== _fel.reqId) return;
    if (!r.ok) { el.innerHTML = '<p class="muted">' + _esc(r.data.error || 'No se pudo cargar el estado de cuenta') + '</p>' + _felVolverBtn(); return; }
    renderEstadoFel(r.data);
  } catch (e) {
    if (!e.handled && id === _fel.reqId) el.innerHTML = '<p class="muted">Sin conexión al sistema — revisa tu internet y toca Actualizar.</p>' + _felVolverBtn();
  }
}
var TIPO_ABONO_LBL = { NCRE: 'Nota de crédito', NABN: 'Nota de abono', CAIS: 'CAIS', RECI: 'Recibo' };
// Fecha corta (1 ene 2027) desde 'YYYY-MM-DD'. Mediodía local para no correr el día por zona horaria.
function _fechaCorta(iso){
  if (!iso) return '—';
  return new Date(iso + 'T12:00:00').toLocaleDateString('es-GT', { day: 'numeric', month: 'short', year: 'numeric' });
}
function _hoyIso(){
  var h = new Date();
  return h.getFullYear() + '-' + String(h.getMonth() + 1).padStart(2, '0') + '-' + String(h.getDate()).padStart(2, '0');
}
// Estado de cuenta, solo lectura. Compacto: saldo y vencimiento. Las pagadas van plegadas y muestran la fecha de abono.
function renderEstadoFel(e){
  _fel.estado = e;
  var el = document.getElementById('felList');
  var pend = e.documentos.filter(function(d){ return d.saldo > 0.009; }).reverse();
  var pag = e.documentos.filter(function(d){ return d.saldo <= 0.009; }).reverse();
  var hoy = _hoyIso();
  var proximo = pend.map(function(d){ return d.vence; }).filter(Boolean).sort()[0];
  var saldo = e.saldos.filter(function(s){ return s.saldo > 0.009; }).map(function(s){ return _fmtMoneda(s.saldo, s.moneda); }).join(' · ') || _fmtMoneda(0, 'GTQ');
  var resumenTxt = pend.length
    ? pend.length + (pend.length === 1 ? ' factura' : ' facturas') + ' · próximo vencimiento ' + _fechaCorta(proximo)
    : 'Sin saldo pendiente';
  var cab = '<div style="margin-bottom:10px;display:flex;gap:8px;flex-wrap:wrap">' + _felVolverBtn()
    + '<button type="button" class="mq-pill" onclick="accionEstadoImpreso()">Imprimir estado de cuenta</button></div>'
    + '<article class="mq-card"><header class="mq-card-h"><div class="mq-cli"><span class="mq-folio">Estado de cuenta · NIT ' + _esc(e.nit) + '</span><strong>' + _esc(e.nombre || '—') + '</strong></div></header>'
    + '<div style="margin-top:10px"><small class="mq-fel-lbl">Saldo pendiente</small><div class="mq-fel-saldo">' + _esc(saldo) + '</div>'
    + '<div class="mq-meta">' + _esc(resumenTxt) + '</div></div></article>';

  function fila(d){
    var num = (d.serie || '') + (d.serie && d.numero ? '-' : '') + (d.numero || '');
    return '<span class="mq-folio">' + _esc(d.tipo_dte + ' ' + (num || '')) + '</span>';
  }
  var cuerpo = '';
  if (!e.documentos.length) cuerpo = '<p class="mq-empty">Sin facturas.</p>';
  if (pend.length) {
    cuerpo += '<h3 class="mq-fel-sec">Pendientes · ' + pend.length + '</h3>' + pend.map(function(d){
      var vencida = d.vence && d.vence < hoy;
      return '<article class="mq-card mq-fel-row">'
        + '<div class="mq-fel-top"><div>' + fila(d)
        + '<div class="mq-meta">Vence <strong>' + _esc(_fechaCorta(d.vence)) + '</strong>' + (vencida ? ' · <strong>Vencida</strong>' : '') + ' · ' + _esc(String(d.dias_credito || 30)) + ' días</div></div>'
        + '<strong class="mq-tot">' + _esc(_fmtMoneda(d.saldo, d.moneda)) + '</strong></div>'
        + '<div class="mq-acts"><button type="button" class="mq-pill" onclick="accionFacturaPdf(' + Number(d.id) + ')">Ver PDF</button></div></article>';
    }).join('');
  } else if (e.documentos.length) {
    cuerpo += '<p class="mq-empty">No tiene saldo pendiente.</p>';
  }
  // Notas de crédito, notas de abono, CAIS y recibos: no son facturas, abonan al saldo.
  var notas = e.abonos || [];
  if (pag.length || notas.length) {
    var n = pag.length + notas.length;
    cuerpo += '<button type="button" class="mq-fel-toggle" aria-expanded="' + (_fel.verPagadas ? 'true' : 'false') + '" onclick="felTogglePagadas()">'
      + (_fel.verPagadas ? 'Ocultar pagadas y notas' : 'Ver pagadas y notas · ' + n) + '</button>';
    if (_fel.verPagadas) {
      cuerpo += pag.map(function(d){
        return '<article class="mq-card mq-fel-row">'
          + '<div class="mq-fel-top"><div>' + fila(d)
          + '<div class="mq-meta">Abono <strong>' + _esc(_fechaCorta(d.fecha_abono)) + '</strong> · ' + _esc(_fmtMoneda(d.cobrado, d.moneda)) + '</div></div>'
          + '<button type="button" class="mq-fel-linkbtn" onclick="accionFacturaPdf(' + Number(d.id) + ')">PDF</button></div></article>';
      }).join('');
      if (notas.length) {
        cuerpo += '<h3 class="mq-fel-sec">Notas y abonos · ' + notas.length + '</h3>' + notas.map(function(a){
          var tipo = TIPO_ABONO_LBL[a.tipo_dte] || a.tipo_dte;
          var num = (a.serie || '') + (a.serie && a.numero ? '-' : '') + (a.numero || '');
          var ap = (a.aplicaciones || [])[0];
          var fac = ap ? (e.documentos || []).filter(function(d){ return d.id === ap.factura_id; })[0] : null;
          var destino = fac ? 'Aplicada a ' + fac.tipo_dte + ' ' + ((fac.serie || '') + (fac.serie && fac.numero ? '-' : '') + (fac.numero || ''))
            : 'Sin aplicar (a cuenta)';
          return '<article class="mq-card mq-fel-row">'
            + '<div class="mq-fel-top"><div><span class="mq-folio">' + _esc(tipo + (num ? ' ' + num : '')) + '</span>'
            + '<div class="mq-meta">' + _esc(_fechaCorta(a.fecha)) + ' · ' + _esc(destino) + '</div></div>'
            + '<strong class="mq-tot">' + _esc(_fmtMoneda(a.monto, a.moneda)) + '</strong></div></article>';
        }).join('');
      }
    }
  }
  el.innerHTML = cab + cuerpo;
}
function felTogglePagadas(){
  _fel.verPagadas = !_fel.verPagadas;
  if (_fel.estado) renderEstadoFel(_fel.estado);
}

// La ventana se abre dentro del toque (antes del await) para que el navegador no la bloquee.
// El PDF se imprime desde el visor del teléfono (botón de imprimir o compartir).
// Estado de cuenta imprimible (HTML) en una pestaña nueva, con enlace firmado de 10 min
async function accionEstadoImpreso(){
  var nit = _fel.estado && _fel.estado.nit;
  if (!nit) return;
  toast('Preparando estado de cuenta…');
  var w = window.open('', '_blank');
  try {
    var r = await _api('/fel/estado/imprimir-link?nit=' + encodeURIComponent(nit), { method: 'POST' });
    if (!r.ok) { if (w) w.close(); toast(r.data.error || 'No se pudo preparar el estado de cuenta', 'err'); return; }
    var url = COT_API_BASE + '/api/ventas/cotizaciones-publicas/fel-estado/' + r.data.token;
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) {
    if (w) w.close();
    if (!e.handled) toast('Sin conexión al sistema', 'err');
  }
}
async function accionFacturaPdf(id){
  toast('Preparando PDF…');
  var w = window.open('', '_blank');
  try {
    var r = await _api('/fel/' + id + '/pdf-link', { method: 'POST' });
    if (!r.ok) { if (w) w.close(); toast(r.data.error || 'No se pudo preparar el PDF', 'err'); return; }
    var url = COT_API_BASE + '/api/ventas/cotizaciones-publicas/fel-pdf/' + r.data.token + '/' + encodeURIComponent(r.data.archivo);
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) {
    if (w) w.close();
    if (!e.handled) toast('Sin conexión al sistema', 'err');
  }
}

// Renueva el token (otros 30 días) si el actual se emitió hace más de un día. Silencioso: si falla por red
// se sigue con el token actual; si el servidor lo rechaza (401), _api cierra la sesión.
async function renovarSesionSiHaceFalta(sesion){
  if (Date.now() - (sesion.emitida || 0) < SESION_RENOVAR_MS) return;
  try {
    var r = await _api('/renovar', { method: 'POST' });
    if (r.ok && r.data.token) _guardarSesion({ token: r.data.token, nombre: r.data.nombre, correo: r.data.correo, emitida: Date.now() });
  } catch (e) { /* sin red: se conserva la sesión actual */ }
}

async function iniciarSesionCotizador(){
  var userEl = document.getElementById('loginUsername');
  var passEl = document.getElementById('loginPassword');
  var username = (userEl.value || '').trim();
  var password = (passEl.value || '').trim();
  if (!username || !password) { toast('Ingresa usuario y contraseña', 'err'); return; }

  var btn = document.getElementById('btnLogin');
  var textoOriginal = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Ingresando...';

  try {
    var r = await fetch(COT_API_BASE + '/api/ventas/cotizaciones-publicas/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': COT_API_KEY },
      body: JSON.stringify({ username: username, password: password }),
    });
    var data = await r.json().catch(function(){ return {}; });
    if (!r.ok) {
      toast(data.error || 'No se pudo iniciar sesión', 'err');
      return;
    }
    var sesion = { token: data.token, nombre: data.nombre, correo: data.correo, emitida: Date.now() };
    _guardarSesion(sesion);
    // Pide al navegador que no borre los datos del sitio (sesión incluida) cuando falte espacio
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    passEl.value = '';
    _mostrarApp(sesion);
  } catch (e) {
    toast('Sin conexión al sistema — revisa tu conexión a internet', 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
}

// ── Iconos SVG (trazo, sin emojis) ─────────────────────────────────────────
var _IC = {
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  print: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5"/><path d="M12 15V3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  sold: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  more: '<circle cx="12" cy="5" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="12" cy="19" r="1.7"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  warn: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4M12 17h.01"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h4"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  fabric: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  bulb: '<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.3h6c0-1 .4-1.8 1-2.3A7 7 0 0 0 12 2Z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
};
function _ic(name, size){
  var st = size ? ' style="width:' + size + 'px;height:' + size + 'px"' : '';
  return '<span class="ic' + (name === 'more' ? ' f' : '') + '"' + st + '><svg viewBox="0 0 24 24"' + (size ? ' width="' + size + '" height="' + size + '"' : '') + '>' + (_IC[name] || '') + '</svg></span>';
}
function _hidratarIconos(){
  document.querySelectorAll('[data-ic]').forEach(function(el){
    if (el.dataset.done) return;
    el.outerHTML = _ic(el.dataset.ic);
  });
}
document.addEventListener('DOMContentLoaded', _hidratarIconos);

// ── Utilidades ─────────────────────────────────────────────────────────────
function _esc(v){
  return String(v == null ? '' : v).replace(/[&<>"']/g, function(c){
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function _fmtMoneda(n, moneda){
  var v = Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === 'USD' ? '$' + v + ' USD' : 'Q' + v;
}

// Llamada autenticada al relay. Cierra la sesión sola si el servidor responde 401.
// fetch con tiempo límite: en redes móviles una petición puede quedarse colgada sin fallar nunca y dejar la
// pantalla en «Cargando…». Al vencer lanza un error con .timeout = true.
function _fetchTO(url, init, ms){
  var ctl = new AbortController();
  var t = setTimeout(function(){ ctl.abort(); }, ms || 15000);
  init = Object.assign({}, init, { signal: ctl.signal });
  return fetch(url, init).catch(function(e){
    if (e && e.name === 'AbortError') { var te = new Error('Tiempo de espera agotado'); te.timeout = true; throw te; }
    throw e;
  }).finally(function(){ clearTimeout(t); });
}
function _esperar(ms){ return new Promise(function(res){ setTimeout(res, ms); }); }

// Llamada autenticada al relay. Cierra la sesión sola si el servidor responde 401.
//  - Tiempo límite: 15 s en lecturas, 45 s en escrituras (crear/enviar generan PDF y correo).
//  - Lecturas (GET): se reintenta UNA vez si falla la red, vence el tiempo o el servidor responde 502/503/504;
//    dos pedidos iguales al mismo tiempo comparten la misma petición. Las escrituras nunca se reintentan solas
//    (evitaría duplicar cotizaciones).
var _apiEnVuelo = {};
async function _api(path, opts){
  var sesion = _cargarSesion();
  if (!sesion || !sesion.token) { _mostrarLogin(); var e0 = new Error('sin sesión'); e0.handled = true; throw e0; }
  opts = opts || {};
  var metodo = opts.method || 'GET';
  var esGet = metodo === 'GET';
  if (esGet && _apiEnVuelo[path]) return _apiEnVuelo[path];

  var headers = { 'X-Api-Key': COT_API_KEY, 'Authorization': 'Bearer ' + sesion.token };
  if (opts.body) headers['Content-Type'] = 'application/json';
  var init = { method: metodo, headers: headers, body: opts.body ? JSON.stringify(opts.body) : undefined };
  var url = COT_API_BASE + '/api/ventas/cotizaciones-publicas' + path;
  var ms = esGet ? 15000 : 45000;

  var tarea = (async function(){
    var r, intento = 0;
    for (;;) {
      try {
        r = await _fetchTO(url, init, ms);
        if (esGet && intento === 0 && (r.status === 502 || r.status === 503 || r.status === 504)) { intento++; await _esperar(700); continue; }
        break;
      } catch (e) {
        if (esGet && intento === 0) { intento++; await _esperar(700); continue; }
        throw e;
      }
    }
    var data = await r.json().catch(function(){ return {}; });
    if (r.status === 401) {
      _cerrarSesion('Tu sesión expiró — inicia sesión de nuevo. Lo que tenías en pantalla no se perdió.');
      var e1 = new Error('401'); e1.handled = true; throw e1;
    }
    if (r.status === 429 && !data.error) data.error = 'Demasiadas solicitudes seguidas. Espera un momento e intenta de nuevo.';
    return { ok: r.ok, status: r.status, data: data };
  })();
  if (esGet) { _apiEnVuelo[path] = tarea; tarea.then(function(){ delete _apiEnVuelo[path]; }, function(){ delete _apiEnVuelo[path]; }); }
  return tarea;
}

// ── Memoria local: últimos clientes y últimos datos de entrega/pago usados ──
// Se guarda por vendedor (correo de la sesión) para que en un celular compartido
// no se mezclen. Es solo comodidad: si el navegador la borra, nada se rompe.
function _lsKey(base){ var s = _cargarSesion(); return base + ':' + ((s && s.correo) || 'anon'); }
function _lsGet(base, def){
  try { var v = JSON.parse(localStorage.getItem(_lsKey(base))); return v == null ? def : v; } catch (e) { return def; }
}
function _lsSet(base, val){ try { localStorage.setItem(_lsKey(base), JSON.stringify(val)); } catch (e) {} }

var _CAMPOS_TERMINOS = { forma_entrega: 'merFormaEntrega', lugar_entrega: 'merLugarEntrega', tiempo_entrega: 'merTiempoEntrega', forma_pago: 'merFormaPago' };

// La barra de «recientes» es solo para clientes que ya están en el catálogo: los nuevos se guardan en la BD
// al enviar la cotización y de ahí en adelante se buscan en el catálogo, no se acumulan aquí.
function _olvidarReciente(nombre){
  var n = String(nombre || '').toLowerCase();
  _lsSet('cotClientesRecientes', _lsGet('cotClientesRecientes', []).filter(function(x){ return x.nombre.toLowerCase() !== n; }));
}
function _recordarCliente(c){
  if (!c || !c.nombre) return;
  if (!c.codigo && _cliCache && !_filaCatalogo(c.nombre, c.nit)) { _olvidarReciente(c.nombre); return; }
  var list = _lsGet('cotClientesRecientes', []).filter(function(x){ return x.nombre.toLowerCase() !== c.nombre.toLowerCase(); });
  list.unshift({ nombre: c.nombre, nit: c.nit || '', correo: c.correo || '', codigo: c.codigo || null, ts: Date.now() });
  _lsSet('cotClientesRecientes', list.slice(0, 12));
}
// Destino de la cotización: false = solo mi correo · 'apr' = pedir aprobación a un revisor · true = enviar al cliente ahora
var _destino = false, _revisores = null, _revisorId = null, _esRevisor = true, _revisorDefecto = null, _revisorAuto = false;   // _revisorAuto: lo eligió el sistema (por defecto), no la persona
function _cargarRevisores(){
  if (_revisores) return Promise.resolve(_revisores);
  return _api('/autorizadores').then(function(r){
    var todos = (r.ok && Array.isArray(r.data)) ? r.data : [];
    _esRevisor = todos.some(function(u){ return u.yo; });             // quien NO autoriza tiene la revisión obligatoria
    var def = todos.filter(function(u){ return u.por_defecto && !u.yo; })[0];
    _revisorDefecto = def ? def.id : null;
    _revisores = todos.filter(function(u){ return !u.yo; });
    return _revisores;
  }).catch(function(){ _revisores = []; return _revisores; });
}
function _obligatoria(){ return _revisores !== null && !_esRevisor && _revisores.length > 0; }
function setDestinoEnvio(v){
  if (v !== 'apr' && !_obligatoria()) { _revisorId = null; _revisorAuto = false; }      // «Solo a mi correo» / «al cliente»: no queda ningún revisor elegido
  _destino = v;
  document.getElementById('merEnviarCliente').checked = v === true;
  if (v === 'apr') _cargarRevisores().then(function(rs){ if (!_revisorId && rs.length === 1) { _revisorId = rs[0].id; _revisorAuto = true; } if (!_revisorId && _revisorDefecto) { _revisorId = _revisorDefecto; _revisorAuto = true; } pintarRevisores(); actualizarAvisoEnvio(); });
  actualizarAvisoEnvio();
}
function pintarRevisores(){
  var box = document.getElementById('merAprSel'); if (!box) return;
  var rs = _revisores || [];
  box.hidden = _destino !== 'apr';
  box.innerHTML = rs.map(function(u){
    return '<button type="button" class="sug-chip' + (Number(_revisorId) === Number(u.id) ? ' on' : '') + '" onclick="elegirRevisor(' + u.id + ')">' + _esc(u.nombre) + '</button>';
  }).join('') || '<small>No hay revisores disponibles.</small>';
}
function elegirRevisor(id){
  if (_destino === 'apr' && Number(_revisorId) === Number(id) && !_revisorAuto && !_obligatoria()) { setDestinoEnvio(false); return; }   // segundo toque (elegido por la persona): se desmarca
  _revisorAuto = false; _revisorId = id; _destino = 'apr'; document.getElementById('merEnviarCliente').checked = false;
  pintarRevisores(); actualizarAvisoEnvio();
}
function _nombreRevisor(){ var u = (_revisores || []).filter(function(x){ return Number(x.id) === Number(_revisorId); })[0]; return u ? u.nombre : ''; }
function actualizarAvisoEnvio(){
  var t = document.getElementById('merEnvioTxt'), on = _destino === true;
  var mi = document.getElementById('destMi'), cli = document.getElementById('destCli'), apr = document.getElementById('destApr');
  if (mi && cli) { mi.classList.toggle('on', _destino === false); cli.classList.toggle('on', on); mi.setAttribute('aria-checked', _destino === false ? 'true' : 'false'); cli.setAttribute('aria-checked', on ? 'true' : 'false'); }
  if (apr) { apr.classList.toggle('on', _destino === 'apr'); apr.setAttribute('aria-checked', _destino === 'apr' ? 'true' : 'false'); apr.hidden = !!(_revisores && !_revisores.length); }
  // Revisión obligatoria (quien no autoriza): solo existe «enviar a revisión»; nada sale al cliente hasta que la autoricen
  var obl = _obligatoria();
  if (mi) mi.hidden = obl; if (cli) cli.hidden = obl;
  var ob = document.getElementById('destOblig'); if (ob) ob.hidden = !obl;
  var correo = ((document.getElementById('merClienteCorreo') || {}).value || '').trim();
  if (t) t.textContent = on
    ? 'Se enviará a ' + (correo || 'el correo del contacto') + ' al tocar el botón verde. No se puede deshacer.'
    : 'El cliente la recibe por correo al instante.';
  var tt = document.getElementById('destAprT'); if (tt) tt.textContent = obl ? 'Enviar a revisión' : 'Pedir aprobación';
  var ta = document.getElementById('destAprTxt');
  if (ta && obl) ta.textContent = _nombreRevisor() ? 'La revisa y autoriza ' + _nombreRevisor() + '. Cuando la autorice te avisamos y ya podrás enviarla al cliente.' : 'Elige quién la revisa.';
  else if (ta) ta.textContent = _destino === 'apr' ? (_nombreRevisor() ? 'Se la mandamos a ' + _nombreRevisor() + ' con el PDF. Cuando la apruebe te avisamos.' : 'Elige quién la revisa.') : 'Rudy o José revisan los costos y la aprueban antes de enviarla.';
  pintarRevisores();
  if (document.getElementById('merResumen')) _renderResumenEnvio();
}
function _recordarTerminos(t){
  var cur = _lsGet('cotTerminos', {});
  Object.keys(_CAMPOS_TERMINOS).forEach(function(k){
    var v = String((t && t[k]) || '').trim();
    if (!v) return;
    var arr = (cur[k] || []).filter(function(x){ return x.toLowerCase() !== v.toLowerCase(); });
    arr.unshift(v);
    cur[k] = arr.slice(0, 8);
  });
  _lsSet('cotTerminos', cur);
}

// ── Cliente: recientes + búsqueda en los clientes de la empresa del vendedor ──
var _clienteSel = null;   // { codigo, nombre, nit, correo } del cliente elegido de la lista
var _sugItems = [];

function _depurarRecientes(){
  if (!_cliCache) return;
  var lista = _lsGet('cotClientesRecientes', []);
  var buenos = lista.filter(function(x){ return x.codigo || _filaCatalogo(x.nombre, x.nit); });
  if (buenos.length !== lista.length) _lsSet('cotClientesRecientes', buenos);
}
function _renderRecientes(){
  _depurarRecientes();
  var box = document.getElementById('cliRecientes');
  if (!box) return;
  var rec = _lsGet('cotClientesRecientes', []).slice(0, 5);
  box.innerHTML = rec.length
    ? rec.map(function(c, i){ return '<button type="button" class="chip" onclick="elegirReciente(' + i + ')">' + _ic('clock', 13) + ' ' + _esc(c.nombre) + '</button>'; }).join('')
    : '';
}
function elegirReciente(i){
  var c = _lsGet('cotClientesRecientes', [])[i];
  if (c) _aplicarCliente(c);
}
function _aplicarCliente(c){
  _clienteSel = { codigo: c.codigo || null, nombre: c.nombre, nit: c.nit || '', correo: c.correo || c.email || '' };
  document.getElementById('cotCliente').value = c.nombre;
  document.getElementById('cotNit').value = c.nit || 'CF';
  document.getElementById('cliSug').classList.add('hidden');
  _actualizarGuardarClienteCard();
  if (window.autoListaCliente) autoListaCliente();
  toast('Cliente: ' + c.nombre);
}

// ── Catálogo de clientes en caché local ──────────────────────────────────────
// Se descarga completo UNA vez (y se refresca como máximo cada 12 h, o a mano) y la
// búsqueda corre en el teléfono: cero consultas por tecla. El servidor responde
// {unchanged:true} si el hash no cambió, así que refrescar casi no cuesta datos.
var CLI_TTL_MS = 12 * 3600 * 1000;
var _cliCache = null;      // { ts, hash, lista: [[codigo, nombre, nit, email], ...] }
var _cliIdx = [];          // textos normalizados, paralelos a _cliCache.lista
var _cliSyncing = false;

function _norm(t){ return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function _cliIndexar(){
  _cliIdx = _cliCache ? _cliCache.lista.map(function(c){ return _norm(c[1] + ' ' + c[2] + ' ' + c[0]); }) : [];
}
function _cliCargarLocal(){
  _cliCache = _lsGet('cotClientesCache', null);
  if (_cliCache && !Array.isArray(_cliCache.lista)) _cliCache = null;
  _cliIndexar();
}
// `forzar`: ignora el TTL (el servidor responde «sin cambios» si el catálogo es el mismo, así que es barato).
// `silencioso`: sin avisos. Al abrir la app se revisa siempre: así un permiso recién otorgado (p. ej. crear
// clientes) o clientes nuevos aparecen sin esperar las 12 h del TTL.
var _ultimaSyncClientes = 0;
async function sincronizarClientes(forzar, silencioso){
  if (_cliSyncing) return;
  if (!_cliCache) _cliCargarLocal();
  if (!forzar && _cliCache && _cliCache.puede_crear !== undefined && Date.now() - _cliCache.ts < CLI_TTL_MS) return;
  if (silencioso && Date.now() - _ultimaSyncClientes < 60 * 1000) return;
  _ultimaSyncClientes = Date.now();
  _cliSyncing = true;
  try {
    var r = await _api('/clientes/todos' + (_cliCache && _cliCache.hash ? '?hash=' + _cliCache.hash : ''));
    if (!r.ok) { if (forzar) toast(r.data.error || 'No se pudo actualizar los clientes', 'err'); return; }
    if (r.data.unchanged && _cliCache) { _cliCache.ts = Date.now(); _cliCache.puede_crear = !!r.data.puede_crear; }
    else { _cliCache = { ts: Date.now(), hash: r.data.hash, lista: r.data.clientes || [], puede_crear: !!r.data.puede_crear }; _cliIndexar(); }
    _lsSet('cotClientesCache', _cliCache);
    if (forzar && !silencioso) toast('Clientes actualizados (' + _cliCache.lista.length + ')');
  } catch (e) {
    if (forzar && !silencioso && !e.handled) toast('Sin conexión — se usa la lista guardada en el teléfono', 'err');
  } finally {
    _cliSyncing = false;
    var el = document.getElementById('cotCliente');
    if (el && document.activeElement === el) buscarClientes(); else _actualizarGuardarClienteCard();
  }
}
function forzarSyncClientes(ev){
  if (ev) ev.stopPropagation();
  sincronizarClientes(true);
}

function _buscarLocal(q){
  var toks = _norm(q).split(/\s+/).filter(Boolean);
  if (!toks.length || !_cliCache) return [];
  var ini = [], resto = [];
  for (var i = 0; i < _cliIdx.length && ini.length + resto.length < 120; i++) {
    var h = _cliIdx[i];
    if (toks.every(function(t){ return h.indexOf(t) >= 0; })) (h.indexOf(toks[0]) === 0 ? ini : resto).push(_cliCache.lista[i]);
  }
  return ini.concat(resto).slice(0, 40);
}
function _haceCuantoCorto(ts){
  var m = Math.floor((Date.now() - ts) / 60000);
  if (m < 2) return 'ahora'; if (m < 60) return m + ' min'; var h = Math.floor(m / 60);
  return h < 24 ? h + ' h' : Math.floor(h / 24) + ' d';
}

function _pintarSug(rec, srv){
  var box = document.getElementById('cliSug');
  var vistos = {};
  _sugItems = [];
  rec.forEach(function(c){ vistos[c.nombre.toLowerCase()] = 1; _sugItems.push({ c: c, rec: true }); });
  (srv || []).forEach(function(c){
    if (vistos[String(c[1]).toLowerCase()]) return;
    _sugItems.push({ c: { codigo: c[0] || null, nombre: c[1], nit: c[2] || '', correo: c[3] || '' }, rec: false });
  });
  var html = _sugItems.map(function(it, i){
    var c = it.c;
    return '<div class="sug-item" onclick="elegirSug(' + i + ')"><span class="sug-tag' + (it.rec ? ' rec' : '') + '">' + (it.rec ? 'Reciente' : 'Cliente') + '</span>'
      + '<strong>' + _esc(c.nombre) + '</strong><small>' + (c.nit ? 'NIT ' + _esc(c.nit) : 'Sin NIT') + (c.correo ? ' · ' + _esc(c.correo) : '') + '</small></div>';
  }).join('');
  if (_sugItems.length >= 80 && !document.getElementById('cotCliente').value.trim()) html += '<div class="sug-vacio">Mostrando los primeros 80 — escribe para filtrar el resto.</div>';
  if (!_sugItems.length) html += '<div class="sug-vacio">' + (_cliCache ? 'Sin coincidencias — se usará el nombre que escribas.' : (_cliSyncing ? 'Descargando catálogo de clientes…' : 'Catálogo aún no descargado. Toca Actualizar con internet.')) + '</div>';
  html += '<div class="cli-pie"><span>' + (_cliCache ? _cliCache.lista.length + ' clientes guardados · act. hace ' + _haceCuantoCorto(_cliCache.ts) : 'Sin catálogo local') + '</span>'
    + '<button type="button" onclick="forzarSyncClientes(event)">' + _ic('refresh', 14) + ' ' + (_cliSyncing ? 'Actualizando…' : 'Actualizar') + '</button></div>';
  box.innerHTML = html;
  box.classList.remove('hidden');
}
function elegirSug(i){ if (_sugItems[i]) _aplicarCliente(_sugItems[i].c); }

function buscarClientes(){
  var el = document.getElementById('cotCliente');
  var q = el.value.trim();
  if (_clienteSel && q !== _clienteSel.nombre) _clienteSel = null;
  _actualizarGuardarClienteCard();
  if (!_cliCache) _cliCargarLocal();
  var nq = _norm(q);
  var rec = _lsGet('cotClientesRecientes', []).filter(function(x){
    return !nq || _norm(x.nombre + ' ' + x.nit).indexOf(nq) >= 0;
  }).slice(0, 4);
  // Sin texto: se despliega el catálogo completo (A-Z) para explorarlo; con texto, se filtra.
  var lista = q ? _buscarLocal(q) : (_cliCache ? _cliCache.lista.slice(0, 80) : []);
  _pintarSug(rec, lista);
}
function alternarListaClientes(ev){
  // Botón "Buscar": siempre muestra la lista (filtrada por lo escrito); tocar fuera la cierra.
  if (ev) ev.stopPropagation();
  buscarClientes();
}
document.addEventListener('click', function(ev){
  if (!ev.target.closest || ev.target.closest('#cotCliente') || ev.target.closest('#cliSug') || ev.target.closest('#btnBuscarCliente')) return;
  var box = document.getElementById('cliSug');
  if (box) box.classList.add('hidden');
});

function _esCF(v){ return /^c\s*[\/.\-]?\s*f\.?$/i.test(String(v || '').trim()); }
function _nitONormal(v){ v = String(v || '').trim(); return !v || _esCF(v) ? 'CF' : v; }

// ── Buscador de NIT (SAT/Digifact) — igual al del sistema web ──
async function consultarNit(){
  var nitEl = document.getElementById('cotNit');
  var nit = (nitEl.value || '').trim();
  // Sin NIT (o ya "CF"): consumidor final. No se consulta a la SAT y se conserva el nombre tecleado.
  if (!nit || _esCF(nit)) {
    nitEl.value = 'CF';
    _actualizarGuardarClienteCard();
    toast(document.getElementById('cotCliente').value.trim() ? 'Consumidor final (CF) — se conserva el nombre' : 'Consumidor final (CF) — escribe el nombre del cliente');
    if (!document.getElementById('cotCliente').value.trim()) { if (window.expandirCliente) expandirCliente(); document.getElementById('cotCliente').focus(); }
    return;
  }

  // ¿Ese NIT ya está en tus clientes? Se usa el cliente guardado, con sus datos, sin ir a la SAT.
  if (!_cliCache) _cliCargarLocal();
  var enCat = _cliCache && _cliCache.lista.filter(function(c){ return String(c[2] || '').trim().toUpperCase() === nit.toUpperCase(); })[0];
  if (enCat) {
    _aplicarCliente({ codigo: enCat[0], nombre: enCat[1], nit: enCat[2], correo: enCat[3] });
    return;
  }

  var btn = document.getElementById('btnConsultarNit');
  btn.disabled = true;
  btn.classList.add('cargando');

  try {
    var r = await _fetchTO(COT_API_BASE + '/api/util/nit/' + encodeURIComponent(nit), {
      headers: { 'X-Api-Key': COT_API_KEY },
    }, 15000);
    var data = await r.json().catch(function(){ return {}; });
    if (!r.ok) {
      toast(r.status === 404 ? 'NIT no encontrado en el registro de la SAT' : (data.error || 'No se pudo consultar el NIT'), 'err');
      return;
    }
    document.getElementById('cotCliente').value = data.nombre || '';
    _clienteSel = null;
    toast('NIT encontrado: ' + data.nombre);
  } catch (e) {
    toast('Sin conexión al sistema — revisa tu conexión a internet', 'err');
  } finally {
    btn.disabled = false;
    btn.classList.remove('cargando');
    _actualizarGuardarClienteCard();
  }
}

// Medida pedida (la que tecleó el vendedor, no la redondeada a 6 ft que se usa para el precio): «14.80 m x 20.00 m»
function _medidaTelaTxt(item){
  var anchoLabel = item.ua === 'm' ? item.aSolM.toFixed(2) + 'm' : item.aSolFt.toFixed(1) + 'ft';
  var largoLabel = item.ul === 'm' ? item.lM.toFixed(2) + 'm' : item.lFt.toFixed(1) + 'ft';
  return anchoLabel.replace(/(\d)(ft|m)$/, '$1 $2') + ' x ' + largoLabel.replace(/(\d)(ft|m)$/, '$1 $2');
}
// Texto que se arma solo para la línea (el vendedor puede reemplazarlo: item.descripcionManual)
function descripcionAutomatica(item){
  return item.tipo === 'tela' ? tlDescripcionLinea(item, _medidaTelaTxt(item)) : tlDescripcionSaco(item);
}
function _construirItemsCotizacionReal(){
  var hasSaco = CARRITO.some(function(i){ return i.tipo === 'saco'; });
  var telas = CARRITO.filter(function(i){ return i.tipo === 'tela'; });
  var telasSinTC = telas.filter(function(i){ return !i.tc; });
  var telasConTC = telas.filter(function(i){ return !!i.tc; });

  var ext = !!(window.EXT && EXT.on), tcExt = ext && window.extTc ? extTc() : 0;     // cliente del exterior: todo en US$, sin IVA
  var moneda;
  if (ext) {
    if (!CARRITO.length) return { error: 'El presupuesto está vacío.' };
    if (hasSaco && !(tcExt > 0)) return { error: 'Cliente del exterior: escribe el tipo de cambio para convertir los sacos a dólares (toca «Exterior» arriba).' };
    moneda = 'USD';
  } else if (hasSaco) {
    if (telasSinTC.length > 0) {
      return { error: 'Ingresa el Tipo de Cambio (TC) en estos ítems de tela para poder cotizar junto con los sacos (todo debe quedar en Quetzales): '
        + telasSinTC.map(function(i){ return i.nombre; }).join(', ') };
    }
    moneda = 'GTQ';
  } else if (telas.length > 0) {
    if (telasSinTC.length > 0 && telasConTC.length > 0) {
      return { error: 'Todos los ítems de tela deben usar la misma moneda: ingresa el Tipo de Cambio en todos, o en ninguno.' };
    }
    moneda = telasSinTC.length > 0 ? 'USD' : 'GTQ';
  } else {
    return { error: 'El presupuesto está vacío.' };
  }

  var items = CARRITO.map(function(item){
    if (item.tipo === 'tela') {
      // Medida SOLICITADA (la que el vendedor tecleó), no la redondeada a múltiplo de
      // 6ft que se usa internamente para calcular precio — eso es lo que no debe ver
      // el cliente; la medida pedida sí, porque es literalmente lo que va a recibir.
      var medida = _medidaTelaTxt(item);
      var modoLabel = item.modo === 'master' ? 'Master' : 'Confeccionado';
      var precioSqft = moneda === 'GTQ' ? (item.p * item.tc) : item.p;

      // Se venden PRODUCTOS FINALES, no tela: toda pieza (Rollo Master o Confeccionado) se cotiza por UNIDAD,
      // nunca por pie²; el precio unitario es el total de UNA pieza de esa medida.
      return {
        descripcion: tlDescripcionLinea(item, medida),
        unidad: 'UNIDAD',
        cantidad: item.cant,
        precio_unitario: item.arCorte * precioSqft,
      };
    }
    return {
      descripcion: tlDescripcionSaco(item),
      unidad: 'UNIDAD',
      cantidad: item.cantidad,
      precio_unitario: ext ? Math.round(item.precioUnit / tcExt * 10000) / 10000 : item.precioUnit,     // exterior: Q → US$ al tipo de cambio elegido
    };
  });

  // Texto personalizado por el vendedor: reemplaza solo la descripción; medidas, precios y cálculo siguen siendo los ingresados
  items.forEach(function(it, idx){ var c = CARRITO[idx]; if (c && c.descripcionManual) it.descripcion = c.descripcionManual; });

  var total = items.reduce(function(s, it){ return s + it.cantidad * it.precio_unitario; }, 0);
  return { moneda: moneda, items: items, total: total };
}

// ── Precios: aviso de actualización + ítems del presupuesto armados con precios anteriores ──
function cerrarModalPrecios(){ document.getElementById('modalPrecios').classList.add('hidden'); }

// Precio unitario que el catálogo vigente daría hoy a un ítem del presupuesto (null si no aplica:
// precio manual, o el producto ya no está en la lista).
function _precioVigenteItem(item){
  if (item.precioManual) return null;
  var r = (item.recargo || 0) / 100;
  if (item.tipo === 'tela') {
    var t = TELAS.find(function(x){ return x.id === item.telaId; });
    return t ? (item.modo === 'master' ? t.pm : t.pc) * (1 + r) : null;
  }
  var s = SACOS.find(function(x){ return x.id === item.sacoId; });
  if (!s) return null;
  var pt = precioTierSaco(s, item.tier || 'A', item.listaId);
  return pt == null ? null : pt * (1 + r);
}
function _itemsPreciosAnteriores(){
  return CARRITO.filter(function(i){
    var v = _precioVigenteItem(i);
    var actual = i.tipo === 'tela' ? i.p : i.precioUnit;
    return v !== null && Math.abs(v - actual) > 1e-9;
  });
}
function _actualizarPreciosCarrito(){
  var n = 0;
  CARRITO.forEach(function(i){
    var v = _precioVigenteItem(i);
    if (v === null) return;
    if (i.tipo === 'tela') {
      if (Math.abs(v - i.p) < 1e-9) return;
      i.p = v; i.tu = i.ar * v; i.totalQ = i.tc ? i.tu * i.tc : null; n++;
    } else {
      if (Math.abs(v - i.precioUnit) < 1e-9) return;
      i.precioUnit = v; i.totalQ = i.cantidad * v; n++;
    }
  });
  saveCarrito(); renderCarrito();
  return n;
}
function _actualizarPreciosYRevisar(){
  var n = _actualizarPreciosCarrito();
  toast(n + (n === 1 ? ' ítem actualizado' : ' ítems actualizados') + ' a los precios vigentes');
  if (!document.getElementById('modalEnviarReal').classList.contains('hidden')) _renderResumenEnvio();
  cerrarModalPrecios();
}

// Reemplaza al alert() nativo: lista legible de lo que cambió y, si el presupuesto tiene ítems
// calculados con precios anteriores, ofrece actualizarlos.
function _mostrarCambiosPrecios(version, cambios){
  document.getElementById('mpTitle').textContent = 'Precios actualizados · v' + version;
  var viejos = _itemsPreciosAnteriores();
  var html = '<p style="margin-bottom:8px">Se actualizó la lista de precios. Cambios:</p><div class="mp-lista">'
    + cambios.map(function(c){ return '<div class="mp-row">' + _esc(c.replace(' > ', ' → ')) + '</div>'; }).join('') + '</div>';
  if (viejos.length) {
    html += '<div class="res-warn" style="margin-top:10px"><strong>' + _ic('warn') + ' ' + viejos.length + (viejos.length === 1 ? ' ítem de tu presupuesto' : ' ítems de tu presupuesto')
      + ' fue calculado con precios anteriores.</strong><br>Puedes actualizarlos ahora o conservarlos tal como están.</div>';
  }
  document.getElementById('mpBody').innerHTML = html;
  document.getElementById('mpBtns').innerHTML = viejos.length
    ? '<button class="btn btn-ghost btn-block" onclick="cerrarModalPrecios()">Conservar</button><button class="btn btn-success btn-block" onclick="_actualizarPreciosYRevisar()">Actualizar presupuesto</button>'
    : '<button class="btn btn-success btn-block" onclick="cerrarModalPrecios()">Entendido</button>';
  document.getElementById('modalPrecios').classList.remove('hidden');
}

// ── Modal de datos para la cotización real (correo, entrega, pago) — se abre
// solo al hacer click en "Generar cotización real", no queda fijo en pantalla ──
var _ignorarPendiente = false, _ignorarViejos = false, _ignorarPreciosAnt = false, _ignorarIguales = false;
var _HORAS_VIEJO = 12;

// Cálculos que el vendedor tecleó pero NO agregó al presupuesto. Es el caso que causó
// que se enviara otra cotización: lo que se manda es el presupuesto, no la calculadora.
function _calculosPendientes(){
  var out = [];
  var rt = document.getElementById('cotResTela');
  var selT = document.getElementById('cotTelaSelect');
  if (selT && selT.value && rt && rt.classList.contains('show') && _firmaTela() !== _ultimaFirmaTela) {
    var cortes = Number(_vv('cotCantTela')) > 1 ? ' (' + _vv('cotCantTela') + ' piezas)' : '';
    out.push({ tipo: 'tela', desc: selT.options[selT.selectedIndex].text + ' — ' + _vv('cotAncho') + ' ' + _vv('cotUAncho') + ' × ' + _vv('cotLargo') + ' ' + _vv('cotULargo') + cortes });
  }
  var rs = document.getElementById('cotResSaco');
  var selS = document.getElementById('cotSacoSelect');
  if (selS && selS.value && rs && rs.classList.contains('show') && _firmaSaco() !== _ultimaFirmaSaco) {
    out.push({ tipo: 'saco', desc: selS.options[selS.selectedIndex].text + ' × ' + _vv('cotCantSaco') });
  }
  return out;
}

function _edadItemMs(item){
  var t = item.addedAt || Math.floor(item.uid || 0);
  return t ? Date.now() - t : 0;
}
function _haceCuanto(ms){
  var h = Math.floor(ms / 3600000);
  if (h < 1) return 'hace ' + Math.max(1, Math.floor(ms / 60000)) + ' min';
  if (h < 24) return 'hace ' + h + ' h';
  var d = Math.floor(h / 24);
  return 'hace ' + d + (d === 1 ? ' día' : ' días');
}

// Estado de las guardias previas al envío (compartido por el resumen y el botón).
function _estadoEnvio(){
  var armado = _construirItemsCotizacionReal();
  var pend = _ignorarPendiente ? [] : _calculosPendientes();
  var viejos = _ignorarViejos ? [] : CARRITO.filter(function(i){ return _edadItemMs(i) > _HORAS_VIEJO * 3600000; });
  var preciosAnt = _ignorarPreciosAnt ? [] : _itemsPreciosAnteriores();
  var iguales = (_ignorarIguales || !window.gruposMismoPrecio) ? [] : gruposMismoPrecio();
  return { armado: armado, pend: pend, viejos: viejos, preciosAnt: preciosAnt, iguales: iguales, bloqueo: !!(armado.error || pend.length || viejos.length || preciosAnt.length || iguales.length) };
}

function _renderResumenEnvio(){
  var box = document.getElementById('merResumen');
  var btn = document.getElementById('btnCotReal');
  if (!box) return;
  var est = _estadoEnvio();
  var cliente = document.getElementById('cotCliente').value.trim();
  var nit = document.getElementById('cotNit').value.trim();
  var html = '<h4>Revisa antes de enviar</h4>'
    + '<div style="font-size:15px;margin-bottom:6px"><strong>Cliente:</strong> ' + _esc(cliente) + (nit ? ' · NIT ' + _esc(nit) : '') + '</div>'
    + ((window.EXT && EXT.on) ? '<div style="font-size:15px;margin-bottom:6px"><strong>Exterior:</strong> ' + _esc(EXT.pais || '—') + ' · Incoterm ' + _esc(EXT.incoterm || '—') + ' · US$ sin IVA</div>' : '');

  est.pend.forEach(function(p){
    html += '<div class="res-warn"><strong>' + _ic('warn') + ' Tienes un cálculo SIN agregar al presupuesto:</strong><br>' + _esc(p.desc)
      + '<br>Lo que se enviará es solo lo que aparece en esta lista.'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-success btn-sm" onclick="_resolverPendiente(\'' + p.tipo + '\')">' + _ic('plus') + ' Agregarlo al presupuesto</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" onclick="_ignorarPendiente=true;_renderResumenEnvio()">Enviar sin ese cálculo</button></div></div>';
  });
  if (est.viejos.length) {
    html += '<div class="res-warn"><strong>' + _ic('warn') + ' ' + est.viejos.length + (est.viejos.length === 1 ? ' ítem lleva' : ' ítems llevan') + ' más de ' + _HORAS_VIEJO + ' h en el presupuesto.</strong><br>'
      + 'Pueden ser de una cotización anterior. Confírmalo antes de enviar.'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-ghost btn-sm" onclick="_ignorarViejos=true;_renderResumenEnvio()">Sí, son de esta cotización</button>'
      + '<button type="button" class="btn btn-danger btn-sm" onclick="_quitarViejos()">Quitar los viejos</button></div></div>';
  }
  if (est.preciosAnt.length) {
    html += '<div class="res-warn"><strong>' + _ic('warn') + ' ' + est.preciosAnt.length + (est.preciosAnt.length === 1 ? ' ítem usa' : ' ítems usan') + ' precios anteriores a la lista vigente.</strong><br>'
      + 'Actualízalos para cotizar con la lista de hoy, o confirma que es intencional.'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-success btn-sm" onclick="_actualizarPreciosYRevisar()">' + _ic('refresh') + ' Actualizar a precios vigentes</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" onclick="_ignorarPreciosAnt=true;_renderResumenEnvio()">Conservar precios anteriores</button></div></div>';
  }
  if (est.iguales.length) {
    var nIg = est.iguales.reduce(function(a, g){ return a + g.length; }, 0);
    html += '<div class="res-warn"><strong>' + _ic('warn') + ' ' + nIg + ' líneas de tela tienen el MISMO precio con medidas distintas.</strong><br>'
      + 'Como el ancho se cobra por múltiplos de 6 pies, una medida menor cuesta igual. Revisa si quieres ajustar el precio (el sistema te sugiere uno, tú lo apruebas) o envíala así.'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn btn-success btn-sm" onclick="cerrarModalEnviarReal();document.getElementById(\'cartList\').scrollIntoView({behavior:\'smooth\',block:\'center\'})">' + _ic('eye') + ' Revisar en el presupuesto</button>'
      + '<button type="button" class="btn btn-ghost btn-sm" onclick="_ignorarIguales=true;_renderResumenEnvio()">Enviar con el mismo precio</button></div></div>';
  }
  if (est.armado.error) {
    html += '<div class="res-warn err"><strong>No se puede enviar todavía:</strong><br>' + _esc(est.armado.error) + '</div>';
  } else {
    est.armado.items.forEach(function(it, idx){
      var ci = CARRITO[idx];
      var edad = ci ? _edadItemMs(ci) : 0;
      var viejo = edad > _HORAS_VIEJO * 3600000;
      html += '<div class="res-row"><div class="rd">' + _esc(it.descripcion)
        + '<small>' + Number(it.cantidad).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + _esc(it.unidad) + ' × ' + _fmtMoneda(it.precio_unitario, est.armado.moneda)
        + (viejo ? ' · <span class="stale">agregado ' + _haceCuanto(edad) + '</span>' : '') + '</small></div>'
        + '<div class="rt">' + _fmtMoneda(it.cantidad * it.precio_unitario, est.armado.moneda) + '</div>'
        + (ci ? '<button type="button" class="btn btn-danger btn-sm" style="align-self:center" onclick="_quitarDesdeResumen(' + ci.uid + ')" aria-label="Quitar">' + _ic('x') + '</button>' : '') + '</div>';
    });
    html += '<div class="res-total"><span>TOTAL ' + (!document.getElementById('cotDesglosarIVA').checked ? '(IVA incluido)' : '(sin IVA)') + '</span><span>' + _fmtMoneda(est.armado.total, est.armado.moneda) + '</span></div>';
  }
  box.innerHTML = html;
  if (btn) {
    btn.disabled = est.bloqueo;
    var alCli = document.getElementById('merEnviarCliente').checked;
    btn.textContent = est.bloqueo ? 'Resuelve los avisos de arriba' : (_destino === 'apr' ? (_obligatoria() ? 'Guardar y enviar a revisión · ' : 'Guardar y pedir aprobación · ') + _fmtMoneda(est.armado.total, est.armado.moneda) : alCli ? 'Enviar ' + _fmtMoneda(est.armado.total, est.armado.moneda) + ' a ' + (cliente.length > 24 ? cliente.slice(0, 22) + '…' : cliente) : 'Guardar y enviarme el PDF · ' + _fmtMoneda(est.armado.total, est.armado.moneda));
  }
}
function _resolverPendiente(tipo){
  if (tipo === 'tela') agregarTela(); else agregarSaco();
  _renderResumenEnvio();
}
function _quitarViejos(){
  CARRITO = CARRITO.filter(function(i){ return _edadItemMs(i) <= _HORAS_VIEJO * 3600000; });
  saveCarrito(); renderCarrito();
  if (!CARRITO.length) { cerrarModalEnviarReal(); toast('El presupuesto quedó vacío', 'err'); return; }
  _renderResumenEnvio();
}
function _quitarDesdeResumen(uid){
  quitarItem(uid);
  if (!CARRITO.length) { cerrarModalEnviarReal(); toast('El presupuesto quedó vacío', 'err'); return; }
  _renderResumenEnvio();
}

// ¿El cliente tecleado ya está en el catálogo descargado? (mismo nombre o mismo NIT real)
function _agregarClienteACache(codigo, nombre, nit, correo){
  if (!_cliCache) return;
  _cliCache.lista.push([codigo, nombre, nit, correo || '']);
  _cliCache.lista.sort(function(a, b){ return String(a[1]).localeCompare(String(b[1]), 'es'); });
  _cliIndexar();
  _lsSet('cotClientesCache', _cliCache);
  toast('Cliente guardado como frecuente (' + codigo + ')');
}
function _filaCatalogo(nombre, nit){
  if (!_cliCache) return null;
  var n = _norm(nombre), nt = String(nit || '').trim().toUpperCase();
  return _cliCache.lista.filter(function(c){
    return _norm(c[1]) === n || (nt && !_esCF(nt) && String(c[2] || '').trim().toUpperCase() === nt);
  })[0] || null;
}
function _clienteEnCatalogo(nombre, nit){ return !!_filaCatalogo(nombre, nit); }
// Bloque «Guardar como cliente frecuente» en la tarjeta Cliente: aparece solo si su usuario puede crear
// clientes y el que tecleó no está en el catálogo descargado.
function _actualizarGuardarClienteCard(){
  var box = document.getElementById('cliGuardarBox');
  var chip = document.getElementById('cliEstado');
  if (!box || !chip) return;
  var nombre = document.getElementById('cotCliente').value.trim();
  var nitRaw = document.getElementById('cotNit').value.trim();
  var nit = _nitONormal(nitRaw);
  var fila = nombre ? _filaCatalogo(nombre, nit) : null;
  var delCatalogo = !!(fila || (_clienteSel && _clienteSel.nombre === nombre));

  // Chip de estado junto al título
  var estado = '';
  if (nombre.length >= 2) {
    if (delCatalogo) estado = '<span class="cli-chip ok">' + _ic('check') + ' En tus clientes' + ((fila && fila[0]) || (_clienteSel && _clienteSel.codigo) ? ' · ' + _esc((fila && fila[0]) || _clienteSel.codigo) : '') + '</span>';
    else if (_esCF(nitRaw)) estado = '<span class="cli-chip cf">Consumidor final</span>';
    else estado = '<span class="cli-chip nuevo">' + _ic('plus') + ' Cliente nuevo</span>';
  }
  chip.outerHTML = estado ? estado.replace('<span class="cli-chip', '<span id="cliEstado" class="cli-chip') : '<span id="cliEstado" class="cli-chip" style="display:none"></span>';

  // Aviso para guardarlo (solo si su usuario puede crear clientes)
  var mostrar = !!(_cliCache && _cliCache.puede_crear && nombre.length >= 3 && !delCatalogo);
  box.style.display = mostrar ? 'flex' : 'none';
  if (mostrar) {
    document.getElementById('cliGuardarNom').textContent = nombre;
    document.getElementById('cliGuardarTxt').textContent = 'NIT ' + nit + ' · aún no está en tus clientes';
  }
}
async function guardarClienteFrecuente(){
  var nombre = document.getElementById('cotCliente').value.trim();
  var nit = _nitONormal(document.getElementById('cotNit').value);
  if (!nombre) { toast('Escribe el nombre del cliente', 'err'); return; }
  var btn = document.getElementById('btnGuardarCliente');
  var original = btn.innerHTML;
  btn.disabled = true; btn.textContent = 'Guardando…';
  try {
    var r = await _api('/clientes', { method: 'POST', body: { nombre: nombre, nit: nit, email: (document.getElementById('merClienteCorreo').value || '').trim() } });
    if (!r.ok) { toast(r.data.error || 'No se pudo guardar el cliente', 'err'); return; }
    document.getElementById('cotNit').value = nit;
    if (r.data.nuevo) _agregarClienteACache(r.data.codigo, nombre, nit, '');
    else toast('Ese cliente ya estaba en tu catálogo (' + r.data.codigo + ')');
    _clienteSel = { codigo: r.data.codigo, nombre: nombre, nit: nit, correo: '' };
    _recordarCliente({ nombre: nombre, nit: nit, correo: '', codigo: r.data.codigo });
    _renderRecientes();
  } catch (e) {
    if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err');
  } finally {
    btn.disabled = false; btn.innerHTML = original;
    _actualizarGuardarClienteCard();
  }
}

// ── Condiciones de entrega y pago: las mismas sugerencias que el sistema (Ventas › Cotizaciones). ──
// Por defecto «Express»: cliente que recoge/recibe rápido y paga de contado.
var _SUG_TERMINOS = {
  forma_entrega: ['Terrestre / Inland Freight', 'Marítima / Ocean Freight', 'Aérea / Air Freight'],
  lugar_entrega: ['Bodega Central / Main Warehouse', 'Planta LGM / LGM Plant', 'Dirección del Cliente / Customer Address'],
  tiempo_entrega: ['Inmediata / Immediate', '24-48 horas / 24-48 hours', '3-5 días hábiles / 3-5 business days', 'Según cronograma acordado / As per agreed schedule'],
  forma_pago: ['Contado / Cash', 'Crédito 30 días / 30-day credit', 'Crédito 60 días / 60-day credit', 'Anticipo 50% / 50% advance']
};
var _PRESETS_TERMINOS = [
  { id: 'express', nombre: 'Express', t: { forma_entrega: 'Terrestre / Inland Freight', lugar_entrega: 'Bodega Central / Main Warehouse', tiempo_entrega: '24-48 horas / 24-48 hours', forma_pago: 'Contado / Cash' } },
  { id: 'credito', nombre: 'Crédito 30 días', t: { forma_entrega: 'Terrestre / Inland Freight', lugar_entrega: 'Dirección del Cliente / Customer Address', tiempo_entrega: '3-5 días hábiles / 3-5 business days', forma_pago: 'Crédito 30 días / 30-day credit' } }
];
function _valTermino(k){ return (document.getElementById(_CAMPOS_TERMINOS[k]).value || '').trim(); }
function aplicarPresetTerminos(id){
  var p = _PRESETS_TERMINOS.filter(function(x){ return x.id === id; })[0]; if (!p) return;
  Object.keys(_CAMPOS_TERMINOS).forEach(function(k){ document.getElementById(_CAMPOS_TERMINOS[k]).value = p.t[k]; });
  renderSugTerminos();
}
// Entrega y pago: se ven como un resumen («Terrestre · Bodega Central · 24-48 horas · Contado»); los 4 campos solo si se piden
function mostrarCondiciones(abrir){
  var d = document.getElementById('merCondDet'), b = document.getElementById('merCondBtn'); if (!d) return;
  var ver = abrir === undefined ? d.hidden : !!abrir;
  d.hidden = !ver; b.setAttribute('aria-expanded', ver ? 'true' : 'false');
  b.textContent = ver ? 'Ocultar el detalle ▴' : 'Ajustar entrega y pago ▾';
}
function pintarResumenCondiciones(){
  var r = document.getElementById('merCondRes'); if (!r) return;
  var v = function(k){ return (_valTermino(k).split(' / ')[0] || '—'); };
  var pre = _PRESETS_TERMINOS.filter(function(p){ return Object.keys(_CAMPOS_TERMINOS).every(function(k){ return _valTermino(k) === p.t[k]; }); })[0];
  r.innerHTML = '<b>' + (pre ? pre.nombre : 'Condiciones personalizadas') + ':</b> ' + _esc(v('forma_entrega')) + ' · ' + _esc(v('lugar_entrega')) + ' · ' + _esc(v('tiempo_entrega')) + ' · pago ' + _esc(v('forma_pago').toLowerCase());
}
function elegirTermino(k, v){ document.getElementById(_CAMPOS_TERMINOS[k]).value = v; renderSugTerminos(); }
function renderSugTerminos(){
  pintarResumenCondiciones();
  var cur = _lsGet('cotTerminos', {});
  var pr = document.getElementById('merPresets');
  if (pr) pr.innerHTML = _PRESETS_TERMINOS.map(function(p){
    var on = Object.keys(_CAMPOS_TERMINOS).every(function(k){ return _valTermino(k) === p.t[k]; });
    return '<button type="button" class="sug-chip preset' + (on ? ' on' : '') + '" onclick="aplicarPresetTerminos(\'' + p.id + '\')">' + _esc(p.nombre) + '</button>';
  }).join('');
  Object.keys(_CAMPOS_TERMINOS).forEach(function(k){
    var box = document.getElementById('sug_' + _CAMPOS_TERMINOS[k]); if (!box) return;
    var fijas = _SUG_TERMINOS[k];
    var recientes = (cur[k] || []).filter(function(v){ return fijas.indexOf(v) < 0; }).slice(0, 2);   // lo que ya escribió antes
    var actual = _valTermino(k);
    box.innerHTML = fijas.map(function(v){ return [v, '']; }).concat(recientes.map(function(v){ return [v, ' reciente']; })).map(function(x){
      return '<button type="button" class="sug-chip' + x[1] + (actual === x[0] ? ' on' : '') + '" data-k="' + k + '" data-v="' + _esc(x[0]) + '" onclick="elegirTermino(this.dataset.k, this.dataset.v)">' + _esc(x[0].split(' / ')[0]) + (x[1] ? '' : '') + '</button>';
    }).join('');
  });
}

// Precarga las condiciones Express (si están vacías) y el correo del cliente elegido.
function _prellenarModalEnvio(){
  Object.keys(_CAMPOS_TERMINOS).forEach(function(k){
    var el = document.getElementById(_CAMPOS_TERMINOS[k]);
    if (el && !el.value.trim()) el.value = _PRESETS_TERMINOS[0].t[k];
  });
  renderSugTerminos();
  var cliente = document.getElementById('cotCliente').value.trim();
  var correoEl = document.getElementById('merClienteCorreo');
  if (correoEl.dataset.cliente !== cliente) {
    var conocido = (_clienteSel && _clienteSel.nombre === cliente) ? _clienteSel
      : _lsGet('cotClientesRecientes', []).filter(function(x){ return x.nombre.toLowerCase() === cliente.toLowerCase(); })[0];
    correoEl.value = (conocido && conocido.correo) || '';
    correoEl.dataset.cliente = cliente;
    // Atención y teléfono: de la ficha del catálogo (si ya los tiene); si no, se piden aquí.
    var ficha = _filaCatalogo(cliente, document.getElementById('cotNit').value);
    document.getElementById('merContacto').value = (ficha && ficha[4]) || '';
    document.getElementById('merTelefono').value = (ficha && ficha[5]) || '';
    if (!correoEl.value && ficha && ficha[3]) correoEl.value = ficha[3];
  }
}

function abrirModalEnviarReal(){
  if (!CARRITO.length) { toast('El presupuesto está vacío', 'err'); return; }
  var sesion = _cargarSesion();
  if (!sesion || !sesion.token) {
    toast('Inicia sesión para enviar la cotización', 'err');
    _mostrarLogin();
    return;
  }
  var clienteEl = document.getElementById('cotCliente');
  if (!clienteEl.value.trim()) {
    toast('Ingresa el nombre del cliente — no podemos cotizarle a nadie', 'err');
    if (window.expandirCliente) expandirCliente(true);
    clienteEl.focus();
    return;
  }
  var display = document.getElementById('merVendedorCorreoDisplay');
  if (display) display.textContent = sesion.correo || '(sin correo configurado)';
  _ignorarPendiente = false; _ignorarViejos = false; _ignorarPreciosAnt = false; _ignorarIguales = false;
  mostrarCondiciones(false);
  var tt = document.getElementById('toast'); if (tt) tt.classList.remove('show');   // un aviso anterior no debe tapar el título del formulario
  var chk = document.getElementById('merEnviarCliente'); if (chk) chk.checked = false;   // cada cotización empieza como «solo para revisión»
  _destino = false; _revisorId = null;
  _cargarRevisores().then(function(){ if (_obligatoria()) setDestinoEnvio('apr'); else actualizarAvisoEnvio(); });
  _prellenarModalEnvio();
  if (window.vendedorPreparar) vendedorPreparar('mer');
  actualizarAvisoEnvio();
  _renderResumenEnvio();
  document.getElementById('modalEnviarReal').classList.remove('hidden');
}
function cerrarModalEnviarReal(){ document.getElementById('modalEnviarReal').classList.add('hidden'); }

// ── Confirmación persistente (no desaparece sola como el toast) ──
function cerrarModalCotReal(){ document.getElementById('modalCotReal').classList.add('hidden'); }

function _mostrarConfirmacionCotReal(estado, info){
  var titleEl = document.getElementById('mcrTitle');
  var bodyEl  = document.getElementById('mcrBody');

  if (estado === 'ok'){
    var fila = function (ok, t, d) {
      return '<div class="res-fila ' + (ok ? 'si' : 'no') + '"><span class="res-ic" aria-hidden="true">' + (ok ? '✓' : '!') + '</span><div><b>' + t + '</b>' + (d ? '<small>' + d + '</small>' : '') + '</div></div>';
    };
    var hora = _fechaCorta(new Date());
    titleEl.textContent = info.aprobacionPedida ? (info.aprobacionA ? 'Enviada a revisión' : 'Guardada') : (info.paraRevision ? 'Guardada para revisión' : 'Enviada al cliente');
    bodyEl.innerHTML =
        '<div class="res-no">' + _esc(info.no_cotizacion) + '</div>'
      + fila(true, 'Cotización guardada', 'Ya está en Mis cotizaciones')
      + fila(true, 'PDF enviado a tu correo', _esc(info.vendedorCorreo))
      + (info.aprobacionPedida ? (info.aprobacionA ? fila(true, 'Enviada a revisión de ' + _esc(info.aprobacionA), 'Le llegó el aviso y el PDF. Cuando la autorice te avisamos y ya podrás enviarla al cliente.') : fila(false, 'No se pudo pedir la aprobación', 'La cotización quedó guardada. Pídela desde Mis cotizaciones › ⋮ › Pedir aprobación.')) : '')
      + (info.paraRevision
        ? fila(false, 'Todavía NO se envió al cliente', info.aprobacionPedida ? 'Se envía después de la autorización, desde Mis cotizaciones.' : 'Revisa los costos en tu correo. Cuando esté lista, toca el botón verde de abajo.')
        : fila(true, 'Enviada al cliente', _esc(info.clienteCorreo) + ' · ' + _esc(hora)))
      + (info.paraRevision ? '' : '<p class="res-nota">Para comprobarlo después: Mis cotizaciones muestra «Enviada al cliente» con la fecha y la hora.</p>');
    var bt = document.getElementById('mcrBtns');
    if (bt) bt.innerHTML = (info.paraRevision && info.id && !info.aprobacionPedida ? '<button class="btn btn-success btn-block" id="mcrEnviarAhora">Enviar al cliente ahora</button>' : '')
      + '<button class="btn ' + (info.paraRevision && info.id && !info.aprobacionPedida ? 'btn-ghost' : 'btn-success') + ' btn-block" onclick="cerrarModalCotReal()">Entendido</button>';
    var ea = document.getElementById('mcrEnviarAhora');
    if (ea) ea.onclick = function () { cerrarModalCotReal(); abrirReenviar(info.id, info.clienteCorreoEscrito || ''); if (_reenv) { _reenv.no = info.no_cotizacion; document.getElementById('mreTitle').textContent = 'Enviar ' + info.no_cotizacion; } };
  } else if (estado === 'creada_sin_correo'){
    titleEl.textContent = 'Cotización guardada, correo falló';
    bodyEl.innerHTML =
        '<p><strong>Número de cotización:</strong> ' + info.no_cotizacion + ' (ya quedó guardada en el sistema)</p>'
      + '<p style="margin-top:8px;padding:10px;background:#fef9ec;border-radius:6px;color:#92400e;">' + (info.aviso || 'No se pudo enviar el correo automáticamente. Avisa a soporte con este folio para que te la reenvíen.') + '</p>';
  } else {
    titleEl.textContent = 'No se generó la cotización';
    bodyEl.innerHTML = '<p style="color:#d32f2f">' + (info.error || 'Error desconocido') + '</p>'
      + '<p style="margin-top:8px;font-size:14px;color:#888;">El presupuesto no se perdió — corrige e intenta de nuevo.</p>';
  }
  if (estado !== 'ok') { var bt2 = document.getElementById('mcrBtns'); if (bt2) bt2.innerHTML = '<button class="btn btn-success btn-block" onclick="cerrarModalCotReal()">Entendido</button>'; }
  document.getElementById('modalCotReal').classList.remove('hidden');
}

async function generarCotizacionReal(){
  if (!CARRITO.length) { toast('El presupuesto está vacío', 'err'); return; }

  var sesion = _cargarSesion();
  if (!sesion || !sesion.token) {
    cerrarModalEnviarReal();
    toast('Inicia sesión para enviar la cotización', 'err');
    _mostrarLogin();
    return;
  }
  var vendedorCorreo = sesion.correo || '';

  var clienteCorreoEl = document.getElementById('merClienteCorreo');
  var clienteCorreo = (clienteCorreoEl.value || '').trim();
  if (clienteCorreo && !_emailValido(clienteCorreo)) {
    toast('El correo del cliente no es válido', 'err');
    clienteCorreoEl.focus();
    return;
  }

  var contactoEl = document.getElementById('merContacto');
  var telefonoEl = document.getElementById('merTelefono');
  var contacto = (contactoEl.value || '').trim();
  var telefono = (telefonoEl.value || '').trim();
  if (!contacto) {
    toast('Ingresa la atención: con quién se cotiza', 'err');
    contactoEl.focus();
    return;
  }
  if (!clienteCorreo && !telefono) {
    toast('Ingresa el correo o el teléfono del contacto', 'err');
    (telefonoEl).focus();
    return;
  }

  if (window.EXT && EXT.on && (!EXT.pais || !EXT.incoterm)) { toast('Cliente del exterior: elige el país y el Incoterm', 'err'); cerrarModalEnviarReal(); extAbrir(); return; }
  var vendedorId = window.vendedorElegido ? vendedorElegido('mer') : null;
  if (!vendedorId) { toast('Elige el vendedor de esta cotización', 'err'); var vb = document.getElementById('merVendedorBtn'); if (vb) { vb.scrollIntoView({ block: 'center' }); vb.focus(); } return; }
  var enviarCliente = !!document.getElementById('merEnviarCliente').checked;
  var pedirApr = _destino === 'apr';
  if (pedirApr && !_revisorId) { toast('Elige quién va a revisar y aprobar la cotización', 'err'); var ap = document.getElementById('merAprSel'); if (ap) ap.scrollIntoView({ block: 'center' }); return; }
  if (enviarCliente && !clienteCorreo) {
    toast('Para enviarla al cliente escribe su correo, o desmarca la casilla', 'err');
    clienteCorreoEl.focus();
    return;
  }
  if (enviarCliente && !confirm('Se enviará la cotización a ' + clienteCorreo + '. Una vez enviada no se puede deshacer. ¿Confirmas?')) return;

  var formaEntrega  = document.getElementById('merFormaEntrega').value.trim();
  var lugarEntrega  = document.getElementById('merLugarEntrega').value.trim();
  var tiempoEntrega = document.getElementById('merTiempoEntrega').value.trim();
  var formaPago     = document.getElementById('merFormaPago').value.trim();
  var comentarios   = document.getElementById('merComentarios').value.trim();
  var entregaCampos = [
    ['merFormaEntrega', formaEntrega, 'la forma de entrega'],
    ['merLugarEntrega', lugarEntrega, 'el lugar de entrega'],
    ['merTiempoEntrega', tiempoEntrega, 'el tiempo de entrega'],
    ['merFormaPago', formaPago, 'la forma de pago'],
  ];
  for (var fi = 0; fi < entregaCampos.length; fi++) {
    if (!entregaCampos[fi][1]) {
      toast('Completa ' + entregaCampos[fi][2] + ' — lo necesita la cotización', 'err');
      mostrarCondiciones(true);
      document.getElementById(entregaCampos[fi][0]).focus();
      return;
    }
  }

  var cliente = document.getElementById('cotCliente').value.trim();
  if (!cliente) {
    toast('Ingresa el nombre del cliente — no podemos cotizarle a nadie', 'err');
    if (window.expandirCliente) expandirCliente(true);
    document.getElementById('cotCliente').focus();
    return;
  }

  var est = _estadoEnvio();
  if (est.bloqueo) { _renderResumenEnvio(); toast('Revisa los avisos del resumen antes de enviar', 'err'); return; }
  var armado = est.armado;

  var esExt = !!(window.EXT && EXT.on);
  // Cliente del exterior: el ID fiscal es opcional (no se convierte en «CF»)
  var clienteNit = esExt ? String(document.getElementById('cotNit').value || '').trim().replace(/^c\.?f\.?$/i, '') : _nitONormal(document.getElementById('cotNit').value);
  if (!esExt) document.getElementById('cotNit').value = clienteNit;
  var btn = document.getElementById('btnCotReal');
  var textoOriginal = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Enviando…';
  var _detenerProg = _mostrarProgresoEnvio(enviarCliente);

  // Cliente que no está en el catálogo (y no es consumidor final): se registra en la BD junto con la cotización
  var esNuevoCliente = !esExt && !!(_cliCache && _cliCache.puede_crear && !(_clienteSel && _clienteSel.nombre === cliente && _clienteSel.codigo)
    && !_esCF(clienteNit) && !_filaCatalogo(cliente, clienteNit));
  var conIva = !document.getElementById('cotDesglosarIVA').checked;
  var payload = {
    cliente: cliente,
    cliente_nit: clienteNit,
    cod_cliente: (_clienteSel && _clienteSel.nombre === cliente && _clienteSel.codigo) || undefined,
    guardar_cliente: esNuevoCliente || undefined,
    precios_version: parseInt(localStorage.getItem('PRECIOS_VERSION') || '0', 10) || undefined,
    calculo: CARRITO.map(function(i){ var o = {}; Object.keys(i).forEach(function(k){ if (k !== 'uid' && k !== 'addedAt') o[k] = i[k]; }); return o; }),
    cliente_correo: clienteCorreo,
    enviar_cliente: enviarCliente,
    pedir_aprobacion: pedirApr || undefined,
    autorizador_id: pedirApr ? _revisorId : undefined,
    vendedor_id: vendedorId,
    cliente_contacto: contacto,
    cliente_telefono: telefono,
    moneda: armado.moneda,
    cliente_exterior: (window.EXT && EXT.on) ? true : undefined,
    pais: (window.EXT && EXT.on) ? EXT.pais : undefined,
    incoterm: (window.EXT && EXT.on) ? EXT.incoterm : undefined,
    cliente_direccion: (window.EXT && EXT.on && EXT.direccion) ? EXT.direccion : undefined,
    con_iva: conIva,
    items: armado.items,
    forma_entrega: formaEntrega,
    lugar_entrega: lugarEntrega,
    tiempo_entrega: tiempoEntrega,
    forma_pago: formaPago,
    comentarios_adicionales: comentarios,
  };

  try {
    var r = await fetch(COT_API_BASE + '/api/ventas/cotizaciones-publicas', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': COT_API_KEY,
        'Authorization': 'Bearer ' + sesion.token,
      },
      body: JSON.stringify(payload),
    });
    var data = await r.json().catch(function(){ return {}; });
    if (r.status === 401) {
      cerrarModalEnviarReal();
      _cerrarSesion('Tu sesión expiró — inicia sesión de nuevo. El presupuesto no se perdió.');
      return;
    }
    if (!r.ok || !data.ok) {
      cerrarModalEnviarReal();
      _mostrarConfirmacionCotReal('error', { error: data.error || 'No se pudo enviar la cotización' });
      return;
    }

    // La cotización YA quedó guardada en el sistema en este punto (con o sin correo) —
    // se limpia el carrito para no volver a mandarla
    // por error con un segundo click (crearía un folio duplicado).
    if (data.cliente_guardado) { _agregarClienteACache(data.cliente_guardado, cliente, clienteNit, clienteCorreo); _olvidarReciente(cliente); }
    else _recordarCliente({ nombre: cliente, nit: clienteNit, correo: clienteCorreo, codigo: payload.cod_cliente });
    _recordarTerminos({ forma_entrega: formaEntrega, lugar_entrega: lugarEntrega, tiempo_entrega: tiempoEntrega, forma_pago: formaPago });
    aplicarPresetTerminos('express');   // la siguiente cotización empieza otra vez con las condiciones Express
    if (window.extReiniciar) extReiniciar();     // y otra vez como cliente local
    _renderRecientes();
    _misCot = null;
    CARRITO = [];
    saveCarrito();
    renderCarrito();
    if (typeof tlMoneda === 'function') tlMoneda('USD');   // la siguiente cotización vuelve a empezar en dólares
    cerrarModalEnviarReal();

    if (data.email_enviado === false) {
      _mostrarConfirmacionCotReal('creada_sin_correo', { no_cotizacion: data.no_cotizacion, aviso: data.aviso });
    } else {
      document.getElementById('merEnviarCliente').checked = false;   // la siguiente cotización vuelve a empezar solo para revisión
      _mostrarConfirmacionCotReal('ok', { aprobacionPedida: pedirApr, aprobacionA: data.aprobacion_solicitada_a || '', id: data.id, no_cotizacion: data.no_cotizacion, vendedorCorreo: vendedorCorreo, clienteCorreo: data.enviada_cliente ? clienteCorreo : '', clienteCorreoEscrito: clienteCorreo, paraRevision: !data.enviada_cliente });
    }
  } catch (e) {
    cerrarModalEnviarReal();
    _mostrarConfirmacionCotReal('error', { error: 'Sin conexión al sistema — revisa tu conexión a internet e intenta de nuevo.' });
  } finally {
    if (_detenerProg) _detenerProg();
    btn.disabled = false;
    btn.textContent = textoOriginal;
  }
}

// Barra de avance mientras se guarda y se envía (una sola llamada al servidor: las etapas siguen su orden real)
function _mostrarProgresoEnvio(alCliente){
  var box = document.getElementById('merProg'), t = document.getElementById('merProgT'); if (!box) return null;
  var etapas = [[0, 'Guardando la cotización…'], [2500, 'Generando el PDF…'], [6000, alCliente ? 'Enviando a tu correo y al cliente…' : 'Enviando el PDF a tu correo…'], [16000, 'Sigue enviando — no cierres esta pantalla…']];
  var ids = [];
  box.hidden = false; t.textContent = etapas[0][1]; try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
  etapas.slice(1).forEach(function(e){ ids.push(setTimeout(function(){ t.textContent = e[1]; }, e[0])); });
  return function(){ ids.forEach(clearTimeout); box.hidden = true; };
}

// ── Historial: mis cotizaciones en el sistema (consultar, editar, reenviar) + borradores locales ──
var _misCot = null, _filtroAprIni = false, _vista = 'mias';   // _vista: 'mias' | 'todas' (solo para quien ve las de todos)
// Búsqueda en el servidor: «Mis cotizaciones» carga solo las más recientes (tope 120 en «Todas»).
// Al escribir se pide /mis?q=… para encontrar también las antiguas; _misBusq = { term, rows } de la última respuesta.
var _misBusq = null, _misBusqTimer = null, _misBusqSeq = 0;

// Buscador de la barra lateral: abre «Mis cotizaciones» con el texto ya aplicado como filtro.
function buscarDesdeMenu(ev){
  if (ev) ev.preventDefault();
  var inp = document.getElementById('navBuscar');
  var q = (inp.value || '').trim();
  var item = document.querySelectorAll('#sidebar .nav-item')[1];
  abrirSeccion('historial', item);
  document.getElementById('misCotFiltro').value = q;
  if (_misCot) renderMisCotizaciones();
  buscarMisEnServidor(q);
  inp.value = ''; inp.blur();
}
function actualizarBadgeMis(){
  var b = document.getElementById('navBadgeMis');
  if (!b) return;
  var propias = (_misCot || []).filter(function(c){ return c.mia !== false; }).length;   // el contador cuenta las MÍAS (quien ve todas no suma las de los demás)
  b.style.display = propias ? 'inline-flex' : 'none';
  b.textContent = propias || '';
  // Revisores: el aviso rojo de «Mis cotizaciones» (barra inferior) cuenta lo que espera su aprobación
  var n = (_misCot || []).filter(function(c){ return c.puede_autorizar; }).length;
  var bm = document.getElementById('bnMis');
  if (bm) {
    var pb = document.getElementById('bnBadgePorAprobar');
    if (!pb) { pb = document.createElement('span'); pb.id = 'bnBadgePorAprobar'; pb.className = 'bn-badge'; bm.appendChild(pb); }
    pb.style.display = n ? 'inline-block' : 'none'; pb.textContent = n || '';
    pb.setAttribute('aria-label', n + ' por aprobar');
  }
  try { if (navigator.setAppBadge) { if (n > 0) navigator.setAppBadge(n); else navigator.clearAppBadge(); } } catch (e) {}   // globo en el ícono de la app instalada
}
var _ESTATUS_PILL = { BORRADOR: ['Borrador', 'borr'], ENVIADA: ['Enviada', 'ok'], APROBADA: ['Aprobada', 'ok'], CONVERTIDA: ['Convertida a pedido', 'conv'] };

function _fechaCorta(v){
  try { return new Date(v).toLocaleString('es-GT', { dateStyle: 'short', timeStyle: 'short' }); } catch (e) { return ''; }
}

// Si la lista en memoria tiene más de MIS_FRESCA_MS, se muestra al instante y se refresca en silencio
// (PFS puede haber creado cotizaciones nuevas desde la última vez).
var MIS_FRESCA_MS = 20 * 1000, _misCotTs = 0;
async function cargarMisCotizaciones(force){
  var el = document.getElementById('misCotList');
  var fresca = _misCot && (Date.now() - _misCotTs) < MIS_FRESCA_MS;
  if (!force && _misCot) { renderMisCotizaciones(); if (fresca) return; }
  else if (!_misCot) el.innerHTML = '<p class="muted">Cargando…</p>';
  try {
    var r = await _api('/mis');
    if (!r.ok) {
      if (!_misCot) el.innerHTML = '<p class="muted">' + _esc(r.data.error || 'No se pudieron cargar tus cotizaciones') + '</p>';
      return;   // con lista previa, un refresco silencioso fallido no borra lo que se ve
    }
    _misCot = r.data;
    _misCotTs = Date.now();
    _misBusq = null;   // la búsqueda previa pudo quedar vieja: se vuelve a pedir si hay texto
    actualizarBadgeMis();
    renderMisCotizaciones();
    var f0 = (document.getElementById('misCotFiltro').value || '').trim();
    if (f0) buscarMisEnServidor(f0);
  } catch (e) {
    if (!e.handled && !_misCot) el.innerHTML = '<p class="muted">Sin conexión al sistema — revisa tu internet y toca Actualizar.</p>';
  }
}

// Al volver a la app (cambiar de app, desbloquear el teléfono) se refresca la lista si ya estaba cargada.
document.addEventListener('visibilitychange', function(){
  if (document.visibilityState === 'visible' && _misCot && (Date.now() - _misCotTs) >= MIS_FRESCA_MS) cargarMisCotizaciones(false);
});

// Pide al servidor las cotizaciones que coinciden con el texto (incluye las fuera de las 120 más recientes).
// Con debounce y descarta respuestas viejas. Si falla, queda el filtro local.
function buscarMisEnServidor(term){
  clearTimeout(_misBusqTimer);
  term = String(term || '').trim().toLowerCase();
  if (!term) { _misBusq = null; renderMisCotizaciones(); return; }
  _misBusqTimer = setTimeout(async function(){
    var seq = ++_misBusqSeq;
    try {
      var r = await _api('/mis?q=' + encodeURIComponent(term));
      if (seq !== _misBusqSeq) return;                       // llegó una búsqueda más nueva
      if (r.ok && Array.isArray(r.data)) _misBusq = { term: term, rows: r.data };
    } catch (e) { /* sin conexión: se queda el filtro local */ }
    renderMisCotizaciones();
  }, 350);
}

// Seguimiento de la cotización convertida a pedido: pedido, pases de salida (TPS) y su factura (FEL). Solo si ya hay pedido.
function _pedidoResumen(c){
  if (!c.pedido_no_orden) return '';
  var d = function(v){ try { return new Date(String(v).slice(0, 10) + 'T12:00:00').toLocaleDateString('es-GT', { day: 'numeric', month: 'short' }); } catch (e) { return ''; } };
  var est = c.pedido && c.pedido.estatus ? ' · ' + _esc(c.pedido.estatus) : '';
  var h = '<div class="mq-next" style="margin-top:6px">Pedido ' + _esc(c.pedido_no_orden) + est + '</div>';
  var pases = c.pases || [];
  if (!pases.length) h += '<div class="mq-next">Sin pase de salida todavía</div>';
  pases.forEach(function(p){
    h += '<div class="mq-next">Pase de salida ' + _esc(p.num) + (p.fecha ? ' · ' + d(p.fecha) : '')
       + (p.factura ? ' · Factura ' + _esc(p.factura) + (p.fecha_fac ? ' (' + d(p.fecha_fac) + ')' : '') : ' · Sin factura') + '</div>';
  });
  return h;
}
function renderMisCotizaciones(){
  var el = document.getElementById('misCotList');
  if (!_misCot) return;
  var f = (document.getElementById('misCotFiltro').value || '').trim().toLowerCase();
  var porAprobar = _misCot.filter(function(c){ return c.puede_autorizar; });
  var verOtras = _misCot.some(function(c){ return c.mia === false; });
  var mias = _misCot.filter(function(c){ return c.mia !== false; });
  if (!_filtroAprIni) { _filtroAprIni = true; _vista = porAprobar.length ? 'revisar' : 'mias'; }
  if (!verOtras) _vista = 'mias';
  if (_vista === 'revisar' && !porAprobar.length) _vista = 'mias';
  // Con texto, usa la búsqueda del servidor (si ya llegó para este texto); si no, la lista cargada
  var fuente = (f && _misBusq && _misBusq.term === f) ? _misBusq.rows : _misCot;
  var lista = fuente.filter(function(c){
    if (f && (c.no_cotizacion + ' ' + c.cliente + ' ' + (c.cliente_nit || '') + ' ' + (c.creado_por_nombre || '') + ' ' + (c.vendedor_nombre || '')).toLowerCase().indexOf(f) < 0) return false;
    return _vista === 'todas' ? true : _vista === 'revisar' ? !!c.puede_autorizar : c.mia !== false;
  });
  var aviso = '';   // «Todas» trae todas las cotizaciones de la empresa: sin aviso de tope
  var tab = function(v, txt, n){ return '<button type="button" role="tab" aria-selected="' + (_vista === v) + '" class="mq-tab' + (_vista === v ? ' on' : '') + '" onclick="_vista=\'' + v + '\';renderMisCotizaciones()">' + txt + '<span class="mq-n">' + n + '</span></button>'; };
  var barra = (verOtras ? '<div class="mq-seg" role="tablist" aria-label="Qué cotizaciones ver">' + tab('mias', 'Mías', mias.length) + tab('todas', 'Todas', _misCot.length) + (porAprobar.length ? tab('revisar', 'Por revisar', porAprobar.length) : '') + '</div>' : '');
  if (!lista.length) { el.innerHTML = barra + '<p class="mq-empty">' + (_misCot.length ? (_vista === 'mias' && !f ? 'Aún no has generado cotizaciones.' : 'Sin resultados.') : 'Aún no has generado cotizaciones.') + '</p>'; return; }
  var fecha = function(v){ try { return new Date(v).toLocaleString('es-GT', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch (e) { return ''; } };
  el.innerHTML = barra + aviso + lista.map(function(c){
    var est = String(c.estatus || '').toUpperCase();
    // Una sola píldora de estado, por orden de prioridad
    var st, next = '';
    if (c.vendida) st = ['Vendida', 'ok'];
    else if (est === 'CONVERTIDA') st = ['Convertida a pedido', 'ok'];
    else if (c.estado_revision === 'DEVUELTA') { st = ['Devuelta' + (c.revision_devuelta_por_nombre ? ' por ' + c.revision_devuelta_por_nombre : ''), 'warn']; next = c.revision_devuelta_nota ? 'Corregir: ' + c.revision_devuelta_nota : ''; }
    else if (c.estado_revision === 'EN_REVISION') { st = ['En revisión', 'warn']; next = c.autorizador_nombre ? 'Espera a ' + c.autorizador_nombre : ''; }
    else if (c.estado_revision === 'SIN_SOLICITAR') st = ['Falta pedir revisión', 'warn'];
    else if (c.cliente_enviada_at) st = ['Enviada ' + fecha(c.cliente_enviada_at), 'ok'];
    else st = (_ESTATUS_PILL[est] ? [_ESTATUS_PILL[est][0], ''] : [c.estatus || 'Borrador', '']);
    if (!next && c.origen === 'MOVIL' && !c.cliente_enviada_at && !c.vendida && est !== 'CONVERTIDA' && !c.estado_revision) next = 'Falta enviar al cliente';
    if (!next && c.aprobado_por_nombre && /^(APROBADA|CONVERTIDA)$/i.test(est)) next = 'Autorizada por ' + c.aprobado_por_nombre;
    if (c.cliente_exterior && !next) next = 'Exterior' + (c.pais ? ' · ' + c.pais : '');
    var quien = c.mia === false && c.creado_por_nombre ? 'Elaboró ' + c.creado_por_nombre : (c.vendedor_nombre ? 'Vendedor ' + c.vendedor_nombre : '');
    var meta = [fecha(c.created_at), c.total_items + (c.total_items === 1 ? ' ítem' : ' ítems'), quien].filter(Boolean);
    var puedeRev = c.puede_autorizar && c.editable;
    return '<article class="mq-card">'
      + '<header class="mq-card-h"><div class="mq-cli"><span class="mq-folio">' + _esc(c.no_cotizacion) + '</span><strong>' + _esc(c.cliente) + '</strong></div>'
      + '<span class="mq-tot">' + _fmtMoneda(c.total, c.moneda) + '</span></header>'
      + '<div class="mq-meta">' + meta.map(_esc).join(' · ') + '</div>'
      + '<div class="mq-foot"><span class="mq-st mq-st-' + st[1] + '">' + _esc(st[0]) + '</span>'
      + (next ? '<span class="mq-next">' + _esc(next) + '</span>' : '') + '</div>'
      + _pedidoResumen(c)
      + '<div class="mq-acts">'
      + '<button type="button" class="mq-pill mq-pill-main" onclick="abrirEditar(' + c.id + ')">' + (puedeRev ? 'Revisar' : c.editable ? 'Editar' : 'Ver') + '</button>'
      + '<button type="button" class="mq-pill mq-kebab" onclick="accionPdf(' + c.id + ')" aria-label="Abrir PDF" title="Abrir PDF">' + _ic('file') + '</button>'
      + '<button type="button" class="mq-pill mq-kebab" onclick="abrirAcciones(' + c.id + ')" aria-label="Más acciones">' + _ic('more') + '</button>'
      + '</div></article>';
  }).join('');
}

// ── Hoja de cálculo de una cotización: cómo se costeó (anchos, largos, piezas, TC, recargo…) ──
var _calc = null;   // { items, no }
function cerrarModalCalculo(){ document.getElementById('modalCalculo').classList.add('hidden'); _calc = null; }

function _fmtN(n, d){ return Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); }
function _filaCalc(k, v){ return '<div class="cal-row"><span>' + k + '</span><b>' + v + '</b></div>'; }
function _medida(ft, m, usaM){ return usaM ? _fmtN(m, 2) + ' m (' + _fmtN(ft, 1) + ' ft)' : _fmtN(ft, 1) + ' ft'; }

function _htmlCalculoItem(i){
  var h = '';
  if (i.tipo === 'tela') {
    var difiere = Math.abs((i.aCobFt || 0) - (i.aSolFt || 0)) > 0.05;
    var base = i.precioManual ? i.precioManual : (i.p / (1 + (i.recargo || 0) / 100));
    h += '<h5>' + _ic('fabric') + ' ' + _esc(i.nombre) + ' · ' + (i.modo === 'master' ? 'Rollo Master' : 'Confeccionado') + '</h5>'
      + _filaCalc('Ancho solicitado', _medida(i.aSolFt, i.aSolM, i.ua === 'm'))
      + _filaCalc('Ancho cobrado', _medida(i.aCobFt, i.aCobM, i.ua === 'm') + (difiere ? ' ⟵ ajustado' : ''))
      + _filaCalc('Largo por pieza', _medida(i.lFt, i.lM, i.ul === 'm'))
      + _filaCalc('Piezas', _fmtN(i.cant || 1, 0))
      + _filaCalc('Área por pieza', _fmtN(i.arCorte / m2De(i), 2) + ' m²')
      + _filaCalc('Área total facturada', _fmtN(i.ar / m2De(i), 2) + ' m²')
      + _filaCalc(i.precioManual ? 'Precio manual' : 'Precio de lista', '$' + _fmtN(base * m2De(i), 3) + ' /m²')
      + (i.recargo ? _filaCalc('Recargo / descuento', (i.recargo > 0 ? '+' : '') + _fmtN(i.recargo, 1) + ' %') : '')
      + _filaCalc('Precio aplicado', '$' + _fmtN(i.p * m2De(i), 3) + ' /m²')
      + _filaCalc('Total USD', '$' + _fmtN(i.tu, 2))
      + (i.tc ? _filaCalc('Tipo de cambio', 'Q' + _fmtN(i.tc, 2) + ' por US$1') + _filaCalc('Total Q', 'Q' + _fmtN(i.totalQ, 2)) : '');
  } else {
    var baseS = i.precioManual ? i.precioManual : (i.precioUnit / (1 + (i.recargo || 0) / 100));
    h += '<h5>' + _ic('bag') + ' ' + _esc(i.nombre) + (i.medidas ? ' (' + _esc(i.medidas) + ')' : '') + '</h5>'
      + _filaCalc('Cantidad', _fmtN(i.cantidad, 0) + ' u')
      + _filaCalc(i.precioManual ? 'Precio manual' : (i.listaNombre ? 'Lista ' + _esc(i.listaNombre) + ' · ' + _esc(tierLabel(i.tier)) : 'Precio ' + _esc(i.tier || 'A')), 'Q' + _fmtN(baseS, 2) + ' /u')
      + (i.recargo ? _filaCalc('Recargo / descuento', (i.recargo > 0 ? '+' : '') + _fmtN(i.recargo, 1) + ' %') : '')
      + _filaCalc('Precio aplicado', 'Q' + _fmtN(i.precioUnit, 2) + ' /u')
      + _filaCalc('Total Q', 'Q' + _fmtN(i.totalQ, 2));
  }
  return '<div class="cal-item">' + h + '</div>';
}

async function verCalculo(id){
  var c = _cotLocal(id) || {};
  toast('Abriendo cálculo…');
  try {
    var r = await _api('/mis/' + id);
    if (!r.ok) { toast(r.data.error || 'No se pudo abrir el cálculo', 'err'); return; }
    var q = r.data;
    if (!q.calculo || !q.calculo.length) { toast('Esta cotización no tiene hoja de cálculo guardada', 'err'); return; }
    _calc = { items: q.calculo, no: q.no_cotizacion, cliente: q.cliente || '', nit: q.cliente_nit || '', creada: q.created_at, version: q.precios_version, editada: new Date(q.updated_at) - new Date(q.created_at) > 60000, vendedor: q.vendedor_nombre || '' };
    document.getElementById('mcalTitle').textContent = 'Cálculo · ' + q.no_cotizacion;
    var editada = new Date(q.updated_at) - new Date(q.created_at) > 60000;
    document.getElementById('mcalBody').innerHTML =
      '<div class="cal-nota">Así se costeó al crearla el ' + _fechaCorta(q.created_at)
      + (q.precios_version ? ', con la lista de precios <b>v' + q.precios_version + '</b>' : '') + '.'
      + (editada ? ' Después se editó: las líneas actuales pueden diferir de este cálculo.' : '') + '</div>'
      + q.calculo.map(_htmlCalculoItem).join('');
    document.getElementById('mcalCopiar').innerHTML = _ic('copy') + ' Copiar al presupuesto';
    document.getElementById('modalCalculo').classList.remove('hidden');
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}

// PDF de la hoja de cálculo de toda la cotización (documento interno de costeo, para adjuntar). Usa la misma vista y el mismo
// generador de PDF que la vista previa: en computadora abre el diálogo de imprimir; en el celular, la hoja de compartir.
function _htmlCalculoPdf(c){
  var fila = function (k, v) { return '<tr><td style="padding:4px 0;color:#666;border-bottom:1px dashed #ddd;">' + k + '</td><td style="padding:4px 0;text-align:right;font-weight:700;border-bottom:1px dashed #ddd;">' + v + '</td></tr>'; };
  var usd = 0, q = 0, hayUsd = false;
  var bloques = c.items.map(function (i, n) {
    var h, esTela = i.tipo === 'tela';
    if (esTela) {
      var difiere = Math.abs((i.aCobFt || 0) - (i.aSolFt || 0)) > 0.05;
      var base = i.precioManual ? i.precioManual : (i.p / (1 + (i.recargo || 0) / 100));
      hayUsd = true; usd += i.tu || 0; q += i.totalQ || 0;
      h = '<b style="font-size:15px;color:#1a6b45;">' + (n + 1) + '. ' + _esc(i.nombre) + ' · ' + (i.modo === 'master' ? 'Rollo Master' : 'Confeccionado') + '</b><table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:6px;">'
        + fila('Ancho solicitado', _medida(i.aSolFt, i.aSolM, i.ua === 'm'))
        + fila('Ancho cobrado', _medida(i.aCobFt, i.aCobM, i.ua === 'm') + (difiere ? ' — ajustado' : ''))
        + fila('Largo por pieza', _medida(i.lFt, i.lM, i.ul === 'm'))
        + fila('Piezas', _fmtN(i.cant || 1, 0))
        + fila('Área por pieza', _fmtN(i.arCorte / m2De(i), 2) + ' m²')
        + fila('Área total facturada', _fmtN(i.ar / m2De(i), 2) + ' m²')
        + fila(i.precioManual ? 'Precio manual' : 'Precio de lista', '$' + _fmtN(base * m2De(i), 3) + ' /m²')
        + (i.recargo ? fila(i.recargo > 0 ? 'Recargo' : 'Descuento', _fmtN(Math.abs(i.recargo), 1) + ' %') : '')
        + fila('Precio aplicado', '$' + _fmtN(i.p * m2De(i), 3) + ' /m²')
        + fila('Total USD', '$' + _fmtN(i.tu, 2))
        + (i.tc ? fila('Tipo de cambio', 'Q' + _fmtN(i.tc, 2) + ' por US$1') + fila('Total Q', 'Q' + _fmtN(i.totalQ, 2)) : '') + '</table>';
    } else {
      var baseS = i.precioManual ? i.precioManual : (i.precioUnit / (1 + (i.recargo || 0) / 100));
      q += i.totalQ || 0;
      h = '<b style="font-size:15px;color:#1a6b45;">' + (n + 1) + '. ' + _esc(i.nombre) + (i.medidas ? ' (' + _esc(i.medidas) + ')' : '') + '</b><table style="width:100%;border-collapse:collapse;font-size:13px;margin-top:6px;">'
        + fila('Cantidad', _fmtN(i.cantidad, 0) + ' u')
        + fila(i.precioManual ? 'Precio manual' : (i.listaNombre ? 'Lista ' + _esc(i.listaNombre) + ' · ' + _esc(tierLabel(i.tier)) : 'Precio ' + _esc(i.tier || 'A')), 'Q' + _fmtN(baseS, 2) + ' /u')
        + (i.recargo ? fila(i.recargo > 0 ? 'Recargo' : 'Descuento', _fmtN(Math.abs(i.recargo), 1) + ' %') : '')
        + fila('Precio aplicado', 'Q' + _fmtN(i.precioUnit, 2) + ' /u')
        + fila('Total Q', 'Q' + _fmtN(i.totalQ, 2)) + '</table>';
    }
    return '<div style="border-top:1px solid #ccc;padding:10px 0 4px;margin-bottom:6px;page-break-inside:avoid;">' + h + '</div>';
  }).join('');
  var tot = (hayUsd ? 'Total USD: $' + _fmtN(usd, 2) : '') + (hayUsd && q ? ' &nbsp;·&nbsp; ' : '') + (q ? 'Total Q: Q' + _fmtN(q, 2) : '');
  return '<div style="padding:32px;background:white;font-family:Arial,sans-serif;color:#1a1a1a;-webkit-print-color-adjust:exact;print-color-adjust:exact;">'
    + '<div style="display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:12px;border-bottom:1px solid #111;margin-bottom:14px;">'
    + '<div style="font-size:28px;font-weight:900;color:#1a6b45;">LGM<small style="display:block;font-size:12px;font-weight:400;color:#888;margin-top:4px;">Hoja de cálculo de la cotización</small></div>'
    + '<div style="text-align:right;"><div style="font-size:20px;font-weight:800;color:#1a6b45;">' + _esc(c.no) + '</div><div style="font-size:11px;color:#888;margin-top:4px;">Creada: ' + _fechaCorta(c.creada) + '</div></div></div>'
    + '<div style="padding:0 0 10px;margin-bottom:14px;border-bottom:1px solid #ccc;font-size:14px;"><b>' + _esc(c.cliente) + '</b>' + (c.nit ? ' · NIT ' + _esc(c.nit) : '')
    + (c.vendedor ? '<br><span style="color:#555;">Vendedor: ' + _esc(c.vendedor) + '</span>' : '')
    + (c.version ? '<br><span style="color:#555;">Lista de precios v' + c.version + '</span>' : '') + '</div>'
    + (c.editada ? '<div style="font-size:12px;color:#92400e;margin-bottom:12px;">La cotización se editó después de crearse: las líneas actuales pueden diferir de este cálculo.</div>' : '')
    + bloques
    + '<div style="margin-top:8px;padding:8px 0 0;border-top:1px solid #111;color:#111;font-size:16px;font-weight:700;text-align:right;">' + tot + '</div>'
    + '<div style="margin-top:24px;font-size:11px;color:#999;border-top:1px solid #eee;padding-top:10px;">Documento interno de costeo · LGM · La Gran Montaña</div></div>';
}
function imprimirCalculo(){
  if (!_calc) return;
  var c = _calc, ref = 'Calculo-' + c.no, html = _htmlCalculoPdf(c);
  var ov = document.createElement('div');
  ov.id = 'pdfOverlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#e8e8e8;overflow-y:auto;';
  var tb = document.createElement('div');
  tb.style.cssText = 'display:flex;gap:10px;align-items:center;padding:calc(env(safe-area-inset-top, 0px) + 10px) 16px 10px;position:sticky;top:0;background:#1a6b45;z-index:2;';
  var bC = document.createElement('button'); bC.textContent = '← Volver';
  bC.style.cssText = 'min-height:48px;padding:0 20px;background:rgba(255,255,255,0.2);color:white;border:none;border-radius:10px;font-weight:700;font-size:16px;cursor:pointer;';
  bC.onclick = function () { ov.remove(); };
  var bP = document.createElement('button'); bP.textContent = 'Imprimir / Guardar PDF';
  bP.style.cssText = 'min-height:48px;padding:0 20px;background:white;color:#1a6b45;border:none;border-radius:10px;font-weight:700;font-size:16px;cursor:pointer;flex:1;';
  bP.onclick = function () { imprimirPdfLocal(html, ref, bP); };
  tb.appendChild(bC); tb.appendChild(bP); ov.appendChild(tb);
  var body = document.createElement('div');
  body.style.cssText = 'max-width:800px;margin:16px auto;background:white;box-shadow:0 2px 12px rgba(0,0,0,0.15);';
  body.innerHTML = html; ov.appendChild(body);
  document.body.appendChild(ov);
}

// Vuelve a cargar esos cálculos en el presupuesto para ajustarlos con la calculadora (✎ en cada ítem).
function copiarCalculoAlPresupuesto(){
  if (!_calc) return;
  var ahora = Date.now();
  _calc.items.forEach(function(it){ CARRITO.push(Object.assign({}, it, { uid: ahora + Math.random(), addedAt: ahora })); });
  saveCarrito(); renderCarrito();
  var n = _calc.items.length;
  cerrarModalCalculo();
  abrirSeccion('cotizar', document.querySelector('#sidebar .nav-item'));
  toast(n + (n === 1 ? ' ítem copiado' : ' ítems copiados') + ' al presupuesto');
}

// ── Menú ⋮ (mismas acciones que el kebab de Cotizaciones en el ERP) ──
function _cotLocal(id){ return (_misCot || []).filter(function(x){ return x.id === id; })[0]; }
function abrirAcciones(id){
  var c = _cotLocal(id);
  if (!c) return;
  var it = function(ic, txt, fn, cls){ return '<button class="act-item' + (cls ? ' ' + cls : '') + '" onclick="cerrarAcciones();' + fn + '">' + _ic(ic) + '<span>' + txt + '</span></button>'; };
  var h = (c.puede_autorizar && c.editable ? it('check', 'Revisar', 'abrirEditar(' + id + ')') : '')
    + (c.editable ? it('edit', 'Editar', 'abrirEditar(' + id + ')') : it('eye', 'Ver', 'abrirEditar(' + id + ')'))
    + (c.editable ? it('calc', 'Calcular precios', 'calcularDesdeMenu(' + id + ')') : '')
    + (c.tiene_calculo ? it('calc', 'Ver cálculo', 'verCalculo(' + id + ')') : '')
    + it('file', 'Ver PDF', "accionPdf(" + id + ")")
    + (c.mia === false ? '' : (c.bloqueo_envio
        ? it('mail', 'Enviar al cliente — bloqueado', 'toast(' + JSON.stringify(c.bloqueo_envio).replace(/"/g, '&quot;') + ", 'err')", 'dis')
        : it('mail', 'Enviar al cliente / por correo', 'abrirReenviar(' + id + ')')));
  if (c.puede_autorizar) h += it('check', 'Autorizar tal como está', 'aprobarCotizacion(' + id + ')');
  if (c.mia !== false && /^(BORRADOR|PENDIENTE)$/i.test(String(c.estatus || ''))) h += it('mail', c.por_aprobar ? 'Pedir aprobación otra vez' : (c.estado_revision === 'DEVUELTA' ? 'Volver a pedir revisión' : 'Pedir aprobación'), 'pedirAprobacion(' + id + ')');
  if (c.puede_clonar) h += it('copy', 'Clonar', 'clonarCot(' + id + ')');
  if (c.puede_editar_estado || c.puede_eliminar) h += '<div class="act-sep"></div>';
  if (c.puede_editar_estado) h += it('sold', c.vendida ? 'Desmarcar vendida' : 'Marcar como vendida', 'marcarVendida(' + id + ')');
  if (c.puede_eliminar) h += it('trash', 'Eliminar', 'eliminarCotizacion(' + id + ')', 'danger');
  document.getElementById('accTitle').textContent = c.no_cotizacion + ' — ' + c.cliente;
  document.getElementById('accList').innerHTML = h;
  document.getElementById('modalAcciones').classList.remove('hidden');
}
// Revisor: aprueba una cotización que le pidieron aprobar
async function aprobarCotizacion(id){
  var c = _cotLocal(id) || {};
  if (!confirm('¿Autorizar tal como está la cotización ' + (c.no_cotizacion || '') + ' de ' + (c.cliente || '') + ' por ' + _fmtMoneda(c.total, c.moneda) + '? Quedará como «Revisado y autorizado por» tu nombre.')) return;
  toast('Autorizando…');
  try {
    var r = await _api('/mis/' + id + '/autorizar', { method: 'POST', body: {} });
    if (!r.ok) { toast(r.data.error || 'No se pudo aprobar', 'err'); return; }
    toast(r.data.estatus === 'APROBADA' ? 'Cotización autorizada. Le avisamos al vendedor.' : 'Tu autorización quedó registrada (' + r.data.actual + '/' + r.data.requeridas + ')');
    _misCot = null; cargarMisCotizaciones(true);
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}
function abrirDevolver(){
  if (!_edit || !_edit.revisor) return;
  document.getElementById('devNota').value = '';
  document.getElementById('modalDevolver').classList.remove('hidden');
  setTimeout(function(){ document.getElementById('devNota').focus(); }, 60);
}
function cerrarDevolver(){ document.getElementById('modalDevolver').classList.add('hidden'); }
async function devolverCotizacion(){
  if (!_edit) return;
  var nota = document.getElementById('devNota').value.trim();
  if (nota.length < 3) { toast('Escribe qué hay que corregir', 'err'); document.getElementById('devNota').focus(); return; }
  var id = _edit.id, autor = _edit.autor || 'el vendedor', btn = document.getElementById('btnDevEnviar');
  btn.disabled = true; var t0 = btn.textContent; btn.textContent = 'Devolviendo…';
  try {
    var r = await _api('/mis/' + id + '/devolver', { method: 'POST', body: { nota: nota } });
    if (!r.ok) { toast(r.data.error || 'No se pudo devolver', 'err'); return; }
    cerrarDevolver(); cerrarModalEditar();
    toast('Devuelta a ' + autor + ' con tu comentario');
    _misCot = null; cargarMisCotizaciones(true);
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
  finally { btn.disabled = false; btn.textContent = t0; }
}
async function aprobarDesdeEditor(){
  if (!_edit) return;
  var id = _edit.id;
  if (!confirm('¿Autorizar la cotización ' + _edit.no + ' tal como está? Quedará como «Revisado y autorizado por» tu nombre.')) return;
  toast('Aprobando…');
  try {
    var r = await _api('/mis/' + id + '/autorizar', { method: 'POST', body: {} });
    if (!r.ok) { toast(r.data.error || 'No se pudo aprobar', 'err'); return; }
    cerrarModalEditar();
    toast(r.data.estatus === 'APROBADA' ? 'Cotización aprobada. Le avisamos al vendedor.' : 'Tu aprobación quedó registrada (' + r.data.actual + '/' + r.data.requeridas + ')');
    _misCot = null; cargarMisCotizaciones(true);
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}
// Autor: pide (o vuelve a pedir) la aprobación de una cotización ya guardada
async function pedirAprobacion(id){
  var rs = await _cargarRevisores();
  if (!rs.length) { toast('No hay revisores disponibles', 'err'); return; }
  var enviar = async function(rid){
    toast('Pidiendo aprobación…');
    try {
      var r = await _api('/mis/' + id + '/pedir-aprobacion', { method: 'POST', body: { autorizador_id: rid } });
      if (!r.ok) { toast(r.data.error || 'No se pudo pedir la aprobación', 'err'); return; }
      toast('Aprobación pedida a ' + r.data.aprobacion_solicitada_a);
      _misCot = null; cargarMisCotizaciones(true);
    } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
  };
  if (rs.length === 1) { enviar(rs[0].id); return; }
  LGM.picker({ titulo: '¿Quién la revisa?', opciones: rs.map(function(u){ return { valor: String(u.id), texto: u.nombre }; }), buscar: false, alElegir: function(v){ enviar(parseInt(v, 10)); } });
}
function cerrarAcciones(){ document.getElementById('modalAcciones').classList.add('hidden'); }

// PDF por enlace firmado (https real): los navegadores móviles abren mal los blob:/ventanas en blanco.
// El enlace dura 10 min y solo sirve para esta cotización; se abre con un toque directo del usuario.
function cerrarModalPdf(){ document.getElementById('modalPdf').classList.add('hidden'); }
async function accionPdf(id, modo){
  var c = _cotLocal(id) || {};
  toast('Preparando PDF…');
  // La ventana se abre YA, dentro del toque del usuario (los navegadores bloquean ventanas abiertas después de un await)
  var w = modo ? null : window.open('', '_blank');
  try {
    var r = await _api('/mis/' + id + '/pdf-link', { method: 'POST' });
    if (!r.ok) { if (w) w.close(); toast(r.data.error || 'No se pudo preparar el PDF', 'err'); return; }
    // El nombre del archivo va como último tramo del enlace (igual al que se descarga en el PFS): el visor del teléfono y «Guardar» lo usan
    var url = COT_API_BASE + '/api/ventas/cotizaciones-publicas/pdf/' + r.data.token + (r.data.archivo ? '/' + encodeURIComponent(r.data.archivo) : '');
    // Abre el PDF directo en la pestaña ya creada. Si el navegador bloqueó la ventana, cae al panel de respaldo de abajo.
    if (w) { w.location.href = url; return; }
    var imprimir = modo === 'imprimir';
    document.getElementById('mpdfTitle').textContent = (imprimir ? 'Imprimir ' : 'Descargar ') + (c.no_cotizacion || 'cotización');
    var abrir = document.getElementById('mpdfAbrir'), desc = document.getElementById('mpdfDescargar');
    abrir.href = url;
    abrir.innerHTML = imprimir ? _ic('print') + ' Abrir para imprimir' : _ic('eye') + ' Abrir PDF';
    desc.href = url + '?descargar=1';
    if (r.data.archivo) desc.setAttribute('download', r.data.archivo);
    desc.innerHTML = _ic('download') + ' Descargar PDF';
    // La acción pedida va primero y resaltada
    abrir.className = 'btn btn-block ' + (imprimir ? 'btn-success' : 'btn-ghost');
    desc.className = 'btn btn-block ' + (imprimir ? 'btn-ghost' : 'btn-success');
    document.getElementById('modalPdf').classList.remove('hidden');
  } catch (e) {
    if (w) w.close();
    if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err');
  }
}

async function clonarCot(id){
  var c = _cotLocal(id);
  if (!c || !confirm('¿Clonar ' + c.no_cotizacion + '? Se crea un nuevo borrador con otro folio para que lo edites.')) return;
  try {
    var r = await _api('/mis/' + id + '/clonar', { method: 'POST' });
    if (!r.ok) { toast(r.data.error || 'No se pudo clonar', 'err'); return; }
    toast('Clonada como ' + r.data.no_cotizacion);
    await cargarMisCotizaciones(true);
    abrirEditar(r.data.id);
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}
async function marcarVendida(id){
  var c = _cotLocal(id);
  if (!c) return;
  try {
    var r = await _api('/mis/' + id + '/vendida', { method: 'POST', body: { vendida: !c.vendida } });
    if (!r.ok) { toast(r.data.error || 'No se pudo actualizar', 'err'); return; }
    c.vendida = r.data.vendida;
    renderMisCotizaciones();
    toast(c.vendida ? 'Marcada como vendida' : 'Marca de vendida quitada');
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}
async function eliminarCotizacion(id){
  var c = _cotLocal(id);
  if (!c || !confirm('¿Eliminar ' + c.no_cotizacion + ' de ' + c.cliente + '? No se puede deshacer.')) return;
  try {
    var r = await _api('/mis/' + id + '/eliminar', { method: 'POST' });
    if (!r.ok) { toast(r.data.error || 'No se pudo eliminar', 'err'); return; }
    _misCot = _misCot.filter(function(x){ return x.id !== id; });
    renderMisCotizaciones();
    toast('Cotización eliminada');
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}

// ── Editor de una cotización existente ──
var _edit = null;

async function abrirEditar(id){
  toast('Cargando cotización…');
  try {
    var r = await _api('/mis/' + id);
    if (!r.ok) { toast(r.data.error || 'No se pudo abrir la cotización', 'err'); return; }
    var q = r.data;
    _edit = { exterior: !!q.cliente_exterior, id: q.id, no: q.no_cotizacion, estatus: q.estatus, editable: q.editable, puedeAutorizar: !!q.puede_autorizar, revisor: !!(q.puede_autorizar && q.editable && q.mia === false), autor: q.creado_por_nombre || '', moneda: q.moneda, base: q.updated_at, codCliente: q.cod_cliente || null, creado: q.created_at, version: q.precios_version, items: q.items, calculo: (q.calculo && q.calculo.length) ? q.calculo : null };
    var ro = !q.editable;
    document.getElementById('medTitle').textContent = (_edit.revisor ? 'Revisar ' : ro ? 'Ver ' : 'Editar ') + q.no_cotizacion;
    var est = String(q.estatus || '').toUpperCase();
    var fechaRev = function(v){ return _esc(_fechaCorta(v)); };
    var accRev = { SOLICITADA: 'Pidió revisión', EDITADA: 'Editó', AUTORIZADA: 'Autorizó', DEVUELTA: 'Devolvió' };
    var linea = (q.revisiones || []).map(function(r){
      return '<div class="rev-linea"><b>' + _esc(accRev[r.accion] || r.accion) + '</b> · ' + _esc(r.usuario || '') + ' <small>' + fechaRev(r.created_at) + '</small>'
        + (r.nota ? '<small>«' + _esc(r.nota) + '»</small>' : '') + (r.cambios && r.cambios.length ? '<small>' + r.cambios.map(_esc).join('<br>') + '</small>' : '') + '</div>';
    }).join('');
    var historia = linea ? '<details style="margin:6px 0"><summary style="font-weight:700;font-size:16px;color:#1a6b45">Historial de la revisión (' + q.revisiones.length + ')</summary>' + linea + '</details>' : '';
    var aprTxt = (_edit.revisor
      ? '<div class="res-warn" style="border-color:#1a6b45;background:#e8f3ec"><strong style="color:#14573a">Estás revisando la cotización de ' + _esc(q.creado_por_nombre || 'otro vendedor') + '.</strong> Corrige precios, líneas o condiciones si hace falta. Con «Guardar y autorizar» queda como versión final y la leyenda dirá «Revisado y autorizado por ' + _esc((_cargarSesion() || {}).nombre || 'tu nombre') + '».</div>'
      : (q.puede_autorizar ? '<div class="res-warn" style="border-color:#1a6b45;background:#e8f3ec"><strong style="color:#14573a">Espera tu autorización.</strong> Revisa los datos, los precios y el cálculo y, si todo está bien, toca «Autorizar tal como está».</div>'
      : (q.aprobado_por_nombre ? '<div class="res-warn" style="border-color:#1a6b45;background:#e8f3ec"><strong style="color:#14573a">Revisado y autorizado por ' + _esc(q.aprobado_por_nombre) + '</strong>' + (q.aprobado_at ? ' · ' + _esc(_fechaCorta(q.aprobado_at)) : '') + '</div>'
      : (q.estado_revision === 'EN_REVISION' ? '<div class="res-warn" style="border-color:#c26a00;background:#fff3e0"><strong style="color:#8a4b00">En revisión' + (q.autorizador_nombre ? ' de ' + _esc(q.autorizador_nombre) : '') + '.</strong> Si la cambias, el revisor la verá de nuevo. No puede enviarse al cliente hasta que la autoricen.</div>'
      : (q.estado_revision === 'DEVUELTA' ? '<div class="rev-nota"><b>Devuelta por ' + _esc(q.revision_devuelta_por_nombre || 'el revisor') + ':</b> ' + _esc(q.revision_devuelta_nota || '') + '<br><small>Corrígela y guarda: se vuelve a enviar a revisión.</small></div>' : ''))))) + historia;
    document.getElementById('medAviso').innerHTML = aprTxt + (ro
      ? '<div class="res-warn"><strong>Solo lectura.</strong> Esta cotización está ' + _esc(est.toLowerCase()) + (q.fel_numero ? ' y facturada' : '') + ', así que ya no puede cambiar de monto. Puedes verla, descargarla y reenviarla.</div>'
      : '<div class="res-warn" style="border-color:#1a6b45"><strong style="color:#1a6b45">Editando el folio ' + _esc(q.no_cotizacion) + '.</strong> Al guardar se actualiza esta misma cotización (no se crea otra).'
        + ((est === 'APROBADA' || est === 'PENDIENTE') ? '<br><strong>Estaba ' + _esc(est.toLowerCase()) + ':</strong> volverá a borrador y requerirá autorización de nuevo.' : '') + '</div>');
    if (_edit.revisor) document.getElementById('medAviso').innerHTML = aprTxt;
    else if (ro && q.mia === false) document.getElementById('medAviso').innerHTML = aprTxt + '<div class="res-warn"><strong>Solo lectura.</strong> Cotización elaborada por ' + _esc(q.creado_por_nombre || 'otro vendedor') + (q.vendedor_nombre ? ' · Vendedor: ' + _esc(q.vendedor_nombre) : '') + '.</div>';
    var eb = document.getElementById('medExtBox');
    if (eb) {
      eb.hidden = !q.cliente_exterior;
      if (q.cliente_exterior) {
        var sel = document.getElementById('medPais');
        (window.extPaises ? extPaises() : Promise.resolve([])).then(function(ps){
          sel.innerHTML = ps.map(function(p){ return '<option value="' + _esc(p.nombre) + '">' + _esc(p.nombre) + '</option>'; }).join('');
          if (q.pais && !ps.some(function(p){ return p.nombre === q.pais; })) sel.innerHTML += '<option value="' + _esc(q.pais) + '">' + _esc(q.pais) + '</option>';
          sel.value = q.pais || '';
        });
        document.getElementById('medIncoterm').value = q.incoterm || '';
        document.getElementById('medDireccion').value = q.cliente_direccion || '';
      }
    }
    document.getElementById('medCliente').value = q.cliente || '';
    document.getElementById('medNit').value = q.cliente_nit || '';
    if (window.vendedorPreparar) vendedorPreparar('med', q.vendedor_id);
    document.getElementById('medClienteCorreo').value = q.cliente_correo || '';
    document.getElementById('medContacto').value = q.cliente_contacto || '';
    document.getElementById('medTelefono').value = q.cliente_telefono || '';
    document.getElementById('medConIva').checked = q.con_iva !== false;
    document.getElementById('medFormaEntrega').value = q.forma_entrega || '';
    document.getElementById('medLugarEntrega').value = q.lugar_entrega || '';
    document.getElementById('medTiempoEntrega').value = q.tiempo_entrega || '';
    document.getElementById('medFormaPago').value = q.forma_pago || '';
    document.getElementById('medComentarios').value = q.comentarios_adicionales || '';
    ['medPais', 'medIncoterm', 'medDireccion', 'medCliente', 'medNit', 'medContacto', 'medTelefono', 'medClienteCorreo', 'medConIva', 'medFormaEntrega', 'medLugarEntrega', 'medTiempoEntrega', 'medFormaPago', 'medComentarios']
      .forEach(function(i){ document.getElementById(i).disabled = ro; });
    document.getElementById('medAddLinea').classList.toggle('hidden', ro);
    document.getElementById('btnMedGuardarEnviar').classList.toggle('hidden', ro || _edit.revisor);
    document.getElementById('btnMedGuardar').classList.toggle('hidden', ro);
    document.getElementById('btnMedGuardar').textContent = _edit.revisor ? 'Solo guardar cambios' : 'Guardar sin enviar';
    document.getElementById('btnMedAutorizarGuardar').classList.toggle('hidden', !_edit.revisor);
    document.getElementById('btnMedDevolver').classList.toggle('hidden', !_edit.revisor);
    document.getElementById('btnMedCalcular').classList.toggle('hidden', ro);
    document.getElementById('btnMedReenviar').classList.toggle('hidden', !ro || q.mia === false);   // reenviar solo el autor
    document.getElementById('btnMedAprobar').classList.toggle('hidden', !q.puede_autorizar || _edit.revisor);
    medRender();
    document.getElementById('modalEditar').classList.remove('hidden');
  } catch (e) {
    if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err');
  }
}
function cerrarModalEditar(){ document.getElementById('modalEditar').classList.add('hidden'); _edit = null; }

// ── Calcular precios desde el editor y volver a él ──
// Qué cotización se está recalculando se guarda en localStorage (sobrevive a recargar). El cálculo vive en CARRITO.
var RECALC_KEY = 'COT_RECALC';
function _recalcLeer(){ try { return JSON.parse(localStorage.getItem(RECALC_KEY) || 'null'); } catch (e) { return null; } }
function _recalcGuardar(v){ try { if (v) localStorage.setItem(RECALC_KEY, JSON.stringify(v)); else localStorage.removeItem(RECALC_KEY); } catch (e) {} }

// Carga el cálculo de una cotización en la calculadora y lleva al usuario a «Cotizar»
function irACalcular(q){
  var msg = q.calculo
    ? 'El presupuesto actual se reemplazará por el cálculo de ' + q.no + '. ¿Continuar?'
    : 'Esta cotización no tiene cálculo guardado: el presupuesto actual se vaciará. ¿Continuar?';
  if (CARRITO.length && !confirm(msg)) return;
  var ahora = Date.now();
  CARRITO = (q.calculo || []).map(function(i){ return Object.assign({}, i, { uid: ahora + Math.random(), addedAt: ahora }); });
  saveCarrito(); renderCarrito();
  _recalcGuardar({ id: q.id, no: q.no });
  cerrarModalEditar();
  abrirSeccion('cotizar', document.querySelector('#sidebar .nav-item'));
  renderBannerRecalc();
  toast(q.calculo ? 'Cálculo de ' + q.no + ' cargado: ajusta los precios' : 'Arma el presupuesto desde cero');
}
async function calcularDesdeMenu(id){
  try {
    var r = await _api('/mis/' + id);
    if (!r.ok) { toast(r.data.error || 'No se pudo abrir la cotización', 'err'); return; }
    irACalcular({ id: id, no: r.data.no_cotizacion, calculo: (r.data.calculo && r.data.calculo.length) ? r.data.calculo : null });
  } catch (e) { if (!e.handled) toast('Sin conexión al sistema — revisa tu internet', 'err'); }
}
function calcularDesdeEditor(){
  if (!_edit || !_edit.editable) return;
  irACalcular({ id: _edit.id, no: _edit.no, calculo: _edit.calculo });
}

// Aviso fijo arriba de «Cotizar» mientras hay un recálculo pendiente
function renderBannerRecalc(){
  var viejo = document.getElementById('recalcBanner');
  if (viejo) viejo.remove();
  var rc = _recalcLeer(), sec = document.getElementById('cotizar');
  if (!rc || !sec) return;
  var b = document.createElement('div');
  b.id = 'recalcBanner';
  b.className = 'res-warn';
  b.style.cssText = 'border-color:#1a6b45;background:#e8f3ec';
  b.innerHTML = '<strong style="color:#14573a">Calculando precios de ' + _esc(rc.no) + '.</strong> Ajusta el presupuesto y luego toca «Volver a la edición» para pasar los precios a la cotización.'
    + '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px"><button type="button" class="btn btn-success btn-sm" onclick="volverAEditorDesdeCalc()">' + _ic('check') + ' Volver a la edición</button>'
    + '<button type="button" class="btn btn-ghost btn-sm" onclick="cancelarRecalc()">Cancelar</button></div>';
  sec.insertBefore(b, sec.firstChild);
}
function cancelarRecalc(){ _recalcGuardar(null); renderBannerRecalc(); toast('Recálculo cancelado: la cotización no cambió'); }

// Vuelve al editor de la cotización con las líneas del cálculo nuevo (sin guardar todavía)
async function volverAEditorDesdeCalc(){
  var rc = _recalcLeer();
  if (!rc) { renderBannerRecalc(); return; }
  if (!CARRITO.length) { toast('El presupuesto está vacío: agrega al menos un ítem', 'err'); return; }
  var est = _estadoEnvio();
  if (est.bloqueo) { abrirModalEnviarReal(); toast('Resuelve los avisos del resumen y vuelve a intentar', 'err'); return; }
  var items = est.armado.items.map(function(it){ return { descripcion: it.descripcion, unidad: it.unidad || 'UNIDAD', cantidad: it.cantidad, precio_unitario: it.precio_unitario }; });
  var calculo = CARRITO.map(function(i){ var o = {}; Object.keys(i).forEach(function(k){ if (k !== 'uid' && k !== 'addedAt') o[k] = i[k]; }); return o; });
  await abrirEditar(rc.id);
  if (!_edit || _edit.id !== rc.id) return;   // no se pudo abrir (abrirEditar ya avisó)
  if (!_edit.editable) {
    cerrarModalEditar(); _recalcGuardar(null); renderBannerRecalc();
    toast('Esta cotización ya no se puede editar', 'err');
    return;
  }
  _edit.items = items;
  _edit.calculo = calculo;
  _edit.moneda = est.armado.moneda || _edit.moneda;
  medRender();
  document.getElementById('medAviso').insertAdjacentHTML('afterbegin', '<div class="res-warn" style="border-color:#1a6b45;background:#e8f3ec"><strong style="color:#14573a">Precios recalculados.</strong> Las líneas son las del cálculo nuevo. Revísalas y toca «Guardar»: reemplazan a las anteriores.</div>');
}

// Al cargar la página: si quedó un recálculo pendiente, mostrar el aviso
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderBannerRecalc);
else renderBannerRecalc();

function medRender(){
  var ro = !_edit.editable, dis = ro ? 'disabled' : '';
  var fijo = !ro && !!_edit.calculo;   // con cálculo guardado, el precio sale de la calculadora
  var hint = document.getElementById('medHintPrecios');
  if (hint) hint.textContent = ro ? '' : (fijo
    ? 'Precios del cálculo. Para cambiarlos, toca Calcular precios.'
    : 'Sin cálculo guardado: precios manuales. Toca Calcular precios para armarlos con la calculadora.');
  // Detalle del cálculo solo si cada línea tiene su tela calculada (mismo número de líneas)
  var calcs = (_edit.calculo && _edit.calculo.length === _edit.items.length) ? _edit.calculo : null;
  document.getElementById('medItems').innerHTML = _edit.items.map(function(it, i){
    var c = calcs ? calcs[i] : null;
    var det = (c && c.tipo === 'tela') ? '<div class="ed-calc">' + medDetalleCalc(c, _edit) + '</div>' : '';
    return '<div class="ed-line">'
      + '<div class="ed-lhead"><span>Línea ' + (i + 1) + '</span>'
      + (ro ? '' : '<button type="button" class="ed-x-sm" onclick="medQuitar(' + i + ')" aria-label="Quitar línea">×</button>') + '</div>'
      + '<textarea rows="2" placeholder="Ej: Saco rojo 28x44 110 g" ' + dis + ' oninput="medSet(' + i + ',\'descripcion\',this.value);medAutosize(this)">' + _esc(it.descripcion) + '</textarea>'
      + det
      + '<div class="ed-nums">'
      + '<label>Cant.<input type="number" inputmode="decimal" step="any" min="0" value="' + it.cantidad + '" placeholder="Ej: 120" ' + dis + ' oninput="medSet(' + i + ',\'cantidad\',this.value)"></label>'
      + '<label>Unidad<input type="text" list="medUomLista" maxlength="20" autocomplete="off" placeholder="Ej: UNIDAD" value="' + _esc(it.unidad || 'UNIDAD') + '" ' + dis + ' oninput="medSet(' + i + ',\'unidad\',this.value)"></label>'
      + '<label>Precio<input type="number" inputmode="decimal" step="any" min="0" value="' + (fijo ? (Math.round((+it.precio_unitario || 0) * 100) / 100).toFixed(2) : it.precio_unitario) + '" placeholder="Ej: 45.00" ' + (dis || (fijo ? 'readonly' : '')) + ' class="' + (fijo ? 'ed-locked' : '') + '" oninput="medSet(' + i + ',\'precio_unitario\',this.value)"></label>'
      + '<span class="ed-sub" id="medLT' + i + '">' + _fmtMoneda(it.cantidad * it.precio_unitario, _edit.moneda) + '</span>'
      + '</div></div>';
  }).join('');
  // Después de mostrar el modal: oculto, scrollHeight vale 0 y el texto quedaría cortado
  requestAnimationFrame(function(){ document.querySelectorAll('#medItems textarea').forEach(medAutosize); });
  medRecalcular();
}
function medAutosize(t){ t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
// Lo que el revisor necesita para validar un precio de tela: anchos, área y precio por m²
function medDetalleCalc(c, ed){
  var m2 = m2De(c), piezas = c.cant || 1;
  var fila = function(k, v){ return '<span>' + k + '</span><span>' + v + '</span>'; };
  return fila('Ancho pedido', _medida(c.aSolFt, c.aSolM, c.ua === 'm'))
    + fila('Ancho cobrado', _medida(c.aCobFt, c.aCobM, c.ua === 'm'))
    + (c.armado ? fila('Armado con rollos', _esc(c.armado.txt)) : '')
    + fila('Largo por pieza', _medida(c.lFt, c.lM, c.ul === 'm'))
    + fila('Área por pieza', _fmtN((c.arCorte || 0) / m2, 2) + ' m²')
    + fila('Piezas', _fmtN(piezas, 0))
    + fila('Precio por m²', '$' + _fmtN((c.p || 0) * m2, 3))
    + medFilaVsLista(c, m2)
    + (c.tc ? fila('Tipo de cambio', 'Q' + _fmtN(c.tc, 4) + ' por US$') : fila('Moneda', 'US$'))
    + fila('Fecha del cálculo', ed && ed.creado ? _esc(_fechaCorta(ed.creado)) : '—')
    + (ed && ed.version ? fila('Lista de precios', 'v' + ed.version) : '');
}
// % del precio aplicado frente a la lista por m². Sin precio manual, la lista guardada es p/(1+recargo);
// con precio manual no hay lista guardada, así que se compara contra la lista de hoy (marcado como «hoy»).
function medFilaVsLista(c, m2){
  var lista = null, hoy = false;
  if (c.precioManual) {
    var t = TELAS.find(function(x){ return x.id === c.telaId; });
    lista = t ? (c.modo === 'master' ? t.pm : t.pc) : null; hoy = true;
  } else {
    lista = (c.p || 0) / (1 + (c.recargo || 0) / 100);
  }
  if (!lista) return '';
  var pct = ((c.p || 0) / lista - 1) * 100;
  var txt = Math.abs(pct) < 0.05 ? 'En lista' : (pct > 0 ? '+' : '−') + _fmtN(Math.abs(pct), 1) + ' %';
  return '<span>Precio de lista' + (hoy ? ' (hoy)' : '') + '</span><span>$' + _fmtN(lista * m2, 3) + '</span>'
    + '<span>Vs p/lista</span><span>' + txt + '</span>';
}
function medSet(i, k, v){
  _edit.items[i][k] = (k === 'descripcion' || k === 'unidad') ? v : (parseFloat(v) || 0);
  var lt = document.getElementById('medLT' + i);
  if (lt) lt.textContent = _fmtMoneda(_edit.items[i].cantidad * _edit.items[i].precio_unitario, _edit.moneda);
  medRecalcular();
}
function medQuitar(i){
  if (_edit.items.length <= 1) { toast('La cotización necesita al menos un ítem', 'err'); return; }
  _edit.items.splice(i, 1);
  medRender();
}
function medAgregarLinea(){
  _edit.items.push({ descripcion: '', unidad: 'UNIDAD', cantidad: 1, precio_unitario: 0 });
  medRender();
}
function medRecalcular(){
  if (!_edit) return;
  var t = _edit.items.reduce(function(a, it){ return a + (it.cantidad || 0) * (it.precio_unitario || 0); }, 0);
  document.getElementById('medTotal').textContent = _fmtMoneda(t, _edit.moneda) + (document.getElementById('medConIva').checked ? ' (IVA incluido)' : ' (sin IVA)');
}

async function guardarEdicion(reenviar, autorizar){
  if (!_edit || !_edit.editable) return;
  var comoRevisor = !!_edit.revisor, autorNombre = _edit.autor || '', idEd = _edit.id;
  if (autorizar && !confirm('¿Guardar los cambios y autorizar la cotización ' + _edit.no + '? Quedará como «Revisado y autorizado por» tu nombre.')) return;
  var cliente = document.getElementById('medCliente').value.trim();
  var correo = document.getElementById('medClienteCorreo').value.trim();
  if (!cliente) { toast('Ingresa el nombre del cliente', 'err'); return; }
  if (_edit.exterior && (!document.getElementById('medPais').value || !document.getElementById('medIncoterm').value.trim())) { toast('Cliente del exterior: indica el país y el Incoterm', 'err'); return; }
  if (correo && !_emailValido(correo)) { toast('El correo del cliente no es válido', 'err'); return; }
  var vendedorEd = window.vendedorElegido ? vendedorElegido('med') : null;
  if (!vendedorEd) { toast('Elige el vendedor de esta cotización', 'err'); return; }
  var contacto = document.getElementById('medContacto').value.trim();
  var telefono = document.getElementById('medTelefono').value.trim();
  if (!contacto) { toast('Ingresa la atención: con quién se cotiza', 'err'); document.getElementById('medContacto').focus(); return; }
  if (!correo && !telefono) { toast('Ingresa el correo o el teléfono del contacto', 'err'); document.getElementById('medTelefono').focus(); return; }
  _edit.items.forEach(function(it){ it.unidad = String(it.unidad || '').trim().toUpperCase() || 'UNIDAD'; });
  var items = _edit.items.filter(function(it){ return String(it.descripcion).trim() && it.cantidad > 0; });
  if (!items.length) { toast('Agrega al menos un ítem con descripción y cantidad', 'err'); return; }
  if (items.length !== _edit.items.length && !confirm('Hay líneas vacías o con cantidad 0; se descartarán al guardar. ¿Continuar?')) return;
  var btns = [document.getElementById('btnMedGuardarEnviar'), document.getElementById('btnMedGuardar'), document.getElementById('btnMedAutorizarGuardar')];
  var textos = btns.map(function(b){ return b.textContent; });
  btns.forEach(function(b){ b.disabled = true; b.textContent = 'Guardando…'; });
  try {
    var r = await _api('/mis/' + _edit.id + '/editar', { method: 'POST', body: {
      cliente: cliente, cliente_nit: _edit.exterior ? String(document.getElementById('medNit').value || '').trim().replace(/^c\.?f\.?$/i, '') : _nitONormal(document.getElementById('medNit').value), cod_cliente: _edit.codCliente || undefined,
      cliente_exterior: _edit.exterior ? true : undefined, pais: _edit.exterior ? document.getElementById('medPais').value : undefined,
      incoterm: _edit.exterior ? document.getElementById('medIncoterm').value.trim() : undefined, cliente_direccion: _edit.exterior ? document.getElementById('medDireccion').value.trim() : undefined,
      cliente_correo: correo, cliente_contacto: contacto, cliente_telefono: telefono, vendedor_id: vendedorEd,
      moneda: _edit.moneda, con_iva: document.getElementById('medConIva').checked,
      items: items,
      calculo: _edit.calculo || undefined,   // solo si se recalcularon precios en la calculadora
      forma_entrega: document.getElementById('medFormaEntrega').value.trim(),
      lugar_entrega: document.getElementById('medLugarEntrega').value.trim(),
      tiempo_entrega: document.getElementById('medTiempoEntrega').value.trim(),
      forma_pago: document.getElementById('medFormaPago').value.trim(),
      comentarios_adicionales: document.getElementById('medComentarios').value.trim(),
      base_updated_at: _edit.base, reenviar: comoRevisor ? false : reenviar, enviar_cliente: false, autorizar: autorizar ? true : undefined,
    } });
    if (!r.ok) { toast(r.data.error || 'No se pudo guardar', 'err'); return; }
    _recordarCliente({ nombre: cliente, nit: _nitONormal(document.getElementById('medNit').value), correo: correo, codigo: _edit.codCliente });
    _renderRecientes();
    cerrarModalEditar();
    var rcGuardado = _recalcLeer();
    if (rcGuardado && rcGuardado.id === idEd) { _recalcGuardar(null); renderBannerRecalc(); }
    _misCot = null;
    cargarMisCotizaciones(true);
    var sesion = _cargarSesion() || {};
    if (comoRevisor) {
      var nc = (r.data.cambios || []).length;
      toast(r.data.autorizada ? 'Autorizada' + (nc ? ' con ' + nc + (nc === 1 ? ' cambio' : ' cambios') : '') + '. Le avisamos a ' + (autorNombre || 'el vendedor') + '.' : 'Cambios guardados' + (nc ? ' (' + nc + ')' : '') + '. Sigue en tu revisión.');
    }
    else if (!reenviar && r.data.aprobacion_solicitada_a) toast('Cambios guardados y enviados a revisión de ' + r.data.aprobacion_solicitada_a);
    else if (!reenviar) toast('Cambios guardados en ' + r.data.no_cotizacion);
    else if (r.data.email_enviado === false) _mostrarConfirmacionCotReal('creada_sin_correo', { no_cotizacion: r.data.no_cotizacion, aviso: r.data.aviso });
    else _mostrarConfirmacionCotReal('ok', { titulo: 'Cotización actualizada', no_cotizacion: r.data.no_cotizacion, vendedorCorreo: sesion.correo, clienteCorreo: '', paraRevision: true });
  } catch (e) {
    if (!e.handled) toast('Sin conexión al sistema — revisa tu internet e intenta de nuevo', 'err');
  } finally {
    btns.forEach(function(b, i){ b.disabled = false; b.textContent = textos[i]; });
  }
}

// ── Reenviar tal como está ──
var _reenv = null;
function abrirReenviar(id, correoCliente){
  var q = (_misCot || []).filter(function(x){ return x.id === id; })[0];
  var sesion = _cargarSesion() || {};
  _reenv = { id: id, no: q ? q.no_cotizacion : (_edit && _edit.no) || '' };
  document.getElementById('mreTitle').textContent = 'Enviar ' + _reenv.no;
  document.getElementById('mreVendedor').textContent = sesion.correo || '(sin correo configurado)';
  document.getElementById('mreClienteCorreo').value = correoCliente != null ? correoCliente : ((q && q.cliente_correo) || '');
  document.getElementById('modalReenviar').classList.remove('hidden');
}
function cerrarModalReenviar(){ document.getElementById('modalReenviar').classList.add('hidden'); _reenv = null; }
function reenviarDesdeEditor(){
  var id = _edit.id, c = document.getElementById('medClienteCorreo').value.trim();
  cerrarModalEditar();
  abrirReenviar(id, c);
}
async function confirmarReenvio(){
  if (!_reenv) return;
  var correo = document.getElementById('mreClienteCorreo').value.trim();
  if (correo && !_emailValido(correo)) { toast('El correo del cliente no es válido', 'err'); return; }
  if (correo && !confirm('Se enviará la cotización ' + _reenv.no + ' a ' + correo + '. Una vez enviada no se puede deshacer. ¿Confirmas?')) return;
  var btn = document.getElementById('btnMreEnviar');
  var texto = btn.textContent;
  btn.disabled = true; btn.textContent = 'Enviando…';
  try {
    var r = await _api('/mis/' + _reenv.id + '/reenviar', { method: 'POST', body: { cliente_correo: correo } });
    if (!r.ok) { toast(r.data.error || 'No se pudo reenviar', 'err'); return; }
    var no = _reenv.no;
    cerrarModalReenviar();
    _mostrarConfirmacionCotReal('ok', { titulo: r.data.copia_a ? 'Cotización enviada' : 'Cotización enviada a tu correo', no_cotizacion: no, vendedorCorreo: r.data.enviada_a, clienteCorreo: r.data.copia_a || '' });
  } catch (e) {
    if (!e.handled) toast('Sin conexión al sistema — revisa tu internet e intenta de nuevo', 'err');
  } finally {
    btn.disabled = false; btn.textContent = texto;
  }
}

// ── Borradores locales (botón Guardar del presupuesto + envíos anteriores a esta versión) ──
function eliminarCot(i){
  var h = JSON.parse(localStorage.getItem('cotizaciones') || '[]');
  h.splice(i, 1);
  localStorage.setItem('cotizaciones', JSON.stringify(h));
  refrescarHistorial();
}
function duplicarCot(i){
  var h = JSON.parse(localStorage.getItem('cotizaciones') || '[]');
  var c = h[i];
  if (!c || !Array.isArray(c.items)) return;
  var ahora = Date.now();
  c.items.forEach(function(it){ CARRITO.push(Object.assign({}, it, { uid: ahora + Math.random(), addedAt: ahora })); });
  saveCarrito(); renderCarrito();
  document.getElementById('cotCliente').value = c.cliente && c.cliente !== 'Sin cliente' ? c.cliente : '';
  _clienteSel = null;
  abrirSeccion('cotizar', document.querySelector('#sidebar .nav-item'));
  toast('Ítems copiados al presupuesto');
}

refrescarHistorial = function(){
  cargarMisCotizaciones(false);
  var h = JSON.parse(localStorage.getItem('cotizaciones') || '[]');
  var el = document.getElementById('historialList');
  if (!h.length) { el.innerHTML = '<p class="muted">No hay borradores locales.</p>'; return; }
  var html = '';
  for (var i = h.length - 1; i >= 0; i--) {
    var c = h[i];
    var nItems = Array.isArray(c.items) ? c.items.length : (c.items || 0);
    var totalLabel = (c.totalQ && c.totalQ > 0) ? 'Q' + Number(c.totalQ).toFixed(2) : (c.totalUSD ? '$' + Number(c.totalUSD).toFixed(2) + ' USD' : 'Q' + (c.total || '0'));
    html += '<div class="item-card" style="flex-wrap:wrap">'
      + '<div class="item-info"><strong>' + _esc(c.ref || '') + ' - ' + _esc(c.cliente) + '</strong>'
      + '<small>' + _esc(c.fecha) + ' - ' + nItems + ' item(s)</small></div>'
      + '<div style="text-align:right;margin-right:8px;"><strong style="color:#1a6b45;font-size:15px">' + totalLabel + '</strong></div>'
      + '<div class="actions">'
      + (Array.isArray(c.items) ? '<button class="btn btn-warning btn-sm" onclick="duplicarCot(' + i + ')">Copiar al presupuesto</button>' : '')
      + '<button class="btn btn-danger btn-sm" onclick="eliminarCot(' + i + ')">X</button>'
      + '</div></div>';
  }
  el.innerHTML = html;
};

// ── Arranque: si ya hay sesión guardada entra directo, si no muestra el login ──
window.addEventListener('load', function(){
  var sesion = _cargarSesion();
  if (sesion && sesion.token) { _mostrarApp(sesion); } else { _mostrarLogin(); }
});
