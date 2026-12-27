/**
 * e2e contra el backend real: cambio por otro producto con la subventana de selección, el resumen fijo
 * y el descuento automático de la venta original. Requiere API en :5185 (usuario admin) y `vite preview`
 * en :4173. Uso: node e2e/exchange-product.mjs   (SHOTS=/ruta guarda capturas, VIEWPORT=390x844 para celular)
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const require = createRequire(import.meta.url)
const { chromium, request } = require('playwright')
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4173'
const PASSWORD = process.env.ADMIN_PASSWORD ?? 'Clave-demo-2026-ganga'
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const run = String(Date.now()).slice(-6)

let failures = 0
const check = (ok, msg) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures += 1 }

async function client(username, password) {
  const ctx = await request.newContext({ baseURL: BASE })
  const login = await ctx.post('/api/v1/auth/login', { data: { username, password } })
  if (!login.ok()) throw new Error(`login ${username}: ${login.status()}`)
  const csrf = (await ctx.storageState()).cookies.find((c) => c.name === 'la_ganga_csrf')?.value
  const headers = { 'X-CSRF-Token': decodeURIComponent(csrf ?? '') }
  const call = async (method, url, data) => {
    const res = await ctx[method](url, { data, headers })
    if (!res.ok()) throw new Error(`${method} ${url} → ${res.status()} ${await res.text()}`)
    return res.status() === 204 ? null : res.json()
  }
  return { get: (u) => call('get', u), post: (u, d) => call('post', u, d), ctx }
}

const admin = await client('admin', PASSWORD)
const items = async (kind) => (await admin.get(`/api/v1/catalog/${kind}?pageSize=100`)).items
const [categories, brands, sizes, colors] = await Promise.all(['categories', 'brands', 'sizes', 'colors'].map(items))
const size = (name) => sizes.find((s) => s.name === name)?.id
const color = (name) => colors.find((c) => c.name === name)?.id
const mk = (name, price, variants) => admin.post('/api/v1/products', {
  name: `${name} ${run}`, categoryId: categories[0].id, brandId: brands[0].id, cutId: null, basePrice: price,
  variants: variants.map(([s, c, qty]) => ({ sizeId: size(s), colorId: color(c), barcode: null, priceOverride: null, cost: 100, initialQuantity: qty })),
})
const blusa = await mk('Blusa satín', 500, [['M', 'Negro', 6]])
const jean = await mk('Jean Slim', 700, [['M', 'Negro', 4], ['L', 'Negro', 1], ['M', 'Azul', 2]])
const basica = await mk('Blusa básica', 400, [['M', 'Negro', 3]])
const blusaVariant = blusa.variants[0].id

// Vendedor con su propia caja
const roles = await admin.get('/api/v1/users/roles')
const roleId = roles.find((r) => r.name === 'Vendedor').id
const username = `vendedor.cambio${run}`
await admin.post('/api/v1/users', { username, displayName: `Vendedor ${run}`, password: PASSWORD, roleIds: [roleId] })
const seller = await client(username, PASSWORD)
const registers = await seller.get('/api/v1/cash/registers')
const free = registers.find((r) => r.openSession === null)
if (!free) throw new Error('No hay una caja libre: cierra una caja abierta y vuelve a correr')
const session = await seller.post('/api/v1/cash/sessions', { registerId: free.id, openingFloatNio: 0, openingFloatUsd: 0 })
const sell = async () => (await seller.post('/api/v1/pos/sales', {
  clientSaleId: crypto.randomUUID(), cashSessionId: session.id, channel: 'Store', createdAtUtc: new Date().toISOString(), isOffline: false,
  lines: [{ variantId: blusaVariant, quantity: 1, unitPrice: 500 }], discount: { type: 'Percent', value: 10 },
  payments: [{ method: 'Cash', currency: 'NIO', amount: 450, exchangeRate: null, bank: null, reference: null }], note: null,
})).sale
const saleCharge = await sell()   // se cambiará por el Jean (más caro)
const saleRefund = await sell()   // se cambiará por la blusa básica (más barata)

const browser = await chromium.launch()
const [vw, vh] = (process.env.VIEWPORT ?? '1280x900').split('x').map(Number)
const page = await browser.newPage({ viewport: { width: vw, height: vh } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('auth/me') && !r.url().includes('exchanges/lookup')) errors.push(`${r.status()} ${r.url()}`) })
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }) }

await page.goto(BASE)
await page.getByLabel(/usuario/i).fill(username)
await page.getByPlaceholder('Tu contraseña').fill(PASSWORD)
await page.getByRole('button', { name: 'Entrar al sistema' }).click()
await page.locator('#pv-scan-input').waitFor({ timeout: 15000 })

async function openExchange(number) {
  await page.getByRole('button', { name: 'Cambios', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'Cambios con recibo' })
  await dlg.getByLabel('Número del recibo').fill(number)
  await dlg.getByRole('button', { name: 'Buscar' }).click()
  await dlg.getByRole('tab', { name: 'Otro producto' }).click()
  return dlg
}

// ---- 1. El cliente paga la diferencia (Jean Slim C$700 por la blusa de C$500, que se pagó a C$450)
let dlg = await openExchange(saleCharge.number)
await shot('1-abierto')
check(await dlg.getByText('Elegida sola: es la única prenda que se puede cambiar de este recibo.').isVisible(), 'la única prenda del recibo se elige sola')
check(await dlg.getByRole('button', { name: /Buscar producto o escanear etiqueta/ }).isVisible(), 'el paso 2 ofrece un botón grande para buscar o escanear')
check(await dlg.getByText('Se activa al elegir el producto.', { exact: false }).isVisible(), 'el paso 3 aparece bloqueado')
const cta = dlg.getByRole('button', { name: /Registrar cambio/ })
check(await cta.isDisabled(), 'el botón de registrar está apagado')
check(await dlg.getByText('Falta elegir el producto', { exact: false }).first().isVisible() || await dlg.getByText(/producto con existencia/).isVisible(), 'y dice por qué')

await dlg.getByRole('button', { name: /Buscar producto o escanear etiqueta/ }).click()
const picker = page.getByRole('dialog', { name: 'Elegí el producto que se lleva' })
await picker.waitFor()
check(await picker.getByRole('button', { name: /Talla M/, pressed: true }).isVisible(), 'la subventana abre filtrada por la talla M de la prenda que regresa')
await picker.getByRole('button', { name: new RegExp(`Jean Slim ${run}`) }).click()
await shot('2-selector')
const chipNegroM = picker.getByRole('button', { name: /Talla M, Negro, 4 disponibles/ })
check(await chipNegroM.isVisible(), 'al tocar un producto aparece su matriz color × talla con existencias')
check(await picker.getByLabel(/Talla L, Negro: sin existencia|Talla L, Azul: sin existencia/).first().isVisible(), 'las combinaciones sin existencia salen tachadas')
await chipNegroM.click()
check(await picker.getByText(/Elegido: Jean Slim .* · M · Negro · C\$\s?700\.00/).isVisible(), 'el pie dice qué se eligió')
await picker.getByRole('button', { name: 'Elegir este producto' }).click()
await picker.waitFor({ state: 'detached' })
check(await dlg.isVisible(), 'al elegir se cierra solo la subventana')

const side = dlg.getByRole('complementary', { name: 'Resumen del cambio' })
await shot('3-elegido')
check(await side.getByText('Cliente paga').isVisible(), 'el resumen dice «Cliente paga»')
check(await side.getByText('C$ 200.00').first().isVisible() || await side.getByText('C$200.00').first().isVisible(), 'y la diferencia es C$200.00 (700 − 500, a precio de lista porque el producto nuevo cuesta más)')
check(await dlg.getByText(/descuento/i).count() === 0 || !(await dlg.getByText(/Esta venta tuvo/).isVisible().catch(() => false)), 'sin pregunta de descuento cuando el producto cuesta más')
check(await side.getByLabel('Usuario').isVisible(), 'el vendedor ve la autorización del administrador en el resumen')
check(await cta.isDisabled(), 'sin autorización el botón sigue apagado')
await dlg.getByRole('button', { name: 'Efectivo' }).click()
await side.getByLabel('Usuario').fill('admin')
await side.locator('input[type=password]').fill(PASSWORD)
check(/cobrar C\$\s?200\.00/.test(await cta.innerText()), 'el botón dice la acción y el monto: «Registrar cambio y cobrar C$ 200.00»')
await cta.click()
await page.getByRole('dialog', { name: 'Cambio registrado' }).waitFor()
check(await page.getByText(/Diferencia cobrada: C\$\s?200\.00/).isVisible(), 'queda registrado: diferencia cobrada C$200.00')
await shot('4-registrado')
await page.getByRole('button', { name: 'Listo' }).click()

// ---- 2. Se devuelve dinero (blusa básica C$400): el descuento sale solo del recibo
dlg = await openExchange(saleRefund.number)
await dlg.getByRole('button', { name: /Buscar producto o escanear etiqueta/ }).click()
const picker2 = page.getByRole('dialog', { name: 'Elegí el producto que se lleva' })
await picker2.getByLabel('Buscar o escanear producto nuevo').fill(`básica ${run}`)
check(await picker2.getByText('1 producto').isVisible(), 'la búsqueda filtra la lista')
check(await picker2.getByRole('button', { name: /Talla M, Negro, 3 disponibles/ }).isVisible(), 'con un solo resultado se despliega solo')
await picker2.getByRole('button', { name: /Talla M, Negro, 3 disponibles/ }).click()
await picker2.getByRole('button', { name: 'Elegir este producto' }).click()
await picker2.waitFor({ state: 'detached' })
const side2 = dlg.getByRole('complementary', { name: 'Resumen del cambio' })
await shot('5-devolucion')
check(await dlg.getByText('Esta venta tuvo 10% de descuento').isVisible(), 'aparece solo el descuento de la venta original (10%), sin que el cajero lo escriba')
check(await dlg.getByText(/La prenda se pagó a C\$\s?450\.00/).isVisible(), 'y se reconoce lo que se pagó: C$450.00')
check(await dlg.getByRole('button', { name: 'Cambiar valor' }).count() === 0, 'el vendedor no puede cambiar ese valor (solo un administrador)')
check(await side2.getByText('Devolver al cliente').isVisible(), 'el resumen dice «Devolver al cliente»')
check(await dlg.getByText(/Se devuelve al cliente/).first().isVisible(), 'y el paso 3 también')
check(await dlg.getByText(/50\.00/).first().isVisible(), 'la devolución es C$50.00 (450 − 400)')
const cta2 = dlg.getByRole('button', { name: /Registrar cambio/ })
check(await cta2.isDisabled(), 'apagado hasta elegir cómo se devuelve y autorizar')
check(await dlg.getByText(/Elegí cómo se devolvió la diferencia/).isVisible(), 'y dice qué falta, junto al botón')
await dlg.getByRole('button', { name: 'Efectivo' }).click()
await side2.getByLabel('Usuario').fill('admin')
await side2.locator('input[type=password]').fill(PASSWORD)
check(/devolver C\$\s?50\.00/.test(await cta2.innerText()), 'el botón dice «Registrar cambio y devolver C$ 50.00»')
await cta2.click()
await page.getByRole('dialog', { name: 'Cambio registrado' }).waitFor()
check(await page.getByText(/Diferencia devuelta: C\$\s?50\.00/).isVisible(), 'queda registrado: diferencia devuelta C$50.00')

// ---- 3. El servidor tiene los mismos números
const summary = await seller.get(`/api/v1/cash/sessions/${session.id}/summary`)
check(summary.totals.exchangeChargesNio === 200 && summary.totals.exchangeRefundsNio === 50, 'el cierre de la caja trae cobro 200 y devolución 50')
check(summary.expectedCashNio === 900 + 200 - 50, 'el efectivo esperado es 900 (ventas) + 200 − 50 = 1,050')
check(errors.length === 0, `sin errores de red ni de página${errors.length ? ': ' + errors.join(' | ') : ''}`)
// Deja la caja libre para la próxima corrida.
await seller.post(`/api/v1/cash/sessions/${session.id}/close`, { countedCashNio: summary.expectedCashNio, countedCashUsd: 0 })
await browser.close()
console.log(failures === 0 ? 'TODO OK' : `${failures} FALLAS`)
process.exit(failures === 0 ? 0 : 1)
