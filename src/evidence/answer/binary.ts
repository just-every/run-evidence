const actionPattern = '[a-z][a-z0-9-]*(?: [a-z0-9-]+)+'
const questionPattern = new RegExp(`^do you (${actionPattern})\\?$`)
const policyPattern = new RegExp(`^we (?:(do not|don['’]t|never) )?(${actionPattern})\\.$`)
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
const ambiguous = new Set([
 'and', 'or', 'nor', 'not', 'never', 'no',
 'if', 'unless', 'except', 'whether', 'when', 'where', 'only', 'could', 'would', 'should', 'may', 'might',
 'it', 'they', 'them', 'their', 'this', 'that', 'these', 'those', 'our', 'we', 'us', 'my', 'me', 'you',
])

export function binaryQuestion(question: string): string | undefined {
 const action = questionPattern.exec(normalize(question))?.[1]
 if (!action || action.split(/[ -]/).some(word => ambiguous.has(word))) return
 return action.replace(/\byour\b/g, 'our')
}

export interface PolicyChoice { action: string; affirmative: boolean; contradictory: boolean }

export function policyChoice(body: string, quote: string): PolicyChoice | undefined {
 // A blank line can occur inside a fenced example or a scoped section.
 // Infer only from plain policy bodies made up entirely of company statements.
 const paragraphs = body.trim().split(/\r?\n[^\S\r\n]*\r?\n/).map(p => p.trim())
 const statements = paragraphs.map(p => policyPattern.exec(normalize(p)))
 if (statements.some(s => !s)) return
 const match = statements[paragraphs.indexOf(quote)]
 if (!match) return
 const affirmative = !match[1]
 return {
  action: match[2],
  affirmative,
  contradictory: statements.some(s => s && s[2] === match[2] && Boolean(s[1]) === affirmative),
 }
}
