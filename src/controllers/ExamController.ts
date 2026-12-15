// ============================================================================
// CONTROLLER LAYER: EXAM CONTROLLER (ĐIỀU HÀNH KỲ ĐÁNH GIÁ TRẮC NGHIỆM)
// ============================================================================
import {
  AcademicResults,
  AcademicResultsDraft,
  Question,
  ExamAnswer,
  DiagnosticReport
} from '../models/types';
import { GapDiagnosticController } from './GapDiagnosticController';
import { RoadmapEngineController } from './RoadmapEngineController';
import { StorageModel } from '../models/storage';
import { ExamTimeService } from '../services/timeTracking/examTimeService';
import { AccessControlService } from '../services/auth/accessControlService';

export class ExamController {
  static getAcademicResultsForAttempt(studentId: string, attemptId: string) {
    AccessControlService.assertStudentOrAdminAccess(
      AccessControlService.getSession(),
      studentId,
      StorageModel.getCurrentStudentId()
    );
    const attempt = ExamTimeService.loadStore().attempts[attemptId];
    if (!attempt || attempt.studentId !== studentId) {
      throw new Error('Không tìm thấy lượt đánh giá thuộc hồ sơ hiện tại.');
    }
    const student = StorageModel.getStudentByIdWithAcademicResults(studentId);
    if (!student) throw new Error('Không tìm thấy hồ sơ sinh viên hiện tại.');
    return {
      academicResults: student.academicResultsByAttemptId?.[attemptId] || null,
      latestAcademicResults: student.academicResults || null,
      draft: student.academicResultsDraftsByAttemptId?.[attemptId] || null
    };
  }

  static saveAcademicResultsDraft(
    studentId: string,
    attemptId: string,
    draft: AcademicResultsDraft
  ): void {
    AccessControlService.assertStudentOrAdminAccess(
      AccessControlService.getSession(),
      studentId,
      StorageModel.getCurrentStudentId()
    );
    const attempt = ExamTimeService.loadStore().attempts[attemptId];
    if (!attempt || attempt.studentId !== studentId) {
      throw new Error('Không tìm thấy lượt đánh giá thuộc hồ sơ hiện tại.');
    }
    if (attempt.status !== 'in_progress') {
      throw new Error('Không thể thay đổi thông tin của lượt đánh giá đã kết thúc.');
    }
    const student = StorageModel.getStudentByIdWithAcademicResults(studentId);
    if (!student) throw new Error('Không tìm thấy hồ sơ sinh viên hiện tại.');
    StorageModel.updateStudent({
      ...student,
      academicResultsDraftsByAttemptId: {
        ...student.academicResultsDraftsByAttemptId,
        [attemptId]: { ...draft }
      }
    });
  }

  static saveAcademicResults(
    studentId: string,
    attemptId: string,
    results: AcademicResults
  ): void {
    AccessControlService.assertStudentOrAdminAccess(
      AccessControlService.getSession(),
      studentId,
      StorageModel.getCurrentStudentId()
    );
    const scores = [results.javaScore, results.htmlCssScore, results.relatedCourseScore];
    if (results.javaScore === null || results.htmlCssScore === null) {
      throw new Error('Vui lòng nhập điểm Java và HTML/CSS.');
    }
    if (!results.semester.trim() || !results.academicYear.trim()) {
      throw new Error('Vui lòng nhập học kỳ và năm học tương ứng với kết quả.');
    }
    if (results.relatedCourseScore !== null && !results.relatedCourseName.trim()) {
      throw new Error('Vui lòng nhập tên môn học liên quan hoặc bỏ điểm môn đó.');
    }
    if (scores.some(score => score !== null && (!Number.isFinite(score) || score < 0 || score > 10))) {
      throw new Error('Điểm môn học phải nằm trong khoảng 0–10.');
    }

    const student = StorageModel.getStudentByIdWithAcademicResults(studentId);
    if (!student) {
      throw new Error('Không tìm thấy hồ sơ sinh viên hiện tại.');
    }
    const attempt = ExamTimeService.loadStore().attempts[attemptId];
    if (!attempt || attempt.studentId !== studentId) {
      throw new Error('Không tìm thấy lượt đánh giá thuộc hồ sơ hiện tại.');
    }
    if (attempt.status !== 'in_progress') {
      throw new Error('Không thể thay đổi thông tin của lượt đánh giá đã kết thúc.');
    }
    const drafts = { ...student.academicResultsDraftsByAttemptId };
    delete drafts[attemptId];
    StorageModel.updateStudent({
      ...student,
      academicResults: { ...results },
      academicResultsByAttemptId: {
        ...student.academicResultsByAttemptId,
        [attemptId]: { ...results }
      },
      academicResultsDraftsByAttemptId: drafts
    });
  }

  /**
   * Lấy danh sách câu hỏi theo bộ đề A, B hoặc Đề Import (gồm cả câu hỏi mẫu + câu hỏi đã import)
   */
  static getQuestionsForExam(examSet: 'A' | 'B' | string): Question[] {
    return StorageModel.getQuestionsByExam(examSet);
  }

  /**
   * Hoàn tất bài thi, tính điểm C(s), chẩn đoán Gap(s), sinh lộ trình và lưu vào hồ sơ
   */
  static submitExam(
    studentId: string,
    examSet: 'A' | 'B' | string,
    answers: ExamAnswer[],
    isPostTest: boolean = false
  ): DiagnosticReport {
    const student = StorageModel.getStudentById(studentId);
    const questions = this.getQuestionsForExam(examSet);

    // 1. Chẩn đoán kỹ năng
    const skillScores = GapDiagnosticController.evaluateExamAnswers(answers, questions);

    // 2. Tính điểm trung bình có trọng số toàn bài
    const weightedTotal = skillScores.reduce(
      (sum, s) => sum + s.currentScore * s.weight,
      0
    );
    const totalScore = Math.round(weightedTotal);

    // 3. Đánh giá xếp loại tổng quan
    let overallRating: DiagnosticReport['overallRating'] = 'Chưa đạt yêu cầu';
    const weakCount = skillScores.filter(s => s.isWeak).length;
    if (weakCount === 0 && totalScore >= 75) {
      overallRating = 'Sẵn sàng ứng tuyển thực tập';
    } else if (weakCount <= 2 && totalScore >= 60) {
      overallRating = 'Cần bổ sung một số kỹ năng';
    }

    // 4. Sinh lộ trình học bổ sung
    const roadmap = RoadmapEngineController.generateRoadmap(
      skillScores,
      student?.availableHoursPerDay || 2.0
    );

    const totalRecommendedHours = roadmap.reduce((acc, step) => acc + step.estimatedHours, 0);

    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const report: DiagnosticReport = {
      studentId,
      studentCode: student?.code || 'Ẩn danh',
      examSet,
      completedAt: dateStr,
      totalScore,
      overallRating,
      skillScores,
      roadmap,
      totalRecommendedHours
    };

    // 5. Cập nhật hồ sơ sinh viên
    if (student) {
      if (isPostTest) {
        student.postTestReport = report;
      } else {
        student.preTestReport = report;
      }
      StorageModel.updateStudent(student);
    }

    return report;
  }

  /**
   * Nộp bài có gắn với ExamAttempt (chốt thời gian & chấm điểm đúng 1 lần duy nhất)
   */
  static submitTimedAttempt(params: {
    attemptId: string;
    studentId: string;
    examSet: 'A' | 'B' | string;
    answers: ExamAnswer[];
    isPostTest?: boolean;
    isAutoTimeout?: boolean;
    nowMs?: number;
  }): { alreadySubmitted: boolean; report?: DiagnosticReport } {
    const {
      attemptId,
      studentId,
      examSet,
      answers,
      isPostTest = false,
      isAutoTimeout = false,
      nowMs = Date.now()
    } = params;

    const finalized = ExamTimeService.finalizeAttempt(attemptId, {
      nowMs,
      isAutoTimeout
    });

    if (finalized.alreadyFinalized) {
      return { alreadySubmitted: true };
    }

    const effectiveAnswers = finalized.attempt?.answers || answers;
    const report = this.submitExam(studentId, examSet, effectiveAnswers, isPostTest);
    ExamTimeService.attachScoreToFinalizedAttempt(attemptId, report.totalScore);
    return { alreadySubmitted: false, report };
  }
}
