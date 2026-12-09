// ============================================================================
// MODEL LAYER: EXAM TIME TRACKING & ROLE-BASED ACCESS CONTROL TYPES
// Schema v1 — Thiết kế tách biệt dữ liệu theo dõi nội bộ khỏi giao diện Sinh viên
// ============================================================================
import { ExamAnswer } from './types';

export type UserRole = 'student' | 'admin';

export interface AuthSession {
  role: UserRole;
  displayName: string;
  authenticatedAt: number;
}

export type ExamAttemptStatus = 'in_progress' | 'submitted' | 'auto_submitted';

export interface QuestionVisit {
  id: string;
  examAttemptId: string;
  questionId: string;
  questionNumber: number;
  visitNumber: number;
  enteredAt: number;
  exitedAt: number | null;
  durationMs: number;
}

export interface QuestionTimeRecord {
  id: string; // `${examAttemptId}__${questionId}`
  examAttemptId: string;
  questionId: string;
  questionNumber: number;
  skillGroupId: string;
  totalTimeMs: number;
  totalTimeSeconds: number;
  visitCount: number;
  firstViewedAt: number | null;
  lastViewedAt: number | null;
  isAnswered: boolean;
  firstAnsweredAt: number | null;
  lastAnsweredAt: number | null;
}

export interface ActiveQuestionCursor {
  questionId: string;
  questionNumber: number;
  visitId: string;
  segmentStartedAt: number;
  lastFlushedAt: number;
  isVisible: boolean;
}

export interface ExamAttempt {
  id: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  examId: string;
  examName: string;
  startedAt: number;
  deadline: number;
  submittedAt: number | null;
  status: ExamAttemptStatus;
  isPostTest: boolean;
  totalElapsedSeconds: number;
  totalAnswered: number;
  totalQuestions: number;
  score: number | null;
  lastQuestionId: string | null;
  lastQuestionIndex: number;
  answers: ExamAnswer[];
  activeTracking: ActiveQuestionCursor | null;
  createdAt: number;
  updatedAt: number;
}

export interface ExamTimeStore {
  schemaVersion: 1;
  attempts: Record<string, ExamAttempt>;
  questionTimes: Record<string, QuestionTimeRecord>;
  questionVisits: Record<string, QuestionVisit[]>; // keyed by examAttemptId
  activeExamSetByStudent: Record<string, string>;
  updatedAt: number;
}

/**
 * DTO an toàn trả về cho giao diện Sinh viên.
 * TUYỆT ĐỐI KHÔNG chứa: totalElapsedSeconds, questionTimes, visitCount, hoặc dữ liệu sinh viên khác.
 */
export interface StudentSafeExamSession {
  attemptId: string;
  studentId: string;
  examId: string;
  examName: string;
  startedAt: number;
  deadline: number;
  status: ExamAttemptStatus;
  lastQuestionId: string | null;
  lastQuestionIndex: number;
  answers: ExamAnswer[];
  wasAutoSubmittedOnRestore: boolean;
}

export interface TimeFilterCriteria {
  studentName?: string;
  studentCode?: string;
  attemptId?: string;
  examId?: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;   // YYYY-MM-DD
  status?: 'ALL' | ExamAttemptStatus;
}

export interface TimeDistributionThresholds {
  fastMaxSeconds: number;   // mặc định <= 30s là Nhanh
  mediumMaxSeconds: number; // mặc định <= 90s là Trung bình; > 90s là Chậm
}

export interface OverviewTimeMetrics {
  totalAttempts: number;
  completedAttempts: number;
  inProgressAttempts: number;
  avgAttemptSeconds: number;
  minAttemptSeconds: number;
  maxAttemptSeconds: number;
  avgQuestionSeconds: number;
  totalRecordedQuestionEntries: number;
}

export interface AttemptDetailDTO {
  attempt: ExamAttempt;
  questionRecords: (QuestionTimeRecord & {
    questionContent: string;
    bloomLevel: string;
    difficulty: string;
  })[];
  visits: QuestionVisit[];
  fastestQuestion: QuestionTimeRecord | null;
  slowestQuestion: QuestionTimeRecord | null;
  avgQuestionSeconds: number;
}
