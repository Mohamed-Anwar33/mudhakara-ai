
export interface User {
  name: string;
  email: string;
  picture: string;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  university: string;
  description?: string; // حقل جديد لوصف المادة
  mainSourceId?: string;
}

export interface Lesson {
  id: string;
  subjectId: string;
  title: string;
  createdAt: number;
  sources: Source[];
  studentText?: string;
  requestType: 'study' | 'homework';
  aiResult?: AIResult;
}

export interface Homework {
  id: string;
  subjectId: string;
  title: string;
  description?: string;
  createdAt: number;
  source?: Source;
  aiResult?: HomeworkAIResult;
}

export interface HomeworkAIResult {
  solutionSteps: { step: string; explanation: string }[];
  finalAnswer: string;
  correctionNote?: string;
  similarQuestions: { question: string; answer: string }[];
}

export interface ExamReviewResult {
  comprehensiveSummary: string;
  keyPoints: string[];
  mcqs: Quiz[];
  essayQuestions: { question: string; idealAnswer: string }[];
  mockExam: {
    instructions: string;
    questions: Quiz[];
  };
}

export type SourceType = 'audio' | 'youtube' | 'document' | 'image';

export interface Source {
  id: string;
  type: SourceType;
  content: string; 
  name: string;
}

export interface AIResult {
  summary: string;
  examPredictions: string[];
  quizzes: Quiz[];
  homeworkResult?: {
    originalQuestion: string;
    solutionSteps: { step: string; explanation: string }[];
    finalAnswer: string;
    contentLink?: string;
  };
}

export interface Quiz {
  id: string;
  type?: string;
  question: string;
  options: string[];
  correctAnswer: number;
  explanation: string;
  evidence?: string;
}

export interface UserPreferences {
  university: string;
  onboarded: boolean;
  user?: User;
}
