import configuration from './branding.json'

export const branding: { name: string; primaryColor: string; trustDescription?: string } = configuration

export const brandTheme = {
 href: '/rer-theme.css',
 productName: branding.name,
 // The seed palette still supplies the button style for the stock branding.
 accentColor: branding.primaryColor === '#16181d' ? undefined : branding.primaryColor,
}
