// Utilidades para los e2e contra el backend real (API en :5185 detrás de `vite preview` en :4173).
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { request } = require('playwright')

export const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4173'
export const PASSWORD = process.env.ADMIN_PASSWORD ?? 'Clave-demo-2026-ganga'
export const run = String(Date.now()).slice(-6)

/** Cliente HTTP con sesión y token CSRF: `get(url)` y `post(url, data)` devuelven JSON y fallan si la respuesta no es 2xx. */
export async function client(username, password) {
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

/** Administrador, catálogos y ayudas para crear productos, un vendedor con caja abierta y ventas. */
export async function setup() {
  const admin = await client('admin', PASSWORD)
  const items = async (kind) => (await admin.get(`/api/v1/catalog/${kind}?pageSize=100`)).items
  const [categories, brands, sizes, colors] = await Promise.all(['categories', 'brands', 'sizes', 'colors'].map(items))
  const id = (list, name, what) => {
    const found = list.find((item) => item.name === name)
    if (!found) throw new Error(`No existe ${what} «${name}» en los catálogos`)
    return found.id
  }
  /** variants: [talla, color, cantidad][] */
  const product = (name, price, variants) => admin.post('/api/v1/products', {
    name: `${name} ${run}`, categoryId: categories[0].id, brandId: brands[0].id, cutId: null, basePrice: price,
    variants: variants.map(([size, color, qty]) => ({ sizeId: id(sizes, size, 'la talla'), colorId: id(colors, color, 'el color'), barcode: null, priceOverride: null, cost: 100, initialQuantity: qty })),
  })
  const roles = await admin.get('/api/v1/users/roles')
  const roleId = roles.find((r) => r.name === 'Vendedor').id
  const username = `vendedor.cambio${run}`
  await admin.post('/api/v1/users', { username, displayName: `Vendedor ${run}`, password: PASSWORD, roleIds: [roleId] })
  const seller = await client(username, PASSWORD)
  const registers = await seller.get('/api/v1/cash/registers')
  const free = registers.find((r) => r.openSession === null)
  if (!free) throw new Error('No hay una caja libre: cierra una caja abierta y vuelve a correr')
  const session = await seller.post('/api/v1/cash/sessions', { registerId: free.id, openingFloatNio: 0, openingFloatUsd: 0 })
  /** lines: [variantId, cantidad, precio][]; paga todo en efectivo. */
  const sell = async (lines, { discountPercent = 0 } = {}) => {
    const total = lines.reduce((sum, [, qty, price]) => sum + qty * price, 0)
    const paid = Math.round(total * (100 - discountPercent)) / 100
    return (await seller.post('/api/v1/pos/sales', {
      clientSaleId: crypto.randomUUID(), cashSessionId: session.id, channel: 'Store', createdAtUtc: new Date().toISOString(), isOffline: false,
      lines: lines.map(([variantId, quantity, unitPrice]) => ({ variantId, quantity, unitPrice })),
      discount: discountPercent > 0 ? { type: 'Percent', value: discountPercent } : null,
      payments: [{ method: 'Cash', currency: 'NIO', amount: paid, exchangeRate: null, bank: null, reference: null }], note: null,
    })).sale
  }
  const closeCash = async (countedCashNio) => seller.post(`/api/v1/cash/sessions/${session.id}/close`, { countedCashNio, countedCashUsd: 0 })
  return { admin, seller, username, session, product, sell, closeCash }
}
