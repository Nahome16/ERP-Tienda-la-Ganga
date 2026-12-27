/**
 * e2e contra el backend real: cambio de talla o color con tarjetas con foto, tallas en chips, resumen y
 * botón en el pie. Requiere API en :5185 (usuario admin) y `vite preview` en :4173.
 * Uso: node e2e/exchange-size.mjs   (SHOTS=/ruta guarda capturas, VIEWPORT=390x844 para celular)
 */
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { BASE, PASSWORD, setup } from './real-api.mjs'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const SHOTS = process.env.SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

let failures = 0
const check = (ok, msg) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) failures += 1 }

const { admin, username, product, sell, closeCash, session, seller } = await setup()
const camisa = await product('Camisa LordClub', 450, [['M', 'Gris', 3], ['S', 'Gris', 2], ['L', 'Gris', 3], ['XL', 'Gris', 0], ['M', 'Azul', 4], ['L', 'Azul', 2]])
const polo = await product('Polo Cambridge', 470, [['M', 'Beige', 2], ['XL', 'Beige', 2], ['M', 'Azul', 1]])
const idOf = (p, size, color) => p.variants.find((v) => v.sizeName === size && v.colorName === color).id
const saleTwo = await sell([[idOf(camisa, 'M', 'Gris'), 1, 450], [idOf(polo, 'M', 'Beige'), 1, 470]])
const saleOne = await sell([[idOf(camisa, 'M', 'Azul'), 1, 450]])

const browser = await chromium.launch()
const [vw, vh] = (process.env.VIEWPORT ?? '1280x900').split('x').map(Number)
const page = await browser.newPage({ viewport: { width: vw, height: vh } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('auth/me') && !r.url().includes('exchanges/lookup')) errors.push(`${r.status()} ${r.url()}`) })
const shot = async (name) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: join(SHOTS, `${name}.png`) }) } }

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
  await dlg.getByRole('checkbox').first().waitFor()
  return dlg
}
const footerOf = (dlg) => dlg.locator('footer')

// ---- 1. Recibo con dos prendas: ninguna marcada
let dlg = await openExchange(saleTwo.number)
await shot('1-recibo')
check(await dlg.getByRole('tab', { name: 'Talla o color', selected: true }).isVisible(), 'la pestaña se llama «Talla o color» y es la primera')
check(await dlg.getByRole('checkbox').count() === 2, 'cada prenda del recibo es una tarjeta que se marca con un toque')
check(await dlg.getByText('Cambiar recibo').isVisible(), 'el recibo queda en una barra con «Cambiar recibo» y el plazo')
check(await dlg.getByLabel('Número del recibo').count() === 0, 'el buscador ya no ocupa espacio una vez cargado el recibo')
const cta = footerOf(dlg).getByRole('button', { name: /Registrar/ })
check(await cta.isDisabled() && await footerOf(dlg).getByText('Tocá la prenda que regresa.').isVisible(), 'el botón está apagado y dice por qué')

// ---- 2. Marcar la camisa: aparecen las tallas con su existencia
await dlg.getByRole('checkbox', { name: /Camisa LordClub/ }).click()
await shot('2-marcada')
check(await dlg.getByRole('button', { name: 'Talla L, Gris, 3 disponibles' }).isVisible(), 'se muestran las otras tallas del mismo color con existencia')
check(await dlg.getByLabel('Talla M, Gris: es la que tiene ahora').isVisible(), 'la talla actual sale marcada «ahora»')
check(await dlg.getByRole('button', { name: /Talla XL, Gris, agotada/ }).isDisabled(), 'la talla agotada no se puede elegir')
check(await dlg.getByText('Otros colores').isVisible() && await dlg.getByRole('button', { name: /Talla M, Azul, \d+ disponibles/ }).isVisible(), 'y debajo los otros colores del producto')
check(await footerOf(dlg).getByText('Elegí la talla o el color que se lleva.').isVisible(), 'el pie pide elegir la talla')
await dlg.getByRole('button', { name: 'Talla L, Gris, 3 disponibles' }).click()
check(await footerOf(dlg).getByText(/M Gris → L Gris/).isVisible() && await footerOf(dlg).getByText('No se mueve dinero').isVisible(), 'el pie resume «M Gris → L Gris · No se mueve dinero»')

// ---- 3. Segunda prenda: color distinto
await dlg.getByRole('checkbox', { name: /Polo Cambridge/ }).click()
await dlg.getByRole('button', { name: 'Talla XL, Beige, 2 disponibles' }).click()
await dlg.locator('footer').scrollIntoViewIfNeeded()
await shot('3-dos-prendas')
check(await footerOf(dlg).getByText('2 prendas').isVisible(), 'con dos prendas el pie cuenta «2 prendas»')
check(/Registrar 2 cambios/.test(await cta.innerText()), 'y el botón dice «Registrar 2 cambios»')
check(await cta.isDisabled() && await footerOf(dlg).getByText('Falta la autorización del administrador.').isVisible(), 'el vendedor necesita la autorización del administrador y el pie lo dice')
await dlg.getByLabel('Usuario').fill('admin')
await dlg.locator('input[type=password]').fill(PASSWORD)
await cta.click()
await page.getByRole('dialog', { name: 'Cambio registrado' }).waitFor()
await shot('4-registrado')
await page.getByRole('button', { name: 'Listo' }).click()

// ---- 4. El servidor movió las existencias
const stock = async (p, size, color) => (await admin.get(`/api/v1/products/${p.id}`)).variants.find((v) => v.sizeName === size && v.colorName === color).stock
check(await stock(camisa, 'M', 'Gris') === 3 && await stock(camisa, 'L', 'Gris') === 2, 'camisa: M Gris volvió (3) y L Gris salió (2)')
check(await stock(polo, 'M', 'Beige') === 2 && await stock(polo, 'XL', 'Beige') === 1, 'polo: M Beige volvió (2) y XL Beige salió (1)')

// ---- 5. Recibo con una sola prenda: ya viene marcada; «Elegir otro producto…» pasa al otro modo
dlg = await openExchange(saleOne.number)
check(await dlg.getByRole('checkbox', { name: /Camisa LordClub/ }).getAttribute('aria-checked') === 'true', 'si el recibo tiene una sola prenda, ya viene marcada')
check(await dlg.getByRole('button', { name: 'Talla S, Azul, 0 disponibles' }).count() === 0, 'sin sorpresas: solo se ofrecen tallas que existen')
await dlg.getByRole('button', { name: 'Elegir otro producto…' }).click()
check(await dlg.getByRole('tab', { name: 'Otro producto', selected: true }).isVisible(), 'pasa a «Otro producto»')
check(await dlg.getByText('Elegida sola', { exact: false }).isVisible() || await dlg.getByText(/pagó C\$\s?450\.00/).isVisible(), 'con la prenda ya elegida')
await dlg.getByRole('button', { name: 'Cancelar' }).click()

check(errors.length === 0, `sin errores de red ni de página${errors.length ? ': ' + errors.join(' | ') : ''}`)
// Deja la caja libre para la próxima corrida.
const summary = await seller.get(`/api/v1/cash/sessions/${session.id}/summary`)
await closeCash(summary.expectedCashNio)
await browser.close()
console.log(failures === 0 ? 'TODO OK' : `${failures} FALLAS`)
process.exit(failures === 0 ? 0 : 1)
