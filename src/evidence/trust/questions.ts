import type { publicFeed } from './data'

export const questionLimit = 500
const questionWords = new Set('a about an and are as at be by can could did do does for from have has i in is it me of on or our please say should tell that the their them they this to us we were what which will with would you your'.split(' '))
const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })

function words(value: string) {
 const tokens = value.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? []
 return tokens.filter(word => !questionWords.has(word)).map(word => word.replace(/^encrypt(?:s|ed|ing|ion)?$/, 'encrypt').replace(/ies$/, 'y').replace(/([^s])s$/, '$1'))
}

interface Citation { id: string; title: string; published_at: string; excerpt: string; href: string }

export function answerQuestion(question: string, sources: Awaited<ReturnType<typeof publicFeed>>, page: string) {
 const terms = [...new Set(words(question))]
 const citations: Citation[] = []
 if (terms.length) for (const source of sources) {
  if (!source.published_at) continue
  // Match the quoted text itself. Keep the surrounding paragraph with the
  // matching sentence so that nearby qualifications stay with the excerpt.
  const excerpt = source.body.split(/\r?\n\s*\r?\n/).map(paragraph => paragraph.trim()).find(paragraph => {
   if (!paragraph) return false
   for (const { segment } of sentences.segment(paragraph)) {
    const matches = new Set(words(segment))
    if (terms.every(term => matches.has(term))) return true
   }
   return false
  })
  if (!excerpt) continue
  const { id, title, published_at } = source
  const sourcePage = source.visibility === 'public' ? '/trust' : page
  citations.push({ id, title, published_at, excerpt, href: `${sourcePage}#statement-${id}` })
  if (citations.length === 3) break
 }
 if (citations.length) return { status: 'answered' as const, citations }
 return { status: 'unsupported' as const, citations, message: 'The statements available to you don’t answer this question. Contact the company directly if you need more information or access to a restricted statement.' }
}
