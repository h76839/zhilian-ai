export interface Bank {
  id?: number
  name: string
  description?: string
  createdAt: number
  updatedAt: number
}

export type QuestionType = 'single' | 'multiple' | 'judge' | 'fill' | 'short'
export type AnswerSource = 'original' | 'auto_matched' | 'ai_inferred'

export interface Question {
  id?: number
  bankId: number
  sourceNumber?: string
  groupId?: string
  groupLabel?: string
  type: QuestionType
  stem: string
  options?: { key: string; text: string }[]
  answer: string[]
  answerSource?: AnswerSource
  officialExplanation?: string
  aiExplanation?: string
  tags?: string[]
  imageIds?: number[]
  isFavorite: boolean
  wrongCount: number
  consecutiveCorrect: number
  lastAnsweredAt?: number
  createdAt: number
}

export interface QuizImage {
  id?: number
  bankId: number
  mimeType: string
  blob: Blob
  createdAt: number
}

export interface AnswerRecord {
  id?: number
  bankId: number
  questionId: number
  userAnswer: string[]
  isCorrect: boolean
  answeredAt: number
}

export interface AiChatMessage {
  role: 'user' | 'assistant'
  content: string
  createdAt: number
}

export interface AIChat {
  id?: number
  questionId: number
  messages: AiChatMessage[]
  updatedAt: number
}
