// ============================================================================
// MODEL LAYER: STORAGE & REPOSITORY (LOCALSTORAGE PERSISTENCE)
// ============================================================================
import {
  StudentProfile,
  SkillGroup,
  Question,
  CustomExamSet,
  ExamHeaderMetadata
} from './types';
import {
  BulkImportOutcome,
  DestinationExamMode,
  NormalizedImportedQuestion
} from './examImportTypes';
import { getInitialMockProfiles } from './mockProfiles';
import { SEED_SKILL_GROUPS } from './seedSkills';
import { ALL_QUESTIONS } from './seedQuestions';
import {
  canSaveNormalizedQuestion,
  mapImportedToSystemQuestions
} from '../services/import/questionNormalizer';
import {
  EXAM_TIME_STORE_KEY,
  ExamTimeService
} from '../services/timeTracking/examTimeService';

const KEYS = {
  STUDENTS: 'fbu_nckh_students_v1',
  CURRENT_STUDENT_ID: 'fbu_nckh_current_student_id_v1',
  SYSTEM_THRESHOLD: 'fbu_nckh_system_threshold_v1', // R(s) mặc định 70
  SKILL_GROUPS: 'fbu_nckh_skill_groups_v1',
  CUSTOM_QUESTIONS: 'fbu_nckh_custom_questions_v1',
  CUSTOM_EXAMS: 'fbu_nckh_custom_exams_v1',
  EXAM_HEADER_METADATA: 'fbu_nckh_exam_header_metadata_v1'
};

export class StorageModel {
  private static sanitizeStudent(s: StudentProfile): StudentProfile {
    if (s.preTestReport?.skillScores) {
      const seen = new Set<string>();
      s.preTestReport.skillScores = s.preTestReport.skillScores.filter(item => {
        const id = item.skillGroupId || item.skillName;
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).slice(0, 6);
    }
    if (s.postTestReport?.skillScores) {
      const seen = new Set<string>();
      s.postTestReport.skillScores = s.postTestReport.skillScores.filter(item => {
        const id = item.skillGroupId || item.skillName;
        if (!id || seen.has(id)) return false;
        seen.add(id);
        return true;
      }).slice(0, 6);
    }
    return s;
  }

  private static getStoredStudents(): StudentProfile[] {
    const raw = localStorage.getItem(KEYS.STUDENTS);
    const initial = getInitialMockProfiles().map(s => this.sanitizeStudent(s));

    if (!raw) {
      this.saveStudents(initial);
      return initial;
    }
    try {
      const list: StudentProfile[] = JSON.parse(raw);
      // Đảm bảo hồ sơ mẫu Nguyễn Văn A (STU_001) luôn được khôi phục nguyên vẹn theo chuẩn Bảng 6 đề cương
      const stuA = initial.find(s => s.id === 'STU_001');
      const idxA = list.findIndex(s => s.id === 'STU_001');
      if (stuA) {
        if (idxA >= 0) {
          list[idxA] = {
            ...stuA,
            academicResults: list[idxA].academicResults,
            academicResultsByAttemptId: list[idxA].academicResultsByAttemptId,
            academicResultsDraftsByAttemptId: list[idxA].academicResultsDraftsByAttemptId
          };
        } else {
          list.unshift(stuA);
        }
      }
      const sanitized = list.map(s => this.sanitizeStudent(s));
      this.saveStudents(sanitized);
      return sanitized;
    } catch {
      this.saveStudents(initial);
      return initial;
    }
  }

  static getStudents(): StudentProfile[] {
    return this.getStoredStudents().map(student => {
      const safeStudent = { ...student };
      delete safeStudent.academicResults;
      delete safeStudent.academicResultsByAttemptId;
      delete safeStudent.academicResultsDraftsByAttemptId;
      return safeStudent;
    });
  }

  // Khôi phục một hồ sơ mẫu về trạng thái gốc chuẩn NCKH (Bảng 6 đề cương)
  static resetStudentToInitial(studentId: string = 'STU_001'): StudentProfile {
    const initialProfiles = getInitialMockProfiles().map(s => this.sanitizeStudent(s));
    const target = initialProfiles.find(s => s.id === studentId) || initialProfiles[0];
    
    const students = this.getStoredStudents();
    const idx = students.findIndex(s => s.id === target.id);
    if (idx >= 0) {
      students[idx] = target;
    } else {
      students.push(target);
    }
    this.saveStudents(students);
    return target;
  }

  // Khôi phục toàn bộ các hồ sơ mẫu về chuẩn NCKH
  static restoreAllSampleProfiles(): StudentProfile[] {
    const initial = getInitialMockProfiles().map(s => this.sanitizeStudent(s));
    this.saveStudents(initial);
    return initial;
  }

  static saveStudents(students: StudentProfile[]): void {
    localStorage.setItem(KEYS.STUDENTS, JSON.stringify(students));
  }

  static getStudentById(id: string): StudentProfile | undefined {
    return this.getStudents().find(s => s.id === id);
  }

  static getStudentByIdWithAcademicResults(id: string): StudentProfile | undefined {
    return this.getStoredStudents().find(student => student.id === id);
  }

  static updateStudent(student: StudentProfile): void {
    const students = this.getStoredStudents();
    const index = students.findIndex(s => s.id === student.id);
    if (index >= 0) {
      const existing = students[index];
      students[index] = {
        ...student,
        academicResults: student.academicResults ?? existing.academicResults,
        academicResultsByAttemptId:
          student.academicResultsByAttemptId ?? existing.academicResultsByAttemptId,
        academicResultsDraftsByAttemptId:
          student.academicResultsDraftsByAttemptId ?? existing.academicResultsDraftsByAttemptId
      };
    } else {
      students.push(student);
    }
    this.saveStudents(students);
  }

  static getCurrentStudentId(): string {
    return localStorage.getItem(KEYS.CURRENT_STUDENT_ID) || 'STU_001';
  }

  static setCurrentStudentId(id: string): void {
    localStorage.setItem(KEYS.CURRENT_STUDENT_ID, id);
  }

  // Ngưỡng đạt yêu cầu R(s) - Tham số thử nghiệm (mặc định 70, thử nghiệm 65/70/75)
  static getRequiredThreshold(): number {
    const val = localStorage.getItem(KEYS.SYSTEM_THRESHOLD);
    return val ? parseInt(val, 10) : 70;
  }

  static setRequiredThreshold(threshold: number): void {
    localStorage.setItem(KEYS.SYSTEM_THRESHOLD, threshold.toString());
  }

  // Khung kỹ năng & Trọng số
  static getSkillGroups(): SkillGroup[] {
    const raw = localStorage.getItem(KEYS.SKILL_GROUPS);
    if (!raw) {
      this.saveSkillGroups(SEED_SKILL_GROUPS);
      return SEED_SKILL_GROUPS;
    }
    try {
      const list: SkillGroup[] = JSON.parse(raw);
      const seen = new Set<string>();
      return list.filter(g => {
        if (!g.id || seen.has(g.id)) return false;
        seen.add(g.id);
        return true;
      }).slice(0, 6);
    } catch {
      return SEED_SKILL_GROUPS;
    }
  }

  static saveSkillGroups(groups: SkillGroup[]): void {
    localStorage.setItem(KEYS.SKILL_GROUPS, JSON.stringify(groups));
  }

  // ============================================================================
  // QUẢN LÝ NGÂN HÀNG CÂU HỎI & ĐỀ THI IMPORT (WORD / EXCEL)
  // ============================================================================

  static getCustomQuestions(): Question[] {
    const raw = localStorage.getItem(KEYS.CUSTOM_QUESTIONS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static getCustomExams(): CustomExamSet[] {
    const raw = localStorage.getItem(KEYS.CUSTOM_EXAMS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  static getExamHeaderMetadata(examId: string): ExamHeaderMetadata {
    const exam = this.getCustomExams().find(item => item.id === examId);
    if (exam) {
      return {
        examTitle: exam.examTitle || exam.name,
        examCode: exam.examCode || '',
        departmentName: exam.departmentName || '',
        educationLevel: exam.educationLevel || '',
        examType: exam.examType || '',
        durationMinutes: exam.durationMinutes || 60
      };
    }

    const defaults: Record<string, ExamHeaderMetadata> = {
      A: {
        examTitle: 'Đề A (Tiền kiểm)',
        examCode: 'A',
        departmentName: '',
        educationLevel: '',
        examType: 'Trắc nghiệm trực tuyến',
        durationMinutes: 60
      },
      B: {
        examTitle: 'Đề B (Hậu kiểm sinh đôi)',
        examCode: 'B',
        departmentName: '',
        educationLevel: '',
        examType: 'Trắc nghiệm trực tuyến',
        durationMinutes: 60
      }
    };
    const stored = localStorage.getItem(KEYS.EXAM_HEADER_METADATA);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Record<string, Partial<ExamHeaderMetadata>>;
        if (parsed[examId]) {
          return { ...defaults[examId], ...parsed[examId] };
        }
      } catch {
        // Ignore invalid optional metadata and use the built-in defaults.
      }
    }
    return defaults[examId] || {
      examTitle: examId,
      examCode: '',
      departmentName: '',
      educationLevel: '',
      examType: '',
      durationMinutes: 60
    };
  }

  static isExamHeaderMetadataComplete(examId: string): boolean {
    const metadata = this.getExamHeaderMetadata(examId);
    return Boolean(
      metadata.examTitle.trim() &&
      metadata.examCode.trim() &&
      metadata.departmentName.trim() &&
      metadata.educationLevel.trim() &&
      metadata.examType.trim() &&
      Number.isInteger(metadata.durationMinutes) &&
      metadata.durationMinutes > 0 &&
      metadata.durationMinutes <= 600
    );
  }

  static saveExamHeaderMetadata(examId: string, metadata: ExamHeaderMetadata): void {
    const normalized: ExamHeaderMetadata = {
      examTitle: metadata.examTitle.trim(),
      examCode: metadata.examCode.trim(),
      departmentName: metadata.departmentName.trim(),
      educationLevel: metadata.educationLevel.trim(),
      examType: metadata.examType.trim(),
      durationMinutes: metadata.durationMinutes
    };
    if (
      !normalized.examTitle ||
      !normalized.examCode ||
      !normalized.departmentName ||
      !normalized.educationLevel ||
      !normalized.examType ||
      !Number.isInteger(normalized.durationMinutes) ||
      normalized.durationMinutes < 1 ||
      normalized.durationMinutes > 600
    ) {
      throw new Error('Vui lòng nhập đầy đủ thông tin đề thi và thời lượng là số nguyên dương.');
    }

    if (examId === 'A' || examId === 'B') {
      const raw = localStorage.getItem(KEYS.EXAM_HEADER_METADATA);
      let existing: Record<string, Partial<ExamHeaderMetadata>> = {};
      if (raw) {
        try {
          existing = JSON.parse(raw) as Record<string, Partial<ExamHeaderMetadata>>;
        } catch {
          existing = {};
        }
      }
      localStorage.setItem(
        KEYS.EXAM_HEADER_METADATA,
        JSON.stringify({ ...existing, [examId]: normalized })
      );
      return;
    }

    const exams = this.getCustomExams();
    const index = exams.findIndex(exam => exam.id === examId);
    if (index < 0) {
      throw new Error('Không tìm thấy đề thi cần cập nhật.');
    }
    exams[index] = {
      ...exams[index],
      ...normalized,
      name: normalized.examTitle
    };
    localStorage.setItem(KEYS.CUSTOM_EXAMS, JSON.stringify(exams));
  }

  static getAllQuestions(): Question[] {
    const custom = this.getCustomQuestions();
    if (custom.length === 0) return ALL_QUESTIONS;
    return [...ALL_QUESTIONS, ...custom];
  }

  static getQuestionsByExam(examSet: string): Question[] {
    return this.getAllQuestions().filter(q => q.examSet === examSet);
  }

  static deleteCustomExam(examId: string): number | null {
    if (examId === 'A' || examId === 'B') {
      throw new Error('Không thể xóa Đề A hoặc Đề B mặc định.');
    }

    const exams = this.getCustomExams();
    if (!exams.some(exam => exam.id === examId)) {
      return null;
    }

    const snapshotQuestions = localStorage.getItem(KEYS.CUSTOM_QUESTIONS);
    const snapshotExams = localStorage.getItem(KEYS.CUSTOM_EXAMS);
    const snapshotExamTime = localStorage.getItem(EXAM_TIME_STORE_KEY);
    const questions = this.getCustomQuestions();
    const removedQuestionCount = questions.filter(question => question.examSet === examId).length;

    try {
      localStorage.setItem(
        KEYS.CUSTOM_QUESTIONS,
        JSON.stringify(questions.filter(question => question.examSet !== examId))
      );
      localStorage.setItem(
        KEYS.CUSTOM_EXAMS,
        JSON.stringify(exams.filter(exam => exam.id !== examId))
      );
      ExamTimeService.removeActiveAttemptsForExam(examId);
      return removedQuestionCount;
    } catch (error) {
      const rollbackErrors: string[] = [];
      try {
        if (snapshotQuestions === null) {
          localStorage.removeItem(KEYS.CUSTOM_QUESTIONS);
        } else {
          localStorage.setItem(KEYS.CUSTOM_QUESTIONS, snapshotQuestions);
        }
      } catch {
        rollbackErrors.push('không khôi phục được danh sách câu hỏi');
      }

      try {
        if (snapshotExams === null) {
          localStorage.removeItem(KEYS.CUSTOM_EXAMS);
        } else {
          localStorage.setItem(KEYS.CUSTOM_EXAMS, snapshotExams);
        }
      } catch {
        rollbackErrors.push('không khôi phục được danh sách bộ đề');
      }

      try {
        if (snapshotExamTime === null) {
          localStorage.removeItem(EXAM_TIME_STORE_KEY);
        } else {
          localStorage.setItem(EXAM_TIME_STORE_KEY, snapshotExamTime);
        }
      } catch {
        rollbackErrors.push('không khôi phục được dữ liệu lượt thi');
      }

      const cause = error instanceof Error ? error.message : 'Lỗi lưu trữ không xác định.';
      const rollbackStatus = rollbackErrors.length > 0
        ? ` Rollback thất bại: ${rollbackErrors.join('; ')}.`
        : ' Dữ liệu cũ đã được khôi phục.';
      throw new Error(`Không thể xóa bộ đề import: ${cause}.${rollbackStatus}`);
    }
  }

  /**
   * Lưu hàng loạt câu hỏi import với cơ chế kiểm tra toàn vẹn & rollback an toàn nếu ghi thất bại
   */
  static bulkImportQuestionsAtomic(
    selectedQuestions: NormalizedImportedQuestion[],
    options: {
      destinationMode: DestinationExamMode;
      customExamName?: string;
      sourceFileName: string;
      examMetadata?: ExamHeaderMetadata;
      simulateFailure?: boolean;
    }
  ): BulkImportOutcome {
    const failedRecords: BulkImportOutcome['result']['failedRecords'] = [];

    if (!selectedQuestions || selectedQuestions.length === 0) {
      return {
        savedQuestions: [],
        result: {
          success: false,
          savedCount: 0,
          failedCount: 0,
          destinationExamId: options.destinationMode,
          destinationExamLabel: '',
          failedRecords: [],
          errorMessage: 'Không có câu hỏi nào được chọn để lưu vào hệ thống.'
        }
      };
    }

    const validGroupIds = new Set(SEED_SKILL_GROUPS.map(g => g.id));
    const destinationId =
      options.destinationMode === 'NEW'
        ? `IMP_${Date.now().toString(36).toUpperCase()}`
        : options.destinationMode;

    const destinationLabel =
      options.destinationMode === 'NEW'
        ? (options.customExamName?.trim() || `Đề Import (${options.sourceFileName})`)
        : `Đề ${options.destinationMode}`;

    // 1. Kiểm tra toàn vẹn toàn bộ câu hỏi được chọn trước khi ghi (không lưu từng phần)
    const existingInTarget = this.getQuestionsByExam(destinationId);
    const existingTextSet = new Set(
      existingInTarget.map(q => q.content.toLowerCase().replace(/\s+/g, ' ').trim())
    );
    const seenBatchSet = new Set<string>();

    selectedQuestions.forEach((item, idx) => {
      const check = canSaveNormalizedQuestion(item);
      if (!check.ok) {
        failedRecords.push({
          tempId: item.tempId,
          order: item.sourceOrder || idx + 1,
          questionPreview: (item.questionText || '').slice(0, 80) || '(Chưa có nội dung)',
          reason: check.reason || 'Dữ liệu câu hỏi không hợp lệ.'
        });
        return;
      }

      if (!validGroupIds.has(item.skillGroupId)) {
        failedRecords.push({
          tempId: item.tempId,
          order: item.sourceOrder || idx + 1,
          questionPreview: item.questionText.slice(0, 80),
          reason: `Nhóm kỹ năng "${item.skillGroupId}" không tồn tại trong hệ thống.`
        });
        return;
      }

      const normText = item.questionText.toLowerCase().replace(/\s+/g, ' ').trim();
      if (existingTextSet.has(normText) || seenBatchSet.has(normText)) {
        failedRecords.push({
          tempId: item.tempId,
          order: item.sourceOrder || idx + 1,
          questionPreview: item.questionText.slice(0, 80),
          reason: `Phát hiện câu hỏi bị trùng trong ${destinationLabel}.`
        });
        return;
      }
      seenBatchSet.add(normText);
    });

    if (failedRecords.length > 0) {
      return {
        savedQuestions: [],
        result: {
          success: false,
          savedCount: 0,
          failedCount: failedRecords.length,
          destinationExamId: destinationId,
          destinationExamLabel: destinationLabel,
          failedRecords,
          errorMessage: `Có ${failedRecords.length} câu hỏi không hợp lệ hoặc bị trùng. Giao dịch đã được hủy để tránh lưu dữ liệu thiếu toàn vẹn.`
        }
      };
    }

    // 2. Chuyển đổi sang Question hợp chuẩn
    const mappedQuestions = mapImportedToSystemQuestions(
      selectedQuestions,
      destinationId,
      options.destinationMode === 'NEW' ? destinationLabel : undefined
    );

    // 3. Sao lưu snapshot trước khi commit xuống localStorage
    const snapshotQuestions = localStorage.getItem(KEYS.CUSTOM_QUESTIONS);
    const snapshotExams = localStorage.getItem(KEYS.CUSTOM_EXAMS);

    try {
      const prevQuestions = this.getCustomQuestions();
      const nextQuestions = [...prevQuestions, ...mappedQuestions];
      localStorage.setItem(KEYS.CUSTOM_QUESTIONS, JSON.stringify(nextQuestions));

      if (options.simulateFailure) {
        throw new Error('Simulated storage write failure');
      }

      if (options.destinationMode === 'NEW') {
        const prevExams = this.getCustomExams();
        const newExam: CustomExamSet = {
          id: destinationId,
          name: destinationLabel,
          createdAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
          sourceFileName: options.sourceFileName,
          questionCount: mappedQuestions.length,
          ...options.examMetadata
        };
        localStorage.setItem(KEYS.CUSTOM_EXAMS, JSON.stringify([...prevExams, newExam]));
      }

      return {
        savedQuestions: mappedQuestions,
        result: {
          success: true,
          savedCount: mappedQuestions.length,
          failedCount: 0,
          destinationExamId: destinationId,
          destinationExamLabel: destinationLabel,
          failedRecords: []
        }
      };
    } catch {
      // Rollback nguyên trạng snapshot nếu ghi thất bại
      if (snapshotQuestions === null) {
        localStorage.removeItem(KEYS.CUSTOM_QUESTIONS);
      } else {
        localStorage.setItem(KEYS.CUSTOM_QUESTIONS, snapshotQuestions);
      }

      if (snapshotExams === null) {
        localStorage.removeItem(KEYS.CUSTOM_EXAMS);
      } else {
        localStorage.setItem(KEYS.CUSTOM_EXAMS, snapshotExams);
      }

      return {
        savedQuestions: [],
        result: {
          success: false,
          savedCount: 0,
          failedCount: selectedQuestions.length,
          destinationExamId: destinationId,
          destinationExamLabel: destinationLabel,
          failedRecords: selectedQuestions.map((q, idx) => ({
            tempId: q.tempId,
            order: q.sourceOrder || idx + 1,
            questionPreview: q.questionText.slice(0, 80),
            reason: 'Lỗi lưu trữ dữ liệu; đã hoàn tác (rollback) toàn bộ thao tác.'
          })),
          rolledBack: true,
          errorMessage: 'Không thể lưu dữ liệu vào hệ thống. Hệ thống đã tự động hoàn tác để bảo toàn dữ liệu cũ.'
        }
      };
    }
  }

  // Reset to default seed
  static resetToDefault(): void {
    localStorage.removeItem(KEYS.STUDENTS);
    localStorage.removeItem(KEYS.SYSTEM_THRESHOLD);
    localStorage.removeItem(KEYS.SKILL_GROUPS);
    this.saveStudents(getInitialMockProfiles());
    this.saveSkillGroups(SEED_SKILL_GROUPS);
  }
}
