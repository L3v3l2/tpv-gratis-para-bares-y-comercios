# TPV gratis para bares y comercios

Terminal punto de venta **gratuito y de código abierto** para bares y
comercios, pensado para usarse desde el móvil, una tablet o el ordenador.
Sin cuotas y sin administrador externo: cada negocio publica **su propia
copia** con su propio enlace y su propia base de datos, y lo gestiona todo
desde la vista de dueño.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/L3v3l2/tpv-gratis-para-bares-y-comercios)

## Qué hace

- **Cobrar** en efectivo o con tarjeta (la tarjeta no suma al cajón),
  tickets en espera y modo sin conexión: si se va internet, las ventas se
  guardan en cola y se envían al volver.
- **Mesas** opcionales con su cuenta abierta, gestionadas por el dueño.
- **Productos y stock**, con aviso de stock bajo, reposición desde el TPV
  sin PIN e importación desde Excel/CSV con vista previa.
- **Caja**: fondo inicial, «en caja», ingresos y retiradas, cierre de caja
  comparando lo esperado con lo contado.
- **Ventas de hoy**, devoluciones y anulaciones.
- **Vista de dueño** en el móvil: resumen de ventas en tiempo real,
  facturación (cierre Z, rango, mes, trimestre y factura a cliente),
  ganancias y estimaciones con costes y gastos.
- **Dispositivos**: el dueño decide cuántos TPV y cuántos dueños hay, y
  puede ampliar, renombrar o liberar aparatos cuando quiera.

## Cómo lo pone en marcha un negocio

Un enlace es para **un solo negocio**: si varios negocios usaran el mismo
enlace, compartirían ventas y caja. Por eso cada negocio despliega su copia:

1. Crea una cuenta gratuita en [GitHub](https://github.com) y otra en
   [Cloudflare](https://www.cloudflare.com), si no las tienes.
2. Pulsa el botón **Deploy to Cloudflare** de arriba. Cloudflare copia este
   programa a tu GitHub, crea tu base de datos y lo publica con tu propio
   enlace (algo como `tpv-gratis-para-bares-y-comercios.tu-cuenta.workers.dev`).
3. Abre tu enlace enseguida y completa el asistente inicial: nombre del
   negocio, cuántos TPV y cuántos dueños sois, tu PIN de dueño y el código
   del TPV (ambos de 6 dígitos y distintos). Ese aparato queda como primer
   dueño.
4. Abre **el mismo enlace** en cada aparato que quieras enlazar: en el
   móvil del dueño elige «Dueño» y mete el PIN; en la barra o la tablet
   elige «TPV» y mete el código del TPV. Todos verán las mismas ventas,
   caja y stock al instante.

Guarda el enlace y los dos códigos solo para tu negocio: quien tenga el
enlace y un código puede entrar en tu TPV.

## Desarrollo local

```bash
npm install
npm run build            # genera la interfaz en dist/
npm run db:migrate:local # crea las tablas en la base de datos local
npm run dev:worker       # servidor + base de datos en http://localhost:8787
```

Para trabajar en la interfaz con recarga en caliente, deja `dev:worker`
corriendo y abre otra terminal con `npm run dev`.

Despliegue manual en tu cuenta de Cloudflare:

```bash
npm run build
npm run deploy
```

## Tecnología

React + Vite para la interfaz y un Worker de Cloudflare con base de datos
D1 (SQLite) para el servidor. Todo el estado vive en la base de datos de
cada negocio; no hay ningún servidor central.

## Licencia

Software libre bajo la licencia [GNU GPL v3 o posterior](LICENSE): puedes
usarlo, copiarlo y modificarlo gratis; si distribuyes una versión
modificada, tiene que seguir siendo libre con la misma licencia.
