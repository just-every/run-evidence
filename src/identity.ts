import type { EditionIdentity } from './base/identity'
import { branding, business } from './business-profile'
export const identity: EditionIdentity = {
 product: 'Evidence', deployment: 'Evidence',
 purpose: '{deployment}’s controls, proof and review folders, in one private workspace.',
 tagline: 'Evidence tests your controls around the clock, collects the proof, fixes what drifts, and hands your auditor everything they ask for. Free and open source, MIT licensed.',
 signInPath: '/signin', runSite: 'https://run-evidence.com', installedHome: 'lobby',
 theme: '/rer-theme.css', mark: '/brand/mark.svg', fonts: '/fonts/fonts.css', accentColor: '#16181d',
}
export const installedIdentity: EditionIdentity = {
 ...identity, product: business?.name ?? identity.product, deployment: branding.name, accentColor: branding.primaryColor,
}
