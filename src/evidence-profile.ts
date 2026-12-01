import source from './evidence-profile.json'
import { cadences, type Cadence } from './evidence/model'

interface DeskProfile {
 purpose: string
 deskIntro: string
 defaultCadence: string
 initialScope: { label: string; choices: string[] } | null
}

const profile: DeskProfile = source
const boundedText = (value: string, limit: number) =>
 typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value)

if (!boundedText(profile.purpose, 300) || !profile.purpose.includes('{deployment}') ||
    !boundedText(profile.deskIntro, 300) || !(cadences as readonly string[]).includes(profile.defaultCadence)) {
 throw new Error('Invalid purpose, deskIntro or defaultCadence in src/evidence-profile.json.')
}
const scope = profile.initialScope
if (scope && (!boundedText(scope.label, 50) || !Array.isArray(scope.choices) ||
    scope.choices.length < 1 || scope.choices.length > 25 ||
    !scope.choices.every(choice => boundedText(choice, 200)) ||
    new Set(scope.choices).size !== scope.choices.length)) {
 throw new Error('Initial scope needs a label and 1–25 distinct choices in src/evidence-profile.json.')
}

export const evidenceProfile = { ...profile, defaultCadence: profile.defaultCadence as Cadence }
