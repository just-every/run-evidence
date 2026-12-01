import branding from './branding.json'
import { ink } from './base/theme-frame'

export const seedAccent = '#16181d'
export const seedTheme = '/rer-theme.css'
if (!/^#[0-9a-f]{6}$/i.test(branding.primaryColor)) throw new Error('Brand colour must be a six-digit hex value in src/branding.json.')

// Keep the approved seed palette unless this checkout sets its own colour.
export const brandAccent = branding.primaryColor.toLowerCase() === seedAccent ? undefined : branding.primaryColor
const customTheme = '/installation-theme.css'
export const installationTheme = brandAccent ? customTheme : seedTheme

export function installationThemeResponse(path: string, method: string) {
 if (!brandAccent || path !== customTheme || !['GET', 'HEAD'].includes(method)) return null
 const css = `@import url("${seedTheme}");\n:root{--rer-accent:${brandAccent};--rer-accent-text:${ink(brandAccent)}}\n`
 return new Response(method === 'HEAD' ? null : css, {
  headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
 })
}
