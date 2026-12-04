// ============================================================================
// TYPES: AZOTA-STYLE EXAM IMPORT (WORD .DOCX & EXCEL .XLSX/.XLS)
// ============================================================================
import { BloomLevel, Difficulty, Question } from './types';

export type ImportSourceFormat = 'docx' | 'xlsx' | 'xls';

export type ImportValidationStatus = 'valid' | 'warning' | 'error';

export type AnswerDetectionMethod =
  | 'asterisk'
  | 'bold'
  | 'underline'
  | 'column'
  | 'manual'
  | 'none'
  | 'multiple';

export interface ImportedOption {
  label: string; // 'A' | 'B' | 'C' | 'D' | 'E' ...
  text: string;
  isBold?: boolean;
  isUnderlined?: boolean;
  hasAsterisk?: boolean;
}

export interface NormalizedImportedQuestion {
  tempId: string;
  sourceOrder: number;
  displayNumber?: string; // Số câu gốc trong file (VD: "1", "02") hoặc dòng Excel ("Dòng 4")
  questionText: string;
  codeSnippet?: string;
  options: ImportedOption[];
  correctAnswer: string; // '' nếu chưa xác định, hoặc 'A' | 'B' | 'C' | 'D' ...
  explanation: string;
  detectionMethod: AnswerDetectionMethod;
  detectedCorrectCandidates: string[];
  status: ImportValidationStatus;
  errors: string[];
  warnings: string[];
  // Metadata ánh xạ với mô hình Question của hệ thống NCKH
  skillGroupId: string;
  subSkillId: string;
  difficulty: Difficulty;
  bloomLevel: BloomLevel;
  selected: boolean;
}

export interface ParsedSheetInfo {
  name: string;
  rowCount: number;
  hasValidHeader: boolean;
  isHidden: boolean;
  matchedColumnsCount: number;
}

export interface ExamImportParseResult {
  success: boolean;
  format: ImportSourceFormat;
  fileName: string;
  fileSize: number;
  questions: NormalizedImportedQuestion[];
  globalErrors: string[];
  globalWarnings: string[];
  // Dành cho file Excel có nhiều worksheet
  sheets?: ParsedSheetInfo[];
  selectedSheetName?: string;
}

export interface ImportSummaryStats {
  total: number;
  valid: number;
  warning: number;
  error: number;
  missingAnswer: number;
  ambiguousAnswer: number;
  needsManualCorrection: number;
  selectedCount: number;
}

export type DestinationExamMode = 'A' | 'B' | 'NEW';

export interface ExamImportSaveResult {
  success: boolean;
  savedCount: number;
  failedCount: number;
  destinationExamId: string;
  destinationExamLabel: string;
  failedRecords: {
    tempId: string;
    order: number;
    questionPreview: string;
    reason: string;
  }[];
  errorMessage?: string;
  rolledBack?: boolean;
}

export interface BulkImportOutcome {
  savedQuestions: Question[];
  result: ExamImportSaveResult;
}
