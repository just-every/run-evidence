import type { EditionIdentity } from './base/identity'
import branding from './branding.json'
import { installationTheme, seedAccent, seedTheme } from './branding'
import { evidenceProfile } from './evidence-profile'
export const seedIdentity: EditionIdentity = {
 product: 'Evidence', deployment: 'Evidence',
 purpose: '{deployment}’s controls, proof and review folders, in one private workspace.',
 tagline: 'Evidence tests your controls around the clock, collects the proof, fixes what drifts, and hands your auditor everything they ask for. Free and open source, MIT licensed.',
 signInPath: '/signin', runSite: 'https://run-evidence.com', installedHome: 'lobby',
 theme: seedTheme, mark: '/brand/mark.svg', fonts: '/fonts/fonts.css', accentColor: seedAccent,
}
export const identity: EditionIdentity = {
 ...seedIdentity, deployment: branding.name, purpose: evidenceProfile.purpose,
 theme: installationTheme, accentColor: branding.primaryColor,
}
