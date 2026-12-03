'use strict';

/* =============================================================
   MiTienda Vapers · Todo sale de Supabase (API REST con fetch)
   Novedades de la reunión con el cliente:
     · Mis pedidos (fecha, contenido, total; el más reciente arriba)
     · Repetir pedido (mete lo que hay en stock y avisa de lo que falta)
     · Valoraciones de 1 a 5 (solo lo comprado, una por producto)
   Y para la tienda real:
     · Clientes nuevos con teléfono
     · Cita para entregar en mano según mi disponibilidad (tabla huecos)
     · Aviso del pedido por WhatsApp o correo
   ============================================================= */
const SUPABASE_URL = 'https://odxucipmsovkvqgwopvp.supabase.co';
const SUPABASE_KEY = 'sb_publishable_YEaf6dbY9ZyJfJM9I2KkmQ_Rx1IQQUU';   // solo la publishable, nunca la secret
const API = `${SUPABASE_URL}/rest/v1`;

// Dónde te avisan los clientes. Déjalo vacío ('') para ocultar el botón.
const WHATSAPP_TIENDA = '';   // con prefijo y sin espacios, p. ej. '34600123456'
const CORREO_TIENDA = '';     // p. ej. 'mitienda@gmail.com'

const ICONOS = ['🔋', '💨', '💧', '🔌'];   // por orden de categoría

/* ---------- Estado ---------- */
let categorias = [];
let productos = [];
let valoraciones = [];       // { producto_id, cliente_id, estrellas }
let clientes = [];
let clienteActual = null;
let carrito = null;          // { id, lineas: [{ id, producto_id, cantidad }] }
let pedidos = null;          // null = no se han podido cargar
let huecosLibres = [];
let categoriaActiva = null;
let ocupado = false;
let catalogoFallido = false;

const $ = (id) => document.getElementById(id);
const euros = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const unDecimal = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fechaLarga = new Intl.DateTimeFormat('es-ES', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid'
});
const diaCorto = new Intl.DateTimeFormat('es-ES', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Madrid'
});
const hora = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

/* =============================================================
   API
   ============================================================= */
class ApiError extends Error {
  constructor(mensaje, status, code) {
    super(mensaje);
    this.status = status;   // 0 = sin conexión
    this.code = code;       // código de PostgreSQL / PostgREST
  }
}

async function api(ruta, opciones = {}) {
  let resp;
  try {
    resp = await fetch(`${API}/${ruta}`, {
      ...opciones,
      headers: {
        apikey: SUPABASE_KEY,
        'Content-Type': 'application/json',
        ...(opciones.headers || {})
      }
    });
  } catch {
    throw new ApiError('Sin conexión', 0);
  }
  if (!resp.ok) {
    let cuerpo = {};
    try { cuerpo = await resp.json(); } catch { /* sin JSON */ }
    throw new ApiError(cuerpo.message || resp.statusText, resp.status, cuerpo.code);
  }
  const texto = await resp.text();
  return texto ? JSON.parse(texto) : null;
}

function textoError(err, que) {
  if (!(err instanceof ApiError)) return `Error inesperado: ${err.message}`;
  if (err.status === 0) return 'No hay conexión con la tienda.';
  if (err.code === '42501') return `No tienes permiso para ${que}.`;
  return `No se ha podido conectar con la tienda (${err.status}).`;
}

/* =============================================================
   Avisos
   ============================================================= */
function aviso(texto, tipo = 'danger', segundos = 0) {
  const zona = $('avisos');
  for (const a of zona.children) if (a.dataset.texto === texto) return;
  const div = document.createElement('div');
  div.className = `alert alert-${tipo} alert-dismissible py-2 mb-3`;
  div.dataset.texto = texto;
  div.setAttribute('role', 'alert');
  div.innerHTML = '<span></span><button type="button" class="btn-close py-2" data-bs-dismiss="alert" aria-label="Cerrar"></button>';
  div.querySelector('span').textContent = texto;
  zona.append(div);
  if (segundos) setTimeout(() => div.remove(), segundos * 1000);
}

/* ---------- Utilidades ---------- */
function modal(id) {
  return window.bootstrap ? bootstrap.Modal.getOrCreateInstance($(id)) : null;
}
function guardar(clave, valor) {
  try { localStorage.setItem(clave, valor); } catch { /* sin almacenamiento */ }
}
function leer(clave) {
  try { return localStorage.getItem(clave); } catch { return null; }
}
function producto(id) {
  return productos.find((p) => p.id === id);
}
function icono(p) {
  const i = categorias.findIndex((c) => c.id === p.categoria_id);
  return ICONOS[i] || '💨';
}

/* =============================================================
   Carga de datos
   ============================================================= */
async function cargarCatalogo() {
  catalogoFallido = false;
  try {
    [categorias, productos] = await Promise.all([
      api('categorias?select=id,nombre&order=id'),
      api('productos?select=id,nombre,descripcion,precio,stock,categoria_id,imagen&order=id')
    ]);
    productos.forEach((p) => { p.precio = Number(p.precio); });
  } catch (err) {
    categorias = [];
    productos = [];
    catalogoFallido = true;
    aviso(textoError(err, 'ver el catálogo'));
  }
  await cargarValoraciones();
  pintarCategorias();
  pintarProductos();
  pintarCarrito();
}

async function cargarValoraciones() {
  try {
    valoraciones = await api('valoraciones?select=producto_id,cliente_id,estrellas');
  } catch (err) {
    valoraciones = [];
    if (!catalogoFallido) aviso(textoError(err, 'ver las valoraciones'), 'warning');
  }
}

async function cargarClientes() {
  try {
    clientes = await api('clientes?select=id,nombre,email,telefono&order=id');
  } catch (err) {
    clientes = [];
    aviso(textoError(err, 'ver los clientes'));
  }
  const guardado = Number(leer('cliente'));
  const inicial = clientes.find((c) => c.id === guardado) || clientes[0];
  pintarClientes();
  if (inicial) await elegirCliente(inicial.id);
}

async function cargarCarrito() {
  carrito = null;
  if (!clienteActual) return;
  try {
    const lista = await api(
      `carritos?cliente_id=eq.${clienteActual.id}&estado=neq.comprado` +
      '&select=id,carrito_productos(id,producto_id,cantidad)&order=id.desc&limit=1'
    );
    if (lista.length) carrito = { id: lista[0].id, lineas: lista[0].carrito_productos };
  } catch (err) {
    aviso(textoError(err, 'ver el carrito'));
  }
}

async function cargarPedidos() {
  pedidos = [];
  if (!clienteActual) return;
  try {
    pedidos = await api(
      `carritos?cliente_id=eq.${clienteActual.id}&estado=eq.comprado` +
      '&select=id,fecha_compra,notas,huecos(inicio,lugar),carrito_productos(producto_id,cantidad,precio_unitario)' +
      '&order=fecha_compra.desc.nullslast,id.desc'
    );
  } catch (err) {
    pedidos = null;
    aviso(textoError(err, 'ver tus pedidos'));
  }
}

async function elegirCliente(id) {
  clienteActual = clientes.find((c) => c.id === id) || null;
  if (clienteActual) guardar('cliente', String(clienteActual.id));
  pintarClientes();
  await Promise.all([cargarCarrito(), cargarPedidos()]);
  pintarCarrito();
  pintarPedidos();
}

/* =============================================================
   Pintar
   ============================================================= */
function pintarClientes() {
  $('btn-cliente').textContent = clienteActual ? clienteActual.nombre : 'Entrar';
  const ul = $('lista-clientes');
  ul.innerHTML = '';
  for (const c of clientes) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dropdown-item' + (clienteActual && c.id === clienteActual.id ? ' active' : '');
    b.textContent = c.nombre;
    b.addEventListener('click', () => trabajar(() => elegirCliente(c.id)));
    li.append(b);
    ul.append(li);
  }
  ul.insertAdjacentHTML('beforeend', '<li><hr class="dropdown-divider"></li>');
  const li = document.createElement('li');
  const nuevo = document.createElement('button');
  nuevo.type = 'button';
  nuevo.className = 'dropdown-item';
  nuevo.textContent = '＋ Soy nuevo';
  nuevo.addEventListener('click', abrirRegistro);
  li.append(nuevo);
  ul.append(li);
}

function pintarCategorias() {
  const ul = $('categorias');
  ul.innerHTML = '';
  if (!categorias.length) return;
  for (const cat of [{ id: null, nombre: 'Todos' }, ...categorias]) {
    const li = document.createElement('li');
    li.className = 'nav-item';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nav-link' + (cat.id === categoriaActiva ? ' active' : '');
    b.textContent = cat.nombre;
    b.addEventListener('click', () => {
      categoriaActiva = cat.id;
      pintarCategorias();
      pintarProductos();
    });
    li.append(b);
    ul.append(li);
  }
}

function resumenValoracion(productoId) {
  const notas = valoraciones.filter((v) => v.producto_id === productoId);
  if (!notas.length) return { texto: 'Sin valoraciones', hay: false };
  const media = notas.reduce((s, v) => s + v.estrellas, 0) / notas.length;
  return { texto: `★ ${unDecimal.format(media)} (${notas.length})`, hay: true };
}

function pintarProductos() {
  const zona = $('productos');
  zona.innerHTML = '';
  const lista = categoriaActiva === null
    ? productos
    : productos.filter((p) => p.categoria_id === categoriaActiva);

  if (!lista.length) {
    if (!catalogoFallido) zona.innerHTML = '<p class="vacio col-12">No hay productos.</p>';
    return;
  }

  for (const p of lista) {
    const agotado = p.stock <= 0;
    const val = resumenValoracion(p.id);
    const col = document.createElement('div');
    col.className = 'col';
    col.innerHTML = `
      <div class="card producto">
        <div class="card-body d-flex flex-column">
          <div class="foto"></div>
          <h3 class="card-title"></h3>
          <p class="descripcion mb-1"></p>
          <p class="valoracion ${val.hay ? '' : 'sin'} mb-2">${val.texto}</p>
          <div class="mt-auto d-flex align-items-center justify-content-between">
            <span class="precio">${euros.format(p.precio)}</span>
            <button type="button" class="btn btn-sm ${agotado ? 'btn-secondary' : 'btn-neon'}"
                    ${agotado ? 'disabled' : ''}>Añadir</button>
          </div>
          ${agotado ? '<div class="agotado mt-1 text-end">Agotado</div>' : ''}
        </div>
      </div>`;
    col.querySelector('.card-title').textContent = p.nombre;
    col.querySelector('.descripcion').textContent = p.descripcion || '';
    pintarFoto(col.querySelector('.foto'), p);
    col.querySelector('button').addEventListener('click', () => trabajar(() => anadir(p.id)));
    zona.append(col);
  }
}

// Foto del producto; si no tiene o no carga, se ve el icono de su categoría
function pintarFoto(caja, p) {
  const ponerIcono = () => {
    caja.classList.add('sin-foto');
    caja.innerHTML = `<span aria-hidden="true">${icono(p)}</span>`;
  };
  if (!p.imagen) { ponerIcono(); return; }
  const img = document.createElement('img');
  img.src = p.imagen;
  img.alt = p.nombre;
  img.loading = 'lazy';
  img.addEventListener('error', ponerIcono, { once: true });
  caja.append(img);
}

function lineasConProducto() {
  return (carrito ? carrito.lineas : [])
    .map((l) => ({ ...l, producto: producto(l.producto_id) }))
    .filter((l) => l.producto);
}

function pintarCarrito() {
  const ul = $('lineas');
  ul.innerHTML = '';
  let total = 0;
  let unidades = 0;
  const lineas = lineasConProducto();

  if (!lineas.length) ul.innerHTML = '<li class="vacio">Tu carrito está vacío</li>';

  for (const l of lineas) {
    const subtotal = l.producto.precio * l.cantidad;
    total += subtotal;
    unidades += l.cantidad;
    const li = document.createElement('li');
    li.className = 'linea';
    li.innerHTML = `
      <span class="nombre"></span>
      <span class="cantidad">
        <button type="button" aria-label="Quitar uno">−</button>
        <span>${l.cantidad}</span>
        <button type="button" aria-label="Añadir uno">+</button>
      </span>
      <span class="subtotal">${euros.format(subtotal)}</span>
      <button type="button" class="quitar" aria-label="Eliminar">×</button>`;
    li.querySelector('.nombre').textContent = l.producto.nombre;
    const [menos, mas] = li.querySelectorAll('.cantidad button');
    menos.addEventListener('click', () => trabajar(() => cambiarCantidad(l.producto_id, l.cantidad - 1)));
    mas.addEventListener('click', () => trabajar(() => cambiarCantidad(l.producto_id, l.cantidad + 1)));
    li.querySelector('.quitar').addEventListener('click', () => trabajar(() => cambiarCantidad(l.producto_id, 0)));
    ul.append(li);
  }

  $('total').textContent = euros.format(total);
  $('contador').textContent = unidades;
  $('btn-comprar').disabled = !lineas.length;
}

function totalPedido(pedido) {
  return pedido.carrito_productos.reduce((s, l) => {
    const precio = l.precio_unitario !== null ? Number(l.precio_unitario) : (producto(l.producto_id)?.precio || 0);
    return s + precio * l.cantidad;
  }, 0);
}

function pintarPedidos() {
  const zona = $('pedidos');
  zona.innerHTML = '';

  if (!clienteActual) {
    zona.innerHTML = '<p class="vacio">Elige quién eres arriba (o pulsa «Soy nuevo») para ver tus pedidos.</p>';
    return;
  }
  if (pedidos === null) {
    zona.innerHTML = '<p class="vacio">No se han podido cargar tus pedidos.</p>';
    return;
  }
  if (!pedidos.length) {
    zona.innerHTML = `
      <div class="card"><div class="card-body text-center py-5">
        <div style="font-size:2.5rem" aria-hidden="true">🛍️</div>
        <p class="h5 mt-2">Todavía no has hecho ningún pedido.</p>
        <p class="vacio mb-3">Cuando compres algo, lo verás aquí con su fecha y su precio.</p>
        <button type="button" class="btn btn-neon" id="ir-tienda">Ver la tienda</button>
      </div></div>`;
    $('ir-tienda').addEventListener('click', () => mostrarVista('tienda'));
    return;
  }

  const misNotas = new Map(
    valoraciones.filter((v) => v.cliente_id === clienteActual.id).map((v) => [v.producto_id, v.estrellas])
  );

  for (const pedido of pedidos) {
    const card = document.createElement('div');
    card.className = 'card pedido';
    const fecha = pedido.fecha_compra ? fechaLarga.format(new Date(pedido.fecha_compra)) : 'Fecha desconocida';
    const cita = pedido.huecos
      ? `Entrega: ${fechaLarga.format(new Date(pedido.huecos.inicio))} · ${pedido.huecos.lugar}`
      : '';
    card.innerHTML = `
      <div class="card-body">
        <div class="cabecera">
          <div>
            <div class="fecha"></div>
            <div class="cita"></div>
          </div>
          <button type="button" class="btn btn-outline-light btn-sm repetir">↻ Repetir pedido</button>
        </div>
        <div class="table-responsive">
          <table class="table table-sm align-middle mb-2">
            <thead><tr><th>Producto</th><th class="text-end">Cant.</th><th class="text-end">Precio</th><th>Tu valoración</th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
        <div class="text-end fw-bold">Total ${euros.format(totalPedido(pedido))}</div>
      </div>`;
    card.querySelector('.fecha').textContent = `Pedido del ${fecha}`;
    card.querySelector('.cita').textContent = cita;

    const tbody = card.querySelector('tbody');
    for (const l of pedido.carrito_productos) {
      const p = producto(l.producto_id);
      const precio = l.precio_unitario !== null ? Number(l.precio_unitario) : (p ? p.precio : 0);
      const tr = document.createElement('tr');
      tr.innerHTML = `<td></td><td class="text-end">${l.cantidad}</td>
                      <td class="text-end">${euros.format(precio * l.cantidad)}</td><td class="estrellas"></td>`;
      tr.firstElementChild.textContent = p ? p.nombre : `Producto ${l.producto_id}`;
      const nota = misNotas.get(l.producto_id) || 0;
      const celda = tr.querySelector('.estrellas');
      for (let n = 1; n <= 5; n++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = '★';
        b.className = n <= nota ? 'on' : '';
        b.setAttribute('aria-label', `${n} estrella${n > 1 ? 's' : ''}`);
        b.addEventListener('click', () => trabajar(() => valorar(l.producto_id, n)));
        celda.append(b);
      }
      tbody.append(tr);
    }
    card.querySelector('.repetir').addEventListener('click', () => trabajar(() => repetirPedido(pedido)));
    zona.append(card);
  }
}

function mostrarVista(vista) {
  const tienda = vista === 'tienda';
  $('vista-tienda').classList.toggle('d-none', !tienda);
  $('vista-pedidos').classList.toggle('d-none', tienda);
  $('tab-tienda').classList.toggle('active', tienda);
  $('tab-pedidos').classList.toggle('active', !tienda);
  if (!tienda) pintarPedidos();
}

/* =============================================================
   Acciones
   ============================================================= */
async function trabajar(accion) {
  if (ocupado) return;
  ocupado = true;
  document.body.classList.add('ocupado');
  try {
    await accion();
  } catch (err) {
    aviso(textoError(err, 'hacer eso'), 'danger', 6);
  } finally {
    ocupado = false;
    document.body.classList.remove('ocupado');
    pintarCarrito();
  }
}

async function asegurarCarrito() {
  if (carrito) return;
  const [nuevo] = await api('carritos', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ cliente_id: clienteActual.id, estado: 'abierto' })
  });
  carrito = { id: nuevo.id, lineas: [] };
}

async function anadir(productoId) {
  if (!clienteActual) {
    aviso('Entra con tu nombre (arriba) para usar el carrito.', 'warning', 4);
    return;
  }
  const linea = carrito && carrito.lineas.find((l) => l.producto_id === productoId);
  await cambiarCantidad(productoId, (linea ? linea.cantidad : 0) + 1);
}

async function cambiarCantidad(productoId, cantidad, silencioso = false) {
  const p = producto(productoId);
  if (!p) return false;
  if (cantidad > p.stock) {
    if (!silencioso) aviso(`Solo quedan ${p.stock} unidades de ${p.nombre}.`, 'warning', 4);
    return false;
  }
  await asegurarCarrito();
  const linea = carrito.lineas.find((l) => l.producto_id === productoId);

  if (cantidad <= 0) {
    if (!linea) return true;
    await api(`carrito_productos?id=eq.${linea.id}`, { method: 'DELETE' });
    carrito.lineas = carrito.lineas.filter((l) => l !== linea);
  } else if (linea) {
    await api(`carrito_productos?id=eq.${linea.id}`, { method: 'PATCH', body: JSON.stringify({ cantidad }) });
    linea.cantidad = cantidad;
  } else {
    const [nueva] = await api('carrito_productos', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ carrito_id: carrito.id, producto_id: productoId, cantidad })
    });
    carrito.lineas.push(nueva);
  }
  return true;
}

/* ---------- Repetir pedido ---------- */
async function repetirPedido(pedido) {
  await cargarCatalogo();            // stock al día
  if (catalogoFallido) return;
  const faltan = [];
  let metidos = 0;

  for (const l of pedido.carrito_productos) {
    const p = producto(l.producto_id);
    if (!p) { faltan.push(`un producto que ya no existe`); continue; }
    const enCarrito = carrito?.lineas.find((x) => x.producto_id === p.id)?.cantidad || 0;
    const caben = Math.max(0, Math.min(l.cantidad, p.stock - enCarrito));
    if (caben > 0) {
      await cambiarCantidad(p.id, enCarrito + caben, true);
      metidos += caben;
    }
    if (caben < l.cantidad) {
      const sinMeter = l.cantidad - caben;
      faltan.push(`${p.nombre} (${sinMeter} ${sinMeter === 1 ? 'unidad' : 'unidades'})`);
    }
  }

  mostrarVista('tienda');
  pintarCarrito();
  if (metidos) aviso(`Pedido repetido: ${metidos} ${metidos === 1 ? 'unidad añadida' : 'unidades añadidas'} al carrito.`, 'success', 5);
  if (faltan.length) aviso(`No hay stock suficiente de: ${faltan.join(', ')}.`, 'warning', 8);
}

/* ---------- Valoraciones ---------- */
async function valorar(productoId, estrellas) {
  try {
    await api('valoraciones?on_conflict=cliente_id,producto_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ cliente_id: clienteActual.id, producto_id: productoId, estrellas })
    });
  } catch (err) {
    if (err.code === '42501') {
      aviso('Solo puedes valorar lo que has comprado.', 'warning', 5);
      return;
    }
    throw err;
  }
  await cargarValoraciones();
  pintarProductos();
  pintarPedidos();
  aviso(`¡Gracias! Has puesto ${estrellas} ${estrellas === 1 ? 'estrella' : 'estrellas'}.`, 'success', 3);
}

/* ---------- Clientes nuevos ---------- */
function abrirRegistro() {
  $('form-registro').reset();
  $('reg-error').textContent = '';
  modal('modal-registro')?.show();
}

async function registrar(e) {
  e.preventDefault();
  const nombre = $('reg-nombre').value.trim();
  const email = $('reg-email').value.trim().toLowerCase();
  const telefono = $('reg-telefono').value.trim();
  if (!nombre || !$('reg-email').checkValidity() || !$('reg-telefono').checkValidity()) {
    $('reg-error').textContent = 'Revisa el nombre, el correo y el teléfono (9 cifras como mínimo).';
    return;
  }
  try {
    const [nuevo] = await api('clientes', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ nombre, email, telefono })
    });
    clientes.push(nuevo);
    modal('modal-registro')?.hide();
    await elegirCliente(nuevo.id);
    aviso(`¡Bienvenido/a, ${nombre}!`, 'success', 4);
  } catch (err) {
    $('reg-error').textContent = err.code === '23505'
      ? 'Ya hay una cuenta con ese correo: elígela en la lista.'
      : textoError(err, 'crear la cuenta');
  }
}

/* ---------- Comprar y reservar cita ---------- */
async function cargarHuecos() {
  const ahora = new Date(Date.now() + 2 * 3600 * 1000).toISOString();   // como mínimo dentro de 2 h
  const [todos, ocupados] = await Promise.all([
    api(`huecos?select=id,inicio,lugar&inicio=gt.${encodeURIComponent(ahora)}&order=inicio&limit=60`),
    api('carritos?select=hueco_id&hueco_id=not.is.null')
  ]);
  const usados = new Set(ocupados.map((c) => c.hueco_id));
  huecosLibres = todos.filter((h) => !usados.has(h.id));
}

function pintarHuecos() {
  const zona = $('huecos');
  zona.innerHTML = '';
  if (!huecosLibres.length) {
    zona.innerHTML = '<p class="vacio mb-0">Ahora mismo no tengo huecos libres. Escríbeme y lo cuadramos.</p>';
    return;
  }
  const porDia = new Map();
  for (const h of huecosLibres) {
    const dia = diaCorto.format(new Date(h.inicio));
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push(h);
  }
  for (const [dia, lista] of porDia) {
    const bloque = document.createElement('div');
    bloque.className = 'dia';
    bloque.innerHTML = '<h3></h3><div class="horas"></div>';
    bloque.querySelector('h3').textContent = dia;
    for (const h of lista) {
      const id = `hueco-${h.id}`;
      bloque.querySelector('.horas').insertAdjacentHTML('beforeend',
        `<input type="radio" name="hueco" id="${id}" value="${h.id}"><label for="${id}">${hora.format(new Date(h.inicio))}</label>`);
    }
    zona.append(bloque);
  }
}

function pintarResumenCompra() {
  const lineas = lineasConProducto();
  const total = lineas.reduce((s, l) => s + l.producto.precio * l.cantidad, 0);
  const ul = document.createElement('ul');
  ul.className = 'mb-1 ps-3';
  for (const l of lineas) {
    const li = document.createElement('li');
    li.textContent = `${l.cantidad} × ${l.producto.nombre} — ${euros.format(l.producto.precio * l.cantidad)}`;
    ul.append(li);
  }
  const zona = $('compra-resumen');
  zona.innerHTML = '';
  zona.append(ul);
  zona.insertAdjacentHTML('beforeend', `<div class="fw-bold text-end">Total ${euros.format(total)} · pagas al recogerlo</div>`);
}

async function abrirCompra() {
  if (!clienteActual || !carrito || !carrito.lineas.length) return;
  for (const l of carrito.lineas) {
    const p = producto(l.producto_id);
    if (p && l.cantidad > p.stock) {
      aviso(`Solo quedan ${p.stock} unidades de ${p.nombre}.`, 'warning', 4);
      return;
    }
  }
  await cargarHuecos();
  $('form-compra').reset();
  $('compra-error').textContent = '';
  $('compra-nombre').value = clienteActual.nombre || '';
  $('compra-telefono').value = clienteActual.telefono || '';
  pintarHuecos();
  pintarResumenCompra();
  modal('modal-compra')?.show();
}

async function confirmarCompra(e) {
  e.preventDefault();
  if (ocupado) return;
  const nombre = $('compra-nombre').value.trim();
  const telefono = $('compra-telefono').value.trim();
  const elegido = document.querySelector('input[name="hueco"]:checked');
  const notas = $('compra-notas').value.trim();
  const error = $('compra-error');

  if (!nombre) { error.textContent = 'Pon tu nombre.'; return; }
  if (!$('compra-telefono').checkValidity() || !telefono) { error.textContent = 'Pon un teléfono válido (9 cifras como mínimo).'; return; }
  if (!elegido) { error.textContent = 'Elige día y hora para la entrega.'; return; }

  const huecoId = Number(elegido.value);
  const hueco = huecosLibres.find((h) => h.id === huecoId);
  const lineas = lineasConProducto();
  const total = lineas.reduce((s, l) => s + l.producto.precio * l.cantidad, 0);

  ocupado = true;
  error.textContent = '';
  try {
    // 1. Guardar nombre y teléfono del cliente
    if (nombre !== clienteActual.nombre || telefono !== clienteActual.telefono) {
      await api(`clientes?id=eq.${clienteActual.id}`, { method: 'PATCH', body: JSON.stringify({ nombre, telefono }) });
      clienteActual.nombre = nombre;
      clienteActual.telefono = telefono;
      pintarClientes();
    }
    // 2. Reservar el hueco (si alguien lo ha cogido justo antes, falla aquí)
    try {
      await api(`carritos?id=eq.${carrito.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ hueco_id: huecoId, notas: notas || null })
      });
    } catch (err) {
      if (err.code === '23505') {
        error.textContent = 'Ese hueco se acaba de ocupar. Elige otro.';
        await cargarHuecos();
        pintarHuecos();
        return;
      }
      throw err;
    }
    // 3. Bajar el stock
    for (const l of lineas) {
      await api(`productos?id=eq.${l.producto.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ stock: l.producto.stock - l.cantidad })
      });
    }
    // 4. Cerrar el pedido (la base de datos guarda fecha y precios)
    const idPedido = carrito.id;
    await api(`carritos?id=eq.${idPedido}`, { method: 'PATCH', body: JSON.stringify({ estado: 'comprado' }) });

    carrito = null;
    modal('modal-compra')?.hide();
    mostrarHecho({ idPedido, nombre, telefono, hueco, lineas, total, notas });
    await Promise.all([cargarCatalogo(), cargarPedidos()]);
    pintarPedidos();
  } catch (err) {
    error.textContent = textoError(err, 'hacer el pedido');
  } finally {
    ocupado = false;
    pintarCarrito();
  }
}

function mostrarHecho({ idPedido, nombre, telefono, hueco, lineas, total, notas }) {
  const cuando = hueco ? `${fechaLarga.format(new Date(hueco.inicio))} (${hueco.lugar})` : 'por confirmar';
  const texto =
    `¡Hola! Soy ${nombre}. He hecho el pedido #${idPedido} en MiTienda:\n` +
    lineas.map((l) => `- ${l.cantidad} x ${l.producto.nombre}`).join('\n') +
    `\nTotal: ${euros.format(total)}\nEntrega: ${cuando}\nMi teléfono: ${telefono}` +
    (notas ? `\nNotas: ${notas}` : '');

  const zona = $('hecho-texto');
  zona.innerHTML = '<p>Te lo entrego en mano el <strong></strong>.</p><p class="mb-0">Total: <strong></strong> (pagas al recogerlo).</p>';
  const [c, t] = zona.querySelectorAll('strong');
  c.textContent = cuando;
  t.textContent = euros.format(total);

  const contacto = $('hecho-contacto');
  contacto.innerHTML = '';
  if (WHATSAPP_TIENDA) {
    const a = document.createElement('a');
    a.className = 'btn btn-success';
    a.target = '_blank';
    a.rel = 'noopener';
    a.href = `https://wa.me/${WHATSAPP_TIENDA}?text=${encodeURIComponent(texto)}`;
    a.textContent = 'Avisar por WhatsApp';
    contacto.append(a);
  }
  if (CORREO_TIENDA) {
    const a = document.createElement('a');
    a.className = 'btn btn-outline-light';
    a.href = `mailto:${CORREO_TIENDA}?subject=${encodeURIComponent(`Pedido #${idPedido} · MiTienda`)}&body=${encodeURIComponent(texto)}`;
    a.textContent = 'Enviar por correo';
    contacto.append(a);
  }
  modal('modal-hecho')?.show();
}

/* =============================================================
   Mayoría de edad
   ============================================================= */
function comprobarEdad() {
  if (leer('mayorEdad') === 'si') return;
  modal('modal-edad')?.show();
}
$('edad-si').addEventListener('click', () => {
  guardar('mayorEdad', 'si');
  modal('modal-edad')?.hide();
});
$('edad-no').addEventListener('click', () => {
  $('edad-fuera').classList.remove('d-none');
});

/* =============================================================
   Arranque
   ============================================================= */
$('btn-comprar').addEventListener('click', () => trabajar(abrirCompra));
$('form-compra').addEventListener('submit', (e) => { confirmarCompra(e).catch(() => {}); });
$('form-registro').addEventListener('submit', (e) => { registrar(e).catch(() => {}); });
$('tab-tienda').addEventListener('click', () => mostrarVista('tienda'));
$('tab-pedidos').addEventListener('click', () => mostrarVista('pedidos'));

window.addEventListener('unhandledrejection', (e) => {
  e.preventDefault();
  aviso('Ha ocurrido un error inesperado.');
});

comprobarEdad();
pintarCarrito();
Promise.all([cargarCatalogo(), cargarClientes()]).then(() => { pintarCarrito(); pintarPedidos(); });
