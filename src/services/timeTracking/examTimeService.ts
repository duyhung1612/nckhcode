// ============================================================================
// SERVICE LAYER: EXAM TIME TRACKING ENGINE
// Theo dõi thời gian toàn bài (60 phút timestamp-based) & thời gian từng câu
// Đảm bảo F5 / reload / chuyển tab không reset đồng hồ và không cộng trùng giây
// ============================================================================
import { Question, ExamAnswer, StudentProfile } from '../../models/types';
import {
  ActiveQuestionCursor,
  ExamAttempt,
  ExamTimeStore,
  QuestionTimeRecord,
  QuestionVisit,
  StudentSafeExamSession
} from '../../models/examTimeTypes';
import { AccessControlService } from '../auth/accessControlService';
import { AuthSession } from '../../models/examTimeTypes';

export const DEFAULT_EXAM_DURATION_SECONDS = 60 * 60; // 60 phút = 3600 giây
export const EXAM_TIME_STORE_KEY = 'fbu_nckh_exam_time_store_v1';
const EXAM_TIME_SCHEMA_VERSION = 1 as const;

function createEmptyStore(): ExamTimeStore {
  return {
    schemaVersion: EXAM_TIME_SCHEMA_VERSION,
    attempts: {},
    questionTimes: {},
    questionVisits: {},
    activeExamSetByStudent: {},
    updatedAt: Date.now()
  };
}

function makeRecordId(attemptId: string, questionId: string): string {
  return `${attemptId}__${questionId}`;
}

export class ExamTimeService {
  // ==========================================================================
  // 1. PERSISTENCE & SCHEMA MIGRATION
  // ==========================================================================

  static loadStore(): ExamTimeStore {
    if (typeof localStorage === 'undefined') {
      return createEmptyStore();
    }
    const raw = localStorage.getItem(EXAM_TIME_STORE_KEY);
    if (!raw) {
      const empty = createEmptyStore();
      this.saveStore(empty);
      return empty;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<ExamTimeStore>;
      if (parsed && parsed.schemaVersion === EXAM_TIME_SCHEMA_VERSION) {
        return {
          schemaVersion: EXAM_TIME_SCHEMA_VERSION,
          attempts: parsed.attempts && typeof parsed.attempts === 'object' ? parsed.attempts : {},
          questionTimes: parsed.questionTimes && typeof parsed.questionTimes === 'object' ? parsed.questionTimes : {},
          questionVisits: parsed.questionVisits && typeof parsed.questionVisits === 'object' ? parsed.questionVisits : {},
          activeExamSetByStudent:
            parsed.activeExamSetByStudent && typeof parsed.activeExamSetByStudent === 'object'
              ? parsed.activeExamSetByStudent
              : {},
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now()
        };
      }
      // Migration an toàn cho dữ liệu cũ nếu có
      const migrated = createEmptyStore();
      if (parsed && typeof parsed === 'object') {
        migrated.attempts = (parsed.attempts as Record<string, ExamAttempt>) || {};
        migrated.questionTimes = (parsed.questionTimes as Record<string, QuestionTimeRecord>) || {};
        migrated.questionVisits = (parsed.questionVisits as Record<string, QuestionVisit[]>) || {};
        migrated.activeExamSetByStudent = (parsed.activeExamSetByStudent as Record<string, string>) || {};
      }
      this.saveStore(migrated);
      return migrated;
    } catch {
      const fallback = createEmptyStore();
      this.saveStore(fallback);
      return fallback;
    }
  }

  static saveStore(store: ExamTimeStore): void {
    if (typeof localStorage === 'undefined') return;
    store.updatedAt = Date.now();
    localStorage.setItem(EXAM_TIME_STORE_KEY, JSON.stringify(store));
  }

  static getActiveExamSetForStudent(studentId: string): string {
    const store = this.loadStore();
    return store.activeExamSetByStudent[studentId] || 'A';
  }

  static setActiveExamSetForStudent(studentId: string, examId: string): void {
    const store = this.loadStore();
    store.activeExamSetByStudent[studentId] = examId;
    this.saveStore(store);
  }

  static removeActiveAttemptsForExam(examId: string): void {
    const store = this.loadStore();
    const activeAttemptIds = Object.values(store.attempts)
      .filter(attempt => attempt.examId === examId && attempt.status === 'in_progress')
      .map(attempt => attempt.id);

    activeAttemptIds.forEach(attemptId => {
      delete store.attempts[attemptId];
      delete store.questionVisits[attemptId];
      Object.entries(store.questionTimes).forEach(([recordId, record]) => {
        if (record.examAttemptId === attemptId) {
          delete store.questionTimes[recordId];
        }
      });
    });

    Object.entries(store.activeExamSetByStudent).forEach(([studentId, activeExamId]) => {
      if (activeExamId === examId) {
        store.activeExamSetByStudent[studentId] = 'A';
      }
    });

    this.saveStore(store);
  }

  // ==========================================================================
  // 2. TIMESTAMP-BASED REMAINING SECONDS
  // ==========================================================================

  static computeRemainingSeconds(deadlineMs: number, nowMs: number = Date.now()): number {
    const diffMs = deadlineMs - nowMs;
    if (diffMs <= 0) return 0;
    return Math.ceil(diffMs / 1000);
  }

  // ==========================================================================
  // 3. STUDENT-SAFE DTO STRIPPING (KHÔNG LỘ DỮ LIỆU PHÂN TÍCH THỜI GIAN)
  // ==========================================================================

  static toStudentSafeSession(
    attempt: ExamAttempt,
    wasAutoSubmittedOnRestore: boolean = false
  ): StudentSafeExamSession {
    return {
      attemptId: attempt.id,
      studentId: attempt.studentId,
      examId: attempt.examId,
      examName: attempt.examName,
      startedAt: attempt.startedAt,
      deadline: attempt.deadline,
      status: attempt.status,
      lastQuestionId: attempt.lastQuestionId,
      lastQuestionIndex: attempt.lastQuestionIndex,
      answers: attempt.answers.map(a => ({ ...a })),
      wasAutoSubmittedOnRestore
    };
  }

  /**
   * API dành cho sinh viên khôi phục phiên thi của chính mình (bị kiểm tra sở hữu & lọc sạch dữ liệu thời gian)
   */
  static getStudentActiveSession(
    session: AuthSession | null | undefined,
    activeStudentId: string,
    studentId: string,
    examId: string
  ): StudentSafeExamSession | null {
    AccessControlService.assertStudentOrAdminAccess(session, studentId, activeStudentId);
    const store = this.loadStore();
    const attempt = Object.values(store.attempts).find(
      a => a.studentId === studentId && a.examId === examId && a.status === 'in_progress'
    );
    return attempt ? this.toStudentSafeSession(attempt, false) : null;
  }

  // ==========================================================================
  // 4. BẮT ĐẦU HOẶC KHÔI PHỤC LƯỢT THI (F5-SAFE)
  // ==========================================================================

  static startOrResumeAttempt(params: {
    student: StudentProfile;
    examId: string;
    examName: string;
    questions: Question[];
    durationSeconds?: number;
    isPostTest?: boolean;
    nowMs?: number;
    isVisible?: boolean;
    forceNewAttempt?: boolean;
  }): StudentSafeExamSession {
    const {
      student,
      examId,
      examName,
      questions,
      durationSeconds = DEFAULT_EXAM_DURATION_SECONDS,
      isPostTest = false,
      nowMs = Date.now(),
      isVisible = true,
      forceNewAttempt = false
    } = params;

    const store = this.loadStore();
    store.activeExamSetByStudent[student.id] = examId;

    // Tìm lượt thi đang diễn ra của đúng (studentId, examId)
    const existingInProgress = !forceNewAttempt
      ? Object.values(store.attempts).find(
          a => a.studentId === student.id && a.examId === examId && a.status === 'in_progress'
        )
      : undefined;

    if (existingInProgress) {
      // Kiểm tra xem lượt thi đã quá hạn 60 phút trong lúc đóng tab hay chưa
      if (nowMs >= existingInProgress.deadline) {
        this.finalizeAttemptInStore(store, existingInProgress.id, {
          nowMs: existingInProgress.deadline,
          isAutoTimeout: true
        });
        this.saveStore(store);
        return this.toStudentSafeSession(store.attempts[existingInProgress.id], true);
      }

      // Đồng bộ câu hỏi nếu danh sách câu hỏi có mở rộng (nhưng không mất đáp án cũ)
      const existingAnsMap = new Map(existingInProgress.answers.map(a => [a.questionId, a.selectedOption]));
      if (questions.length > 0 && existingInProgress.answers.length !== questions.length) {
        existingInProgress.answers = questions.map(q => ({
          questionId: q.id,
          selectedOption: existingAnsMap.get(q.id) ?? null
        }));
      }

      // Khôi phục vị trí câu hỏi hiện tại mà KHÔNG cộng thời gian offline lúc F5
      // và KHÔNG tăng visitCount khi F5 ở cùng một câu hỏi
      const restoredIdx = Math.min(
        Math.max(0, existingInProgress.lastQuestionIndex || 0),
        Math.max(0, questions.length - 1)
      );
      const restoredQ = questions[restoredIdx];

      if (restoredQ) {
        existingInProgress.lastQuestionId = restoredQ.id;
        existingInProgress.lastQuestionIndex = restoredIdx;

        // Đóng segment cũ (nếu còn mở trước F5) tại checkpoint lastFlushedAt để không cộng thời gian reload
        const prevCursor = existingInProgress.activeTracking;
        if (prevCursor) {
          const visits = store.questionVisits[existingInProgress.id] || [];
          const openVisit = visits.find(v => v.id === prevCursor.visitId && v.exitedAt === null);
          if (openVisit) {
            openVisit.exitedAt = prevCursor.lastFlushedAt;
          }
        }

        const recId = makeRecordId(existingInProgress.id, restoredQ.id);
        let rec = store.questionTimes[recId];
        if (!rec) {
          rec = {
            id: recId,
            examAttemptId: existingInProgress.id,
            questionId: restoredQ.id,
            questionNumber: restoredIdx + 1,
            skillGroupId: restoredQ.skillGroupId,
            totalTimeMs: 0,
            totalTimeSeconds: 0,
            visitCount: 1,
            firstViewedAt: nowMs,
            lastViewedAt: nowMs,
            isAnswered: existingAnsMap.get(restoredQ.id) != null,
            firstAnsweredAt: null,
            lastAnsweredAt: null
          };
          store.questionTimes[recId] = rec;
        } else {
          if (rec.visitCount === 0) rec.visitCount = 1;
          rec.firstViewedAt = rec.firstViewedAt ?? nowMs;
          rec.lastViewedAt = nowMs;
        }

        const visits = store.questionVisits[existingInProgress.id] || [];
        const lastVisit = visits[visits.length - 1];
        let visitId: string;
        if (
          lastVisit &&
          lastVisit.questionId === restoredQ.id &&
          lastVisit.durationMs === 0 &&
          nowMs - lastVisit.enteredAt < 150
        ) {
          // Tránh tạo log 0ms trùng lặp khi React StrictMode mount lại ngay lập tức
          lastVisit.exitedAt = null;
          visitId = lastVisit.id;
        } else {
          visitId = `VIS_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          visits.push({
            id: visitId,
            examAttemptId: existingInProgress.id,
            questionId: restoredQ.id,
            questionNumber: restoredIdx + 1,
            visitNumber: rec.visitCount,
            enteredAt: nowMs,
            exitedAt: null,
            durationMs: 0
          });
        }
        store.questionVisits[existingInProgress.id] = visits;

        existingInProgress.activeTracking = {
          questionId: restoredQ.id,
          questionNumber: restoredIdx + 1,
          visitId,
          segmentStartedAt: nowMs,
          lastFlushedAt: nowMs,
          isVisible
        };
        existingInProgress.updatedAt = nowMs;
      }

      this.saveStore(store);
      return this.toStudentSafeSession(existingInProgress, false);
    }

    // Tạo lượt thi MỚI hoàn toàn khi chưa có lượt đang làm dở
    const attemptId = `ATT_${nowMs.toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const deadline = nowMs + durationSeconds * 1000;
    const firstQ = questions[0] || null;

    const answers: ExamAnswer[] = questions.map(q => ({
      questionId: q.id,
      selectedOption: null
    }));

    // Khởi tạo bản ghi QuestionTimeRecord cho toàn bộ câu hỏi của lượt thi này
    questions.forEach((q, idx) => {
      const recId = makeRecordId(attemptId, q.id);
      store.questionTimes[recId] = {
        id: recId,
        examAttemptId: attemptId,
        questionId: q.id,
        questionNumber: idx + 1,
        skillGroupId: q.skillGroupId,
        totalTimeMs: 0,
        totalTimeSeconds: 0,
        visitCount: idx === 0 ? 1 : 0,
        firstViewedAt: idx === 0 ? nowMs : null,
        lastViewedAt: idx === 0 ? nowMs : null,
        isAnswered: false,
        firstAnsweredAt: null,
        lastAnsweredAt: null
      };
    });

    let initialCursor: ActiveQuestionCursor | null = null;
    const visits: QuestionVisit[] = [];
    if (firstQ) {
      const visitId = `VIS_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      visits.push({
        id: visitId,
        examAttemptId: attemptId,
        questionId: firstQ.id,
        questionNumber: 1,
        visitNumber: 1,
        enteredAt: nowMs,
        exitedAt: null,
        durationMs: 0
      });
      initialCursor = {
        questionId: firstQ.id,
        questionNumber: 1,
        visitId,
        segmentStartedAt: nowMs,
        lastFlushedAt: nowMs,
        isVisible
      };
    }

    const newAttempt: ExamAttempt = {
      id: attemptId,
      studentId: student.id,
      studentCode: student.code,
      studentName: student.name,
      examId,
      examName,
      startedAt: nowMs,
      deadline,
      submittedAt: null,
      status: 'in_progress',
      isPostTest,
      totalElapsedSeconds: 0,
      totalAnswered: 0,
      totalQuestions: questions.length,
      score: null,
      lastQuestionId: firstQ ? firstQ.id : null,
      lastQuestionIndex: 0,
      answers,
      activeTracking: initialCursor,
      createdAt: nowMs,
      updatedAt: nowMs
    };

    store.attempts[attemptId] = newAttempt;
    store.questionVisits[attemptId] = visits;
    this.saveStore(store);

    return this.toStudentSafeSession(newAttempt, false);
  }

  // ==========================================================================
  // 5. CHECKPOINT FLUSHING (CHỐNG CỘNG TRÙNG & MẤT DỮ LIỆU KHI F5)
  // ==========================================================================

  private static flushCursorInStore(store: ExamTimeStore, attempt: ExamAttempt, nowMs: number): void {
    if (attempt.status !== 'in_progress') return;
    const cursor = attempt.activeTracking;
    const cappedNow = Math.min(nowMs, attempt.deadline);

    // Cập nhật tổng thời gian trôi qua từ timestamp gốc
    attempt.totalElapsedSeconds = Math.max(0, Math.round((cappedNow - attempt.startedAt) / 1000));
    attempt.updatedAt = nowMs;

    if (!cursor) return;

    const deltaMs = cappedNow - cursor.lastFlushedAt;
    if (cursor.isVisible && deltaMs > 0) {
      const recId = makeRecordId(attempt.id, cursor.questionId);
      const rec = store.questionTimes[recId];
      if (rec) {
        rec.totalTimeMs += deltaMs;
        rec.totalTimeSeconds = Math.round(rec.totalTimeMs / 1000);
        rec.lastViewedAt = cappedNow;
      }

      const visits = store.questionVisits[attempt.id] || [];
      const activeVisit = visits.find(v => v.id === cursor.visitId);
      if (activeVisit) {
        activeVisit.durationMs += deltaMs;
        activeVisit.exitedAt = cappedNow;
      }
    }

    cursor.lastFlushedAt = Math.max(cursor.lastFlushedAt, cappedNow);
  }

  static checkpointFlush(attemptId: string, nowMs: number = Date.now()): { expired: boolean } {
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt || attempt.status !== 'in_progress') {
      return { expired: false };
    }

    this.flushCursorInStore(store, attempt, nowMs);
    this.saveStore(store);
    return { expired: nowMs >= attempt.deadline };
  }

  // ==========================================================================
  // 6. CHUYỂN CÂU HỎI & CỘNG DỒN THỜI GIAN
  // ==========================================================================

  static enterQuestion(params: {
    attemptId: string;
    question: Question;
    questionIndex: number;
    nowMs?: number;
    isVisible?: boolean;
  }): void {
    const { attemptId, question, questionIndex, nowMs = Date.now(), isVisible = true } = params;
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt || attempt.status !== 'in_progress') return;

    // Nếu đang ở đúng câu này và cursor đang mở -> chỉ flush checkpoint, không nhân đôi visitCount
    if (attempt.activeTracking && attempt.activeTracking.questionId === question.id) {
      this.flushCursorInStore(store, attempt, nowMs);
      attempt.lastQuestionIndex = questionIndex;
      attempt.activeTracking.questionNumber = questionIndex + 1;
      attempt.activeTracking.isVisible = isVisible;
      this.saveStore(store);
      return;
    }

    // 1. Chốt & đóng khoảng thời gian của câu hỏi trước đó
    this.flushCursorInStore(store, attempt, nowMs);
    if (attempt.activeTracking) {
      const visits = store.questionVisits[attemptId] || [];
      const prevVisit = visits.find(v => v.id === attempt.activeTracking?.visitId);
      if (prevVisit && prevVisit.exitedAt === null) {
        prevVisit.exitedAt = Math.min(nowMs, attempt.deadline);
      }
    }

    // 2. Mở bản ghi cho câu hỏi mới
    const recId = makeRecordId(attemptId, question.id);
    let rec = store.questionTimes[recId];
    if (!rec) {
      const isAns = attempt.answers.find(a => a.questionId === question.id)?.selectedOption != null;
      rec = {
        id: recId,
        examAttemptId: attemptId,
        questionId: question.id,
        questionNumber: questionIndex + 1,
        skillGroupId: question.skillGroupId,
        totalTimeMs: 0,
        totalTimeSeconds: 0,
        visitCount: 0,
        firstViewedAt: null,
        lastViewedAt: null,
        isAnswered: isAns,
        firstAnsweredAt: null,
        lastAnsweredAt: null
      };
      store.questionTimes[recId] = rec;
    }

    rec.visitCount += 1;
    rec.questionNumber = questionIndex + 1;
    rec.firstViewedAt = rec.firstViewedAt ?? nowMs;
    rec.lastViewedAt = nowMs;

    const visitId = `VIS_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const visits = store.questionVisits[attemptId] || [];
    visits.push({
      id: visitId,
      examAttemptId: attemptId,
      questionId: question.id,
      questionNumber: questionIndex + 1,
      visitNumber: rec.visitCount,
      enteredAt: nowMs,
      exitedAt: null,
      durationMs: 0
    });
    store.questionVisits[attemptId] = visits;

    attempt.lastQuestionId = question.id;
    attempt.lastQuestionIndex = questionIndex;
    attempt.activeTracking = {
      questionId: question.id,
      questionNumber: questionIndex + 1,
      visitId,
      segmentStartedAt: nowMs,
      lastFlushedAt: nowMs,
      isVisible
    };
    attempt.updatedAt = nowMs;

    this.saveStore(store);
  }

  // ==========================================================================
  // 7. LƯU ĐÁP ÁN & TRẠNG THÁI TAB (VISIBILITYCHANGE)
  // ==========================================================================

  static recordAnswer(params: {
    attemptId: string;
    questionId: string;
    selectedOption: 'A' | 'B' | 'C' | 'D' | null;
    nowMs?: number;
  }): ExamAnswer[] {
    const { attemptId, questionId, selectedOption, nowMs = Date.now() } = params;
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt || attempt.status !== 'in_progress') {
      return attempt ? attempt.answers : [];
    }

    this.flushCursorInStore(store, attempt, nowMs);

    let updated = false;
    attempt.answers = attempt.answers.map(a => {
      if (a.questionId === questionId) {
        updated = true;
        return { ...a, selectedOption };
      }
      return a;
    });
    if (!updated) {
      attempt.answers.push({ questionId, selectedOption });
    }

    attempt.totalAnswered = attempt.answers.filter(a => a.selectedOption !== null).length;

    const recId = makeRecordId(attemptId, questionId);
    const rec = store.questionTimes[recId];
    if (rec) {
      rec.isAnswered = selectedOption !== null;
      if (selectedOption !== null) {
        rec.firstAnsweredAt = rec.firstAnsweredAt ?? nowMs;
        rec.lastAnsweredAt = nowMs;
      }
    }

    attempt.updatedAt = nowMs;
    this.saveStore(store);
    return attempt.answers.map(a => ({ ...a }));
  }

  static handleVisibilityChange(attemptId: string, isVisible: boolean, nowMs: number = Date.now()): { expired: boolean } {
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt || attempt.status !== 'in_progress') {
      return { expired: false };
    }

    if (nowMs >= attempt.deadline) {
      return { expired: true };
    }

    if (!isVisible) {
      // Tab chuyển sang ẩn -> chốt khoảng thời gian đang chạy và tạm dừng tính giờ câu hỏi
      this.flushCursorInStore(store, attempt, nowMs);
      if (attempt.activeTracking) {
        const visits = store.questionVisits[attemptId] || [];
        const activeVisit = visits.find(v => v.id === attempt.activeTracking?.visitId);
        if (activeVisit) {
          activeVisit.exitedAt = nowMs;
        }
        attempt.activeTracking.isVisible = false;
        attempt.activeTracking.lastFlushedAt = nowMs;
      }
    } else {
      // Tab quay lại hiển thị -> tính từ mốc nowMs mới, KHÔNG cộng thời gian khi tab ẩn
      if (attempt.activeTracking) {
        attempt.activeTracking.isVisible = true;
        attempt.activeTracking.lastFlushedAt = nowMs;
        const visits = store.questionVisits[attemptId] || [];
        const activeVisit = visits.find(v => v.id === attempt.activeTracking?.visitId);
        if (activeVisit && activeVisit.exitedAt !== null) {
          // Mở segment log mới cho lần quay lại màn hình thi (giữ nguyên visitCount của câu)
          const rec = store.questionTimes[makeRecordId(attemptId, attempt.activeTracking.questionId)];
          const newVisitId = `VIS_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
          visits.push({
            id: newVisitId,
            examAttemptId: attemptId,
            questionId: attempt.activeTracking.questionId,
            questionNumber: attempt.activeTracking.questionNumber,
            visitNumber: rec?.visitCount || 1,
            enteredAt: nowMs,
            exitedAt: null,
            durationMs: 0
          });
          store.questionVisits[attemptId] = visits;
          attempt.activeTracking.visitId = newVisitId;
          attempt.activeTracking.segmentStartedAt = nowMs;
        }
      }
    }

    this.saveStore(store);
    return { expired: false };
  }

  static pauseAttemptCursor(attemptId: string, nowMs: number = Date.now()): void {
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt || attempt.status !== 'in_progress') return;

    this.flushCursorInStore(store, attempt, nowMs);
    if (attempt.activeTracking) {
      const visits = store.questionVisits[attemptId] || [];
      const activeVisit = visits.find(v => v.id === attempt.activeTracking?.visitId);
      if (activeVisit) {
        activeVisit.exitedAt = Math.min(nowMs, attempt.deadline);
      }
      attempt.activeTracking = null;
    }
    this.saveStore(store);
  }

  // ==========================================================================
  // 8. NỘP BÀI IDEMPOTENT (CHỈ XỬ LÝ ĐÚNG 1 LẦN)
  // ==========================================================================

  private static finalizeAttemptInStore(
    store: ExamTimeStore,
    attemptId: string,
    options: { nowMs: number; isAutoTimeout: boolean; score?: number | null }
  ): { alreadyFinalized: boolean; attempt: ExamAttempt | null } {
    const attempt = store.attempts[attemptId];
    if (!attempt) {
      return { alreadyFinalized: true, attempt: null };
    }
    if (attempt.status !== 'in_progress') {
      return { alreadyFinalized: true, attempt };
    }

    const effectiveEndMs = Math.min(options.nowMs, attempt.deadline);
    this.flushCursorInStore(store, attempt, effectiveEndMs);

    if (attempt.activeTracking) {
      const visits = store.questionVisits[attemptId] || [];
      const activeVisit = visits.find(v => v.id === attempt.activeTracking?.visitId);
      if (activeVisit) {
        activeVisit.exitedAt = effectiveEndMs;
      }
      attempt.activeTracking = null;
    }

    attempt.submittedAt = effectiveEndMs;
    attempt.status = options.isAutoTimeout ? 'auto_submitted' : 'submitted';
    attempt.totalElapsedSeconds = Math.max(0, Math.round((effectiveEndMs - attempt.startedAt) / 1000));
    attempt.totalAnswered = attempt.answers.filter(a => a.selectedOption !== null).length;
    if (typeof options.score === 'number') {
      attempt.score = options.score;
    }
    attempt.updatedAt = options.nowMs;

    return { alreadyFinalized: false, attempt };
  }

  static finalizeAttempt(
    attemptId: string,
    options: { nowMs?: number; isAutoTimeout?: boolean; score?: number | null } = {}
  ): { alreadyFinalized: boolean; attempt: ExamAttempt | null } {
    const store = this.loadStore();
    const res = this.finalizeAttemptInStore(store, attemptId, {
      nowMs: options.nowMs ?? Date.now(),
      isAutoTimeout: Boolean(options.isAutoTimeout),
      score: options.score
    });
    if (!res.alreadyFinalized) {
      this.saveStore(store);
    }
    return res;
  }

  static attachScoreToFinalizedAttempt(attemptId: string, score: number): void {
    const store = this.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt) return;
    attempt.score = score;
    attempt.updatedAt = Date.now();
    this.saveStore(store);
  }
}
