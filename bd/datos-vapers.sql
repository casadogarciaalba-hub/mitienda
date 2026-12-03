-- =============================================================
-- MiTienda Vapers · Catálogo, clientes de prueba y mi disponibilidad
-- Ejecutar DESPUÉS de cambios.sql. No borra filas: solo actualiza e inserta.
-- Los precios son los del enunciado para que cuadren las comprobaciones
-- (Lucía 54,70 € · Mario 109,75 €).
-- =============================================================

-- Categorías
update categorias set nombre = 'Kits y pods'  where id = 1;
update categorias set nombre = 'Desechables'  where id = 2;
update categorias set nombre = 'Líquidos'     where id = 3;
update categorias set nombre = 'Accesorios'   where id = 4;

-- Productos (mismo id y precio que la práctica)
update productos p set nombre = v.nombre, descripcion = v.descripcion, categoria_id = v.cat
from (values
  ( 1, 'Kit pod Nova',                 'Pod recargable USB-C, 1000 mAh, tiro MTL',            1),
  ( 2, 'Kit pod Pro con pantalla',     'Pantalla de batería y potencia regulable 5-30 W',     1),
  ( 3, 'Kit box mod 200 W',            'Doble batería 18650, tanque de 6 ml incluido',        1),
  ( 4, 'Kit pod Mini',                 'Compacto de bolsillo, carga en 25 minutos',           1),
  ( 5, 'Kit avanzado con tanque',      'Mod 80 W con tanque de 5 ml y resistencias de malla', 1),
  ( 6, 'Sales de nicotina Sandía Ice', 'Bote de 10 ml, 20 mg/ml',                             3),
  ( 7, 'Kit mod compacto 80 W',        'Batería integrada de 3000 mAh',                       1),
  ( 8, 'Pack 3 desechables surtido',   '600 caladas cada uno: mango, fresa y uva',            2),
  ( 9, 'Pack 3 desechables Ice',       '600 caladas cada uno, sabores frescos',               2),
  (10, 'Pack 5 líquidos 10 ml',        'Sin nicotina, sabores variados',                      3),
  (11, 'Cartuchos de recambio (x3)',   'Compatibles con el Kit pod Nova',                     4),
  (12, 'Cargador doble 18650',         'Carga dos baterías a la vez, USB-C',                  4)
) as v(id, nombre, descripcion, cat)
where p.id = v.id;

-- Fotos de los productos (están en cliente/img/)
update productos p set imagen = 'img/' || v.archivo || '.svg'
from (values
  ( 1, 'kit-pod-nova'), ( 2, 'kit-pod-pro'), ( 3, 'kit-box-mod-200'), ( 4, 'kit-pod-mini'),
  ( 5, 'kit-avanzado-tanque'), ( 6, 'sales-sandia-ice'), ( 7, 'kit-mod-compacto'),
  ( 8, 'pack-desechables-surtido'), ( 9, 'pack-desechables-ice'), (10, 'pack-liquidos'),
  (11, 'cartuchos-x3'), (12, 'cargador-18650')
) as v(id, archivo)
where p.id = v.id;

-- Clientes de prueba (los de la reunión con Carmen)
update clientes set telefono = '600 000 001' where id = 1;                                   -- Lucía Martín
update clientes set nombre = 'Mario Sánchez', email = 'mario.sanchez@correo.es', telefono = '600 000 002' where id = 2;
update clientes set nombre = 'Ana Torres',    email = 'ana.torres@correo.es',    telefono = '600 000 003' where id = 3;
update clientes set telefono = '600 000 004' where id = 4;

-- Pedido antiguo de Mario: Kit avanzado + 3 líquidos = 109,75 €
insert into carritos (cliente_id, estado, fecha_compra)
select 2, 'comprado', timestamptz '2026-11-20 18:30:00+01'
where not exists (select 1 from carritos where cliente_id = 2 and estado = 'comprado');

insert into carrito_productos (carrito_id, producto_id, cantidad, precio_unitario)
select c.id, x.producto_id, x.cantidad, x.precio
from carritos c,
     (values (5, 1, 79.90), (6, 3, 9.95)) as x(producto_id, cantidad, precio)
where c.cliente_id = 2 and c.estado = 'comprado'
  and not exists (select 1 from carrito_productos cp where cp.carrito_id = c.id);

-- Mi disponibilidad para entregar en mano (próximas 2 semanas):
-- de lunes a viernes 18:00, 18:30 y 19:00 · sábados 11:00 y 12:00
-- Para cambiarla: Table Editor › huecos (añade o borra filas).
insert into huecos (inicio)
select (d::date + h)::timestamp at time zone 'Europe/Madrid'
from generate_series(current_date + 1, current_date + 14, interval '1 day') as d,
     unnest(array[time '18:00', time '18:30', time '19:00']) as h
where extract(isodow from d) between 1 and 5
union all
select (d::date + h)::timestamp at time zone 'Europe/Madrid'
from generate_series(current_date + 1, current_date + 14, interval '1 day') as d,
     unnest(array[time '11:00', time '12:00']) as h
where extract(isodow from d) = 6
on conflict (inicio) do nothing;
