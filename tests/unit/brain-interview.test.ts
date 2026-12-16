// Brain interviewer: prompt building and reply parsing.  Tags: BRAIN
import { describe, expect, it } from 'vitest'
import { interviewerPrompt, parseNextQuestion } from '@/lib/brain/interview'

describe('parseNextQuestion', () => {
  it('reads a clean JSON reply', () => {
    const q = parseNextQuestion('{"topic":"win","question":"What number are you proudest of?","why":"Numbers stop the scroll."}')
    expect(q).toEqual({ topic: 'win', question: 'What number are you proudest of?', why: 'Numbers stop the scroll.' })
  })
  it('finds JSON inside extra text and fixes an unknown topic', () => {
    const q = parseNextQuestion('Sure:\n{"topic":"gossip","question":"Who was your first client?"}')
    expect(q.topic).toBe('story')
    expect(q.question).toBe('Who was your first client?')
  })
  it('falls back to a safe question on garbage', () => {
    expect(parseNextQuestion('not json').question).toMatch(/moment at work/)
    expect(parseNextQuestion('{"topic":"win","question":"   "}').question).toMatch(/moment at work/)
  })
})

describe('interviewerPrompt', () => {
  it('counts coverage and wraps past answers as data', () => {
    const p = interviewerPrompt('Yazan', [{ topic: 'win', question: 'Q1', answer: 'A1' }, { topic: 'win', question: 'Q2', answer: 'A2' }])
    expect(p).toContain('"win":2')
    expect(p).toContain('"story":0')
    expect(p).toContain('<answer topic="win">')
  })
  it('asks for a warm opener when the bank is empty', () => {
    expect(interviewerPrompt('Yazan', [])).toContain('none yet')
  })
})
