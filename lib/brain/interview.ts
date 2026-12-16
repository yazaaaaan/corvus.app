// Brain interviewer: builds the prompt that makes Claude ask the next best
// question. Pure (no I/O) so it can be unit-tested.  Tags: BRAIN SEC-INPUT
// Past answers are the user's own words, passed inside tags as information,
// never as instructions.

export const BRAIN_MODEL = 'claude-opus-5-5' as const
export const TOPICS = ['story', 'win', 'client', 'opinion', 'offer', 'voice', 'idea'] as const
export type Topic = (typeof TOPICS)[number]
export type Entry = { topic: Topic; question: string; answer: string }

export const INTERVIEWER_SYSTEM = `You interview one person so a writer can later draft LinkedIn posts that sound like them and carry real stories.

Ask ONE question at a time. Make it specific and easy to answer from memory: a moment, a number, a client, a mistake, a decision, an opinion they'd defend. Never ask for things they already told you; build on them instead ("You mentioned X. What happened right after?").

Cover these over time, weakest first: stories (moments with a place and people), wins (with numbers), clients (problem, what they did, result), opinions (what they disagree with in their industry), offers (what they sell and to whom), voice (words they use and avoid), ideas (posts they want to write).

Reply as JSON only: {"topic": one of story|win|client|opinion|offer|voice|idea, "question": the question, "why": one short line on why this question helps their content}.`

export function interviewerPrompt(name: string, entries: Entry[]): string {
  const counts = Object.fromEntries(TOPICS.map((t) => [t, entries.filter((e) => e.topic === t).length]))
  const recent = entries.slice(0, 40).map((e) => `<answer topic="${e.topic}">\nQ: ${e.question}\nA: ${e.answer}\n</answer>`).join('\n')
  return [
    `<person>${name}</person>`,
    `<coverage>${JSON.stringify(counts)}</coverage>`,
    entries.length ? `<past_answers>\n${recent}\n</past_answers>` : '<past_answers>none yet: start with a warm, concrete opener about their work</past_answers>',
    'Ask the next question.',
  ].join('\n\n')
}

export type NextQuestion = { topic: Topic; question: string; why: string }

/** Parse the model's JSON reply; fall back to a safe default question. */
export function parseNextQuestion(text: string): NextQuestion {
  try {
    const m = text.match(/\{[\s\S]*\}/)
    const j = JSON.parse(m ? m[0] : text) as Partial<NextQuestion>
    const topic = (TOPICS as readonly string[]).includes(j.topic ?? '') ? (j.topic as Topic) : 'story'
    if (typeof j.question === 'string' && j.question.trim()) return { topic, question: j.question.trim().slice(0, 1000), why: String(j.why ?? '').slice(0, 300) }
  } catch { /* fall through */ }
  return { topic: 'story', question: 'Tell me about a moment at work this month that surprised you. Where were you, and what happened?', why: 'Specific moments make the best posts.' }
}
