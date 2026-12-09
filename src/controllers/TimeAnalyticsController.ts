// ============================================================================
// CONTROLLER LAYER: TIME ANALYTICS CONTROLLER (DÀNH RIÊNG CHO ADMIN)
// Mọi API truy vấn, tổng hợp, biểu đồ và xuất báo cáo đều kiểm tra quyền Admin
// ============================================================================
import * as XLSX from 'xlsx';
import {
  AttemptDetailDTO,
  AuthSession,
  ExamAttempt,
  OverviewTimeMetrics,
  QuestionTimeRecord,
  TimeDistributionThresholds,
  TimeFilterCriteria
} from '../models/examTimeTypes';
import { AccessControlService } from '../services/auth/accessControlService';
import { ExamTimeService } from '../services/timeTracking/examTimeService';
import { StorageModel } from '../models/storage';

export function formatDurationVietnamese(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}g ${String(m).padStart(2, '0')}p ${String(s).padStart(2, '0')}s`;
  }
  if (m > 0) {
    return `${m}p ${String(s).padStart(2, '0')}s`;
  }
  return `${s} giây`;
}

export function formatTimestampLocal(ms: number | null): string {
  if (!ms) return '—';
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

export class TimeAnalyticsController {
  /**
   * Lọc danh sách lượt thi theo bộ lọc thực tế (chỉ Admin)
   */
  static getFilteredAttempts(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ): ExamAttempt[] {
    AccessControlService.assertAdmin(session);
    const store = ExamTimeService.loadStore();
    const attempts = Object.values(store.attempts);

    const startBoundMs = filter.startDate ? new Date(`${filter.startDate}T00:00:00`).getTime() : null;
    const endBoundMs = filter.endDate ? new Date(`${filter.endDate}T23:59:59.999`).getTime() : null;

    return attempts
      .filter(a => {
        if (filter.studentName?.trim()) {
          const kw = filter.studentName.trim().toLowerCase();
          if (!a.studentName.toLowerCase().includes(kw)) return false;
        }
        if (filter.studentCode?.trim()) {
          const codeKw = filter.studentCode.trim().toLowerCase();
          if (!a.studentCode.toLowerCase().includes(codeKw)) return false;
        }
        if (filter.attemptId?.trim()) {
          const idKw = filter.attemptId.trim().toLowerCase();
          if (!a.id.toLowerCase().includes(idKw)) return false;
        }
        if (filter.examId && filter.examId !== 'ALL') {
          if (a.examId !== filter.examId) return false;
        }
        if (filter.status && filter.status !== 'ALL') {
          if (a.status !== filter.status) return false;
        }
        if (startBoundMs !== null && !Number.isNaN(startBoundMs)) {
          if (a.startedAt < startBoundMs) return false;
        }
        if (endBoundMs !== null && !Number.isNaN(endBoundMs)) {
          if (a.startedAt > endBoundMs) return false;
        }
        return true;
      })
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  /**
   * Tính toán các chỉ số tổng quan Dashboard Admin (chỉ Admin)
   */
  static getOverviewMetrics(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ): OverviewTimeMetrics {
    AccessControlService.assertAdmin(session);
    const store = ExamTimeService.loadStore();
    const attempts = this.getFilteredAttempts(filter, session);
    const attemptIds = new Set(attempts.map(a => a.id));

    const completed = attempts.filter(a => a.status !== 'in_progress');
    const inProgress = attempts.filter(a => a.status === 'in_progress');

    const elapsedSource = completed.length > 0 ? completed : attempts;
    const durations = elapsedSource.map(a => {
      if (a.status === 'in_progress') {
        const capped = Math.min(Date.now(), a.deadline);
        return Math.max(0, Math.round((capped - a.startedAt) / 1000));
      }
      return a.totalElapsedSeconds;
    });

    const avgAttemptSeconds =
      durations.length > 0
        ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length)
        : 0;
    const minAttemptSeconds = durations.length > 0 ? Math.min(...durations) : 0;
    const maxAttemptSeconds = durations.length > 0 ? Math.max(...durations) : 0;

    const matchingQuestionRecords = Object.values(store.questionTimes).filter(
      r => attemptIds.has(r.examAttemptId) && (r.visitCount > 0 || r.totalTimeMs > 0)
    );
    const avgQuestionSeconds =
      matchingQuestionRecords.length > 0
        ? Math.round(
            matchingQuestionRecords.reduce((sum, r) => sum + r.totalTimeMs / 1000, 0) /
              matchingQuestionRecords.length
          )
        : 0;

    return {
      totalAttempts: attempts.length,
      completedAttempts: completed.length,
      inProgressAttempts: inProgress.length,
      avgAttemptSeconds,
      minAttemptSeconds,
      maxAttemptSeconds,
      avgQuestionSeconds,
      totalRecordedQuestionEntries: matchingQuestionRecords.length
    };
  }

  /**
   * Lấy chi tiết thời gian từng câu & lịch sử truy cập của một lượt thi (chỉ Admin)
   */
  static getAttemptDetail(
    attemptId: string,
    session?: AuthSession | null
  ): AttemptDetailDTO | null {
    AccessControlService.assertAdmin(session);
    const store = ExamTimeService.loadStore();
    const attempt = store.attempts[attemptId];
    if (!attempt) return null;

    const allQuestions = StorageModel.getAllQuestions();
    const questionMap = new Map(allQuestions.map(q => [q.id, q]));

    const rawRecords = Object.values(store.questionTimes)
      .filter(r => r.examAttemptId === attemptId)
      .sort((a, b) => a.questionNumber - b.questionNumber);

    const questionRecords = rawRecords.map(r => {
      const q = questionMap.get(r.questionId);
      return {
        ...r,
        questionContent: q?.content || `Câu hỏi ${r.questionNumber}`,
        bloomLevel: q?.bloomLevel || '—',
        difficulty: q?.difficulty || '—'
      };
    });

    const visits = (store.questionVisits[attemptId] || []).slice().sort((a, b) => a.enteredAt - b.enteredAt);

    const viewedRecords = rawRecords.filter(r => r.visitCount > 0 || r.totalTimeMs > 0);
    let fastestQuestion: QuestionTimeRecord | null = null;
    let slowestQuestion: QuestionTimeRecord | null = null;
    if (viewedRecords.length > 0) {
      fastestQuestion = viewedRecords.reduce((min, r) => (r.totalTimeMs < min.totalTimeMs ? r : min));
      slowestQuestion = viewedRecords.reduce((max, r) => (r.totalTimeMs > max.totalTimeMs ? r : max));
    }

    const avgQuestionSeconds =
      viewedRecords.length > 0
        ? Math.round(viewedRecords.reduce((s, r) => s + r.totalTimeMs / 1000, 0) / viewedRecords.length)
        : 0;

    return {
      attempt,
      questionRecords,
      visits,
      fastestQuestion,
      slowestQuestion,
      avgQuestionSeconds
    };
  }

  /**
   * Tính phân bố Nhanh / Trung bình / Chậm từ ngưỡng tùy chỉnh (chỉ Admin)
   */
  static getDistributionStats(
    records: QuestionTimeRecord[],
    thresholds: TimeDistributionThresholds,
    session?: AuthSession | null
  ) {
    AccessControlService.assertAdmin(session);
    const viewed = records.filter(r => r.visitCount > 0 || r.totalTimeMs > 0);
    let fast = 0;
    let medium = 0;
    let slow = 0;

    for (const r of viewed) {
      const sec = Math.round(r.totalTimeMs / 1000);
      if (sec <= thresholds.fastMaxSeconds) {
        fast++;
      } else if (sec <= thresholds.mediumMaxSeconds) {
        medium++;
      } else {
        slow++;
      }
    }

    return {
      totalViewed: viewed.length,
      fast,
      medium,
      slow
    };
  }

  /**
   * Tạo dữ liệu so sánh giữa các sinh viên / lượt thi đang lọc (chỉ Admin)
   */
  static getComparisonSeries(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ) {
    AccessControlService.assertAdmin(session);
    const attempts = this.getFilteredAttempts(filter, session);
    const store = ExamTimeService.loadStore();

    return attempts.map(a => {
      const records = Object.values(store.questionTimes).filter(
        r => r.examAttemptId === a.id && (r.visitCount > 0 || r.totalTimeMs > 0)
      );
      const elapsedSec =
        a.status === 'in_progress'
          ? Math.max(0, Math.round((Math.min(Date.now(), a.deadline) - a.startedAt) / 1000))
          : a.totalElapsedSeconds;
      const avgPerQuestionSec =
        records.length > 0
          ? Math.round(records.reduce((s, r) => s + r.totalTimeMs / 1000, 0) / records.length)
          : 0;

      return {
        attemptId: a.id,
        studentCode: a.studentCode,
        studentName: a.studentName.split('(')[0].trim(),
        examId: a.examId,
        examName: a.examName,
        totalElapsedSeconds: elapsedSec,
        avgPerQuestionSec,
        totalAnswered: a.totalAnswered,
        score: a.score
      };
    });
  }

  /**
   * Tạo cấu trúc dữ liệu xuất báo cáo khớp với bộ lọc hiện tại (chỉ Admin)
   */
  static buildExportRows(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ) {
    AccessControlService.assertAdmin(session);
    const attempts = this.getFilteredAttempts(filter, session);
    const store = ExamTimeService.loadStore();

    const summaryRows = attempts.map(a => ({
      'Mã lượt thi': a.id,
      'Sinh viên': a.studentName,
      'Mã hồ sơ': a.studentCode,
      'Đề thi': a.examName,
      'Bắt đầu': formatTimestampLocal(a.startedAt),
      'Hoàn thành': formatTimestampLocal(a.submittedAt),
      'Tổng thời gian (giây)': a.totalElapsedSeconds,
      'Tổng thời gian': formatDurationVietnamese(a.totalElapsedSeconds),
      'Số câu đã trả lời': `${a.totalAnswered}/${a.totalQuestions}`,
      'Điểm số': a.score !== null ? `${a.score}/100` : 'Chưa chấm',
      'Trạng thái':
        a.status === 'submitted'
          ? 'Đã nộp bài'
          : a.status === 'auto_submitted'
          ? 'Tự nộp do hết giờ'
          : 'Đang làm bài'
    }));

    const detailRows: Record<string, string | number>[] = [];
    for (const a of attempts) {
      const qRecords = Object.values(store.questionTimes)
        .filter(r => r.examAttemptId === a.id)
        .sort((x, y) => x.questionNumber - y.questionNumber);

      for (const r of qRecords) {
        detailRows.push({
          'Mã lượt thi': a.id,
          'Sinh viên': a.studentName,
          'Mã hồ sơ': a.studentCode,
          'Đề thi': a.examName,
          'Thời gian bắt đầu': formatTimestampLocal(a.startedAt),
          'Thời gian hoàn thành': formatTimestampLocal(a.submittedAt),
          'Tổng thời gian (giây)': a.totalElapsedSeconds,
          'Câu hỏi': `Câu ${r.questionNumber}`,
          'Mã câu hỏi': r.questionId,
          'Nhóm kỹ năng': r.skillGroupId,
          'Thời gian câu (giây)': r.totalTimeSeconds,
          'Số lần truy cập': r.visitCount,
          'Trạng thái câu hỏi': r.isAnswered ? 'Đã trả lời' : 'Chưa trả lời',
          'Điểm số lượt thi': a.score !== null ? a.score : ''
        });
      }
    }

    return { summaryRows, detailRows };
  }

  /**
   * Tạo CSV chuỗi UTF-8 BOM từ dữ liệu đang lọc (chỉ Admin)
   */
  static exportFilteredCSV(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ): string {
    const { detailRows, summaryRows } = this.buildExportRows(filter, session);
    const rows = detailRows.length > 0 ? detailRows : summaryRows;
    if (rows.length === 0) {
      return '\uFEFFMã lượt thi,Sinh viên,Mã hồ sơ,Đề thi,Thông báo\n,,,Không có dữ liệu khớp bộ lọc';
    }
    const headers = Object.keys(rows[0]);
    const escapeCell = (val: unknown) => {
      const s = String(val ?? '');
      if (/[",\n\r]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const lines = [
      headers.map(escapeCell).join(','),
      ...rows.map(r => headers.map(h => escapeCell((r as Record<string, unknown>)[h])).join(','))
    ];
    return '\uFEFF' + lines.join('\n');
  }

  /**
   * Tạo binary Workbook Excel (.xlsx) từ dữ liệu đang lọc (chỉ Admin)
   */
  static exportFilteredXLSX(
    filter: TimeFilterCriteria = {},
    session?: AuthSession | null
  ): Uint8Array {
    const { summaryRows, detailRows } = this.buildExportRows(filter, session);
    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.json_to_sheet(
      summaryRows.length > 0 ? summaryRows : [{ 'Thông báo': 'Không có lượt thi khớp bộ lọc' }]
    );
    wsSummary['!cols'] = [
      { wch: 22 }, { wch: 26 }, { wch: 16 }, { wch: 24 },
      { wch: 20 }, { wch: 20 }, { wch: 18 }, { wch: 18 },
      { wch: 18 }, { wch: 14 }, { wch: 18 }
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'TongQuanLuotThi');

    const wsDetail = XLSX.utils.json_to_sheet(
      detailRows.length > 0 ? detailRows : [{ 'Thông báo': 'Không có dữ liệu chi tiết câu hỏi' }]
    );
    wsDetail['!cols'] = [
      { wch: 22 }, { wch: 26 }, { wch: 16 }, { wch: 22 },
      { wch: 20 }, { wch: 20 }, { wch: 18 }, { wch: 12 },
      { wch: 16 }, { wch: 14 }, { wch: 18 }, { wch: 16 },
      { wch: 16 }, { wch: 14 }
    ];
    XLSX.utils.book_append_sheet(wb, wsDetail, 'ChiTietTungCau');

    const raw = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw as ArrayBuffer);
  }
}
