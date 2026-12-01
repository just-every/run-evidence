import savedBranding from './branding.json' with { type: 'json' }
import { groups } from './evidence/model.ts'

interface BusinessProfile {
 name?: string
 primaryColor?: string
 deskIntro?: string
 groupLabels?: Partial<Record<(typeof groups)[number], string>>
 ownerUploadSensitivity?: 'standard' | 'sensitive'
}

declare const __EVIDENCE_BUSINESS_PROFILE__: BusinessProfile | null
export const business = typeof __EVIDENCE_BUSINESS_PROFILE__ === 'undefined' ? null : __EVIDENCE_BUSINESS_PROFILE__
export const branding = {
 name: business?.name ?? savedBranding.name,
 primaryColor: business?.primaryColor ?? savedBranding.primaryColor,
}
export const applicationName = business?.name ?? 'Evidence'
export const applicationTheme = { href: '/rer-theme.css', productName: applicationName, accentColor: business?.primaryColor ?? '#16181d' }
export const groupLabel = (key: string) => business?.groupLabels?.[key as (typeof groups)[number]] ?? key

export function validateBusinessProfile(input: unknown): BusinessProfile {
 const fail = (field: string): never => { throw new Error(`Invalid business.local.json field: ${field}.`) }
 const object = (value: unknown, field: string) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : fail(field)
 const label = (value: unknown, max: number) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max
 const fields = object(input, 'profile')
 for (const [key, value] of Object.entries(fields)) {
  switch (key) {
   case 'name': if (!label(value, 80)) fail(key); break
   case 'deskIntro': if (!label(value, 240)) fail(key); break
   case 'primaryColor': if (typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value)) fail(key); break
   case 'ownerUploadSensitivity': if (value !== 'standard' && value !== 'sensitive') fail(key); break
   case 'groupLabels':
    for (const [group, name] of Object.entries(object(value, key))) {
     if (!(groups as readonly string[]).includes(group) || !label(name, 60)) fail(`${key}.${group}`)
    }
    break
   default: fail(key)
  }
 }
 return fields as BusinessProfile
}
