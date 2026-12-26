# Desarrollo local

Esta guía levanta la base técnica del ERP sin cargar datos comerciales ni
inventario de demostración.

## Requisitos

- .NET SDK 8 o posterior capaz de compilar `net8.0`.
- Node.js 20.19 o 22.13 como mínimo.
- Docker Desktop en ejecución para PostgreSQL.

## 1. Base de datos

Desde la raíz del repositorio:

```powershell
Copy-Item infrastructure/docker/.env.example infrastructure/docker/.env
docker compose --env-file infrastructure/docker/.env -f infrastructure/docker/compose.yml up -d
```

El valor de ejemplo es solo para desarrollo local. Antes de compartir un
entorno, debe reemplazarse con una contraseña secreta. El archivo `.env` no se
versiona.

## 2. API

```powershell
dotnet restore LaGanga.sln
$env:ConnectionStrings__DefaultConnection = "Host=localhost;Database=la_ganga_dev;Username=la_ganga;Password=TU_CLAVE_LOCAL"
dotnet tool restore
dotnet ef database update --project src/backend/LaGanga.Infrastructure --startup-project src/backend/LaGanga.Api
dotnet run --project src/backend/LaGanga.Api
```

La API queda en `http://localhost:5185`. Sus comprobaciones son:

- `GET /api/health`: respuesta JSON usada por la interfaz.
- `GET /health`: comprobación técnica simple.

### Crear la primera cuenta administradora

La migración debe estar aplicada y PostgreSQL en ejecución. Configurá primero un
servidor SMTP de prueba o real mediante variables de entorno. Nunca guardés la
contraseña SMTP en Git:

```powershell
$env:Email__Host = "smtp.example.com"
$env:Email__Port = "587"
$env:Email__Username = "correo@dominio.com"
$env:Email__Password = "CONTRASENA_DE_APLICACION"
$env:Email__FromAddress = "correo@dominio.com"
$env:Email__FromName = "Tienda La Ganga"
$env:Email__EnableSsl = "true"
$env:LA_GANGA_ADMIN_USERNAME = "administrador"
$env:LA_GANGA_ADMIN_DISPLAY_NAME = "Administradora La Ganga"
$env:LA_GANGA_ADMIN_EMAIL = "correo@dominio.com"
dotnet run --project src/backend/LaGanga.Api -- --bootstrap-admin

Remove-Item Env:LA_GANGA_ADMIN_USERNAME
Remove-Item Env:LA_GANGA_ADMIN_DISPLAY_NAME
Remove-Item Env:LA_GANGA_ADMIN_EMAIL
```

El comando sólo crea la cuenta cuando todavía no existe ningún usuario. Las
contraseñas y los códigos se almacenan mediante hash seguro. El código dura diez
minutos, se usa una sola vez y, después de verificarlo, el sistema obliga a crear
una contraseña. Al crear la cuenta también carga los catálogos iniciales.

### Roles y cuentas del equipo

El sistema tiene tres roles iniciales: **Administrador** (todo), **Vendedor**
(solo punto de venta; consulta productos y existencias sin costos) y
**Encargado de inventario** (productos, catálogos e inventario, sin costos ni
cuentas). Las cuentas de cada persona se crean desde **Equipo** en el menú.

Si la base se creó antes de que existieran estos roles, sincronizalos una vez:

```powershell
dotnet run --project src/backend/LaGanga.Api -- --sync-roles
```

El comando agrega permisos y roles faltantes, da todos los permisos al
Administrador y nunca quita permisos ya asignados.

### Cargar los catálogos iniciales

Si la base ya tenía un administrador antes de este hito, cargá los catálogos
documentados en la especificación del Módulo 1 (marcas, cortes, tallas,
colores y categorías):

```powershell
dotnet run --project src/backend/LaGanga.Api -- --seed-catalogs
```

Cada catálogo se carga solo si está vacío, así que repetir el comando no
duplica datos ni pisa cambios hechos desde la pantalla **Catálogos**.

La autenticación utiliza una cookie de sesión `HttpOnly`, una sesión revocable
en PostgreSQL y un token CSRF separado para operaciones protegidas. La interfaz
consulta `GET /api/v1/auth/me` y dirige Administrador al panel o Vendedor al POS.

## 3. Interfaz

En otra terminal:

```powershell
Set-Location src/frontend/la-ganga-web
npm install
npm run dev
```

Abrir `http://127.0.0.1:5173`. Vite redirige las solicitudes `/api` hacia la
API local.

## 4. Verificación antes de guardar cambios

```powershell
dotnet build LaGanga.sln
# Opcional: habilita las pruebas de integración contra PostgreSQL. Cada
# ejecución crea y elimina su propia base temporal.
$env:LA_GANGA_TEST_CONNECTION = "Host=localhost;Database=postgres;Username=la_ganga;Password=TU_CLAVE_LOCAL"
dotnet test LaGanga.sln --no-build

Set-Location src/frontend/la-ganga-web
npm run lint
npm run build
```

Sin `LA_GANGA_TEST_CONNECTION`, las pruebas de integración se omiten.

GitHub Actions (`.github/workflows/ci.yml`) ejecuta lo mismo en cada pull request
y en cada cambio a `master`: compila con advertencias como errores, verifica que
no falten migraciones, aplica las migraciones a una base vacía y corre todas las
pruebas contra PostgreSQL 16. Si el modelo cambió sin migración, el registro del
job incluye la migración generada para revisarla.

## MVP: venta, cajas y modo sin conexión

Variables útiles al arrancar la API:

- `Database__AutoMigrate=true`: aplica migraciones y sincroniza roles y permisos
  al iniciar (lo usa el despliegue; en desarrollo basta con `dotnet ef database update`).
- `AllowedHosts`: dominios aceptados (en producción, el dominio de la tienda).

Flujo recomendado para una prueba local:

1. Crear el administrador (`--bootstrap-admin`) y entrar a la interfaz.
2. En **Equipo**, crear las cuentas de vendedor (rol *Vendedor*: solo POS).
3. En **Configuración**, revisar la tasa del dólar (36.7 por defecto), los bancos
   y los datos del recibo.
4. En **Productos**, crear productos o usar **Importar** con la plantilla CSV.
5. Entrar como vendedor, abrir **Caja 1** y vender. Para probar el modo sin
   conexión, cortá la red del navegador (DevTools → Network → Offline), vendé,
   volvé a conectar y comprobá que la venta se sincroniza una sola vez.
6. Cerrar la caja (arqueo) y revisar el consolidado en **Caja y cierres**.

Fotos y reportes:

- Las fotos se guardan en la carpeta indicada por `Storage__ImagesPath` (por
  defecto `data/images` junto a la API; en el despliegue, el volumen `api_images`).
- Los reportes `.xlsx` se generan en el servidor desde **Reportes** (ventas,
  existencias, movimientos y cierres), con fechas de Managua.

Socios e inversión (solo administrador):

- En **Socios e inversión → Gestionar socios** se crean los socios. Al ingresar
  mercadería (Inventario → Entrada, Productos o Importar) el administrador elige
  el socio, el costo y el precio de esa entrada.
- Elegí **Interno** para incluir sus productos en las ventas principales o **Externo**
  para separar sus cobros al cierre. Al actualizar, solo la socia existente **Nazaret**
  queda como externa. Los demás socios quedan como internos.
  La clasificación se guarda al registrar la operación en el servidor. Una edición
  posterior del socio o del lote conserva el desglose de los cierres anteriores.
- Contá todo el efectivo una sola vez, incluido el fondo. Tras el cuadre, consultá
  **Efectivo a separar** para cada socio externo. Los importes se muestran en C$
  equivalentes. Los cobros por transferencia y tarjeta se detallan aparte. El recibo
  del cliente conserva su diseño y omite los datos de los socios.
- En facturas mixtas se prorratea el descuento solo entre los productos. Los medios
  de pago se distribuyen según el importe neto de cada parte, incluido el envío.
  El fondo y el delivery quedan fuera de los saldos de los socios.
- El cambio de talla no mueve dinero. En un cambio de producto se descuenta el crédito
  reconocido al dueño original y se acredita la prenda nueva a su dueño. Solo se cobra
  o devuelve la diferencia. La compensación entre dueños queda separada del efectivo.
- Las ventas descuentan de la entrada más antigua (PEPS); por eso el módulo sabe
  de qué socio fue lo vendido. Las ventas anteriores a esta función no tienen socio.
- Una venta hecha sin conexión que deje el saldo negativo queda «sin socio» hasta
  que una entrada cubra el faltante.

Reglas que conviene recordar:

- La venta ya ocurrió físicamente: el servidor **siempre acepta** una venta válida
  y la marca *Requiere revisión* si el stock quedó negativo, el precio o la tasa
  no coinciden con los vigentes o la caja ya estaba cerrada.
- No se vende sin existencias: el POS no deja agregar una prenda con stock 0 ni más unidades de las que hay; el servidor rechaza esas ventas. La única excepción es una venta hecha sin conexión, que no se puede rechazar y queda para revisión.
- Descuentos hasta el límite del vendedor (10 % por defecto) se aplican solos;
  por encima requieren usuario y contraseña de un administrador (solo con conexión).
- Los dólares se aceptan en efectivo, transferencia y tarjeta; el cambio sale solo del efectivo y siempre en córdobas.
- El cierre de caja concilia cada método contra su fuente: efectivo contra el conteo, transferencias contra el banco y tarjeta contra el cierre de lote de la terminal, por moneda.

## Alcance actual

- Base ejecutable, acceso por sesión, roles y permisos.
- **Cuentas y roles reales** (Hito 2): pantalla **Equipo** para crear cuentas,
  asignar roles, desactivarlas y cambiar contraseñas. El menú se adapta a los
  permisos de cada persona.
- **Catálogos reales** (Hito 3): categorías jerárquicas, marcas, cortes, grupos
  de tallas, tallas y colores, guardados en PostgreSQL y editables desde
  **Catálogos** en el menú.
- **MVP de ventas** (ver [contrato de API](30-mvp-contrato-api.md)): productos,
  inventario y Kardex, cajas, ventas con pagos mixtos y descuentos, cierres,
  auditoría y configuración, todo con datos reales en PostgreSQL.
- Los módulos de la maqueta original (compras, clientes, promociones, sucursales,
  tienda en línea, reportes, contabilidad) se retiraron del menú hasta que existan.
