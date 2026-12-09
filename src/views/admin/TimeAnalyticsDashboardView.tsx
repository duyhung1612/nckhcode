// ============================================================================
// VIEW: TIME ANALYTICS DASHBOARD (QUẢN LÝ THỜI GIAN LÀM BÀI — CHỈ ADMIN)
// Phân tích thời gian toàn bài, từng lượt thi, từng câu hỏi, biểu đồ & xuất báo cáo
// ============================================================================
import React, { useState, useMemo } from 'react';
import {
  AuthSession,
  AttemptDetailDTO,
  TimeDistributionThresholds,
  TimeFilterCriteria
} from '../../models/examTimeTypes';
import { AccessControlService } from '../../services/auth/accessControlService';
import {
  TimeAnalyticsController,
  formatDurationVietnamese,
  formatTimestampLocal
} from '../../controllers/TimeAnalyticsController';
import { StorageModel } from '../../models/storage';
import {
  Clock,
  CheckCircle2,
  Hourglass,
  TrendingUp,
  Zap,
  AlertCircle,
  Download,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  ArrowLeft,
  Eye,
  BarChart3,
  LineChart as LineChartIcon,
  PieChart,
  Users,
  ShieldCheck,
  Info,
  SlidersHorizontal
} from 'lucide-react';

interface TimeAnalyticsDashboardViewProps {
  authSession: AuthSession;
  onExitToStudent: () => void;
}

export const TimeAnalyticsDashboardView: React.FC<TimeAnalyticsDashboardViewProps> = ({
  authSession,
  onExitToStudent
}) => {
  // Bảo vệ cấp component: không render dữ liệu nếu không phải Admin
  if (!AccessControlService.isAdmin(authSession)) {
    return (
      <div className="admin-view-container">
        <div className="card-panel spatial-card" style={{ textAlign: 'center', padding: 36 }}>
          <AlertCircle size={32} color="var(--color-danger-text)" style={{ margin: '0 auto 10px' }} />
          <h3>Không có quyền truy cập</h3>
          <p className="admin-desc" style={{ margin: '8px auto 16px' }}>
            Chức năng Quản lý Thời gian Làm bài chỉ dành riêng cho tài khoản Admin.
          </p>
          <button type="button" className="primary-action-btn" onClick={onExitToStudent}>
            Quay về giao diện Sinh viên
          </button>
        </div>
      </div>
    );
  }

  return <AdminTimeAnalyticsContent authSession={authSession} />;
};

const AdminTimeAnalyticsContent: React.FC<{ authSession: AuthSession }> = ({ authSession }) => {
  const [refreshTick, setRefreshTick] = useState(0);
  const [filter, setFilter] = useState<TimeFilterCriteria>({
    studentName: '',
    studentCode: '',
    attemptId: '',
    examId: 'ALL',
    startDate: '',
    endDate: '',
    status: 'ALL'
  });
  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(null);
  const [questionSort, setQuestionSort] = useState<'order' | 'time_desc' | 'time_asc' | 'visits_desc'>('order');
  const [answerFilter, setAnswerFilter] = useState<'all' | 'answered' | 'unanswered'>('all');
  const [expandedVisitQId, setExpandedVisitQId] = useState<string | null>(null);
  const [thresholds, setThresholds] = useState<TimeDistributionThresholds>({
    fastMaxSeconds: 30,
    mediumMaxSeconds: 90
  });
  const [exportNotice, setExportNotice] = useState<string>('');

  const customExams = StorageModel.getCustomExams();

  const overview = useMemo(
    () => TimeAnalyticsController.getOverviewMetrics(filter, authSession),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filter, authSession, refreshTick]
  );

  const attempts = useMemo(
    () => TimeAnalyticsController.getFilteredAttempts(filter, authSession),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filter, authSession, refreshTick]
  );

  const comparisonSeries = useMemo(
    () => TimeAnalyticsController.getComparisonSeries(filter, authSession),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filter, authSession, refreshTick]
  );

  const activeDetailAttemptId = selectedAttemptId || attempts[0]?.id || null;

  const attemptDetail: AttemptDetailDTO | null = useMemo(() => {
    if (!activeDetailAttemptId) return null;
    return TimeAnalyticsController.getAttemptDetail(activeDetailAttemptId, authSession);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDetailAttemptId, authSession, refreshTick]);

  // Lọc & sắp xếp câu hỏi trong chi tiết lượt thi
  const filteredQuestionRows = useMemo(() => {
    if (!attemptDetail) return [];
    let rows = attemptDetail.questionRecords.slice();
    if (answerFilter === 'answered') {
      rows = rows.filter(r => r.isAnswered);
    } else if (answerFilter === 'unanswered') {
      rows = rows.filter(r => !r.isAnswered);
    }

    rows.sort((a, b) => {
      if (questionSort === 'time_desc') return b.totalTimeMs - a.totalTimeMs;
      if (questionSort === 'time_asc') return a.totalTimeMs - b.totalTimeMs;
      if (questionSort === 'visits_desc') return b.visitCount - a.visitCount;
      return a.questionNumber - b.questionNumber;
    });
    return rows;
  }, [attemptDetail, answerFilter, questionSort]);

  const distributionStats = useMemo(() => {
    if (!attemptDetail) return { totalViewed: 0, fast: 0, medium: 0, slow: 0 };
    return TimeAnalyticsController.getDistributionStats(
      attemptDetail.questionRecords,
      thresholds,
      authSession
    );
  }, [attemptDetail, thresholds, authSession]);

  // Dữ liệu biểu đồ cột & đường từ câu hỏi đã có tương tác (hoặc 15 câu có thời gian lớn nhất / theo thứ tự)
  const viewedChartRecords = useMemo(() => {
    if (!attemptDetail) return [];
    return attemptDetail.questionRecords.filter(r => r.visitCount > 0 || r.totalTimeMs > 0);
  }, [attemptDetail]);

  // Chuỗi tiến trình tích lũy thời gian làm bài theo chuỗi visit thực tế
  const progressLinePoints = useMemo(() => {
    if (!attemptDetail) return [];
    let cumSec = 0;
    return attemptDetail.visits.map((v, idx) => {
      cumSec += Math.round(v.durationMs / 1000);
      return {
        idx: idx + 1,
        label: `C${v.questionNumber}`,
        visitNum: v.visitNumber,
        cumSec
      };
    });
  }, [attemptDetail]);

  const handleResetFilters = () => {
    setFilter({
      studentName: '',
      studentCode: '',
      attemptId: '',
      examId: 'ALL',
      startDate: '',
      endDate: '',
      status: 'ALL'
    });
  };

  const triggerNotice = (msg: string) => {
    setExportNotice(msg);
    setTimeout(() => setExportNotice(''), 3200);
  };

  const handleExportCSV = () => {
    const csv = TimeAnalyticsController.exportFilteredCSV(filter, authSession);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FBU_ThoiGianLamBai_${Date.now()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    triggerNotice('✓ Đã xuất file CSV thời gian làm bài khớp với bộ lọc hiện tại.');
  };

  const handleExportXLSX = () => {
    const raw = TimeAnalyticsController.exportFilteredXLSX(filter, authSession) as Uint8Array | ArrayBuffer;
    const arrayBuffer =
      raw instanceof Uint8Array
        ? raw.slice().buffer
        : raw instanceof ArrayBuffer
        ? raw
        : new Uint8Array(raw as ArrayLike<number>).buffer;
    const blob = new Blob([arrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `FBU_ThoiGianLamBai_${Date.now()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    triggerNotice('✓ Đã xuất file Excel (.xlsx) gồm 2 sheet Tổng quan & Chi tiết từng câu.');
  };

  const maxBarSec = Math.max(
    1,
    ...viewedChartRecords.map(r => Math.max(1, Math.round(r.totalTimeMs / 1000)))
  );
  const maxCumSec = Math.max(1, ...progressLinePoints.map(p => p.cumSec));
  const maxCompareSec = Math.max(1, ...comparisonSeries.map(c => c.totalElapsedSeconds));

  return (
    <div className="admin-view-container">
      {/* Header Banner */}
      <div className="admin-header-card spatial-card">
        <div>
          <div className="badge-pill admin-badge">
            <ShieldCheck size={12} /> KHU VỰC QUẢN TRỊ VIÊN (ADMIN ONLY)
          </div>
          <h2>Quản lý Thời gian Làm bài &amp; Phân tích Chi tiết Từng câu</h2>
          <p className="admin-desc">
            Theo dõi thời gian toàn bài (chuẩn 60 phút), thời gian tích lũy từng câu hỏi, số lần truy cập lại câu,
            biểu đồ phân bố tốc độ làm bài và xuất báo cáo Excel/CSV theo bộ lọc thực tế.
          </p>
        </div>

        <div className="time-admin-header-actions">
          <button
            type="button"
            className="secondary-action-btn"
            onClick={() => setRefreshTick(t => t + 1)}
            title="Cập nhật số liệu mới nhất từ phiên làm bài"
          >
            <RefreshCw size={15} /> Làm mới số liệu
          </button>
          <button type="button" className="secondary-action-btn" onClick={handleExportCSV}>
            <Download size={15} /> Xuất CSV
          </button>
          <button type="button" className="primary-action-btn" onClick={handleExportXLSX}>
            <FileSpreadsheet size={15} /> Xuất Excel (.xlsx)
          </button>
        </div>
      </div>

      {exportNotice && <div className="success-toast">{exportNotice}</div>}

      {/* 7.1 Dashboard Tổng quan (8 KPI Cards) */}
      <div className="time-kpi-grid">
        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon blue"><Users size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Tổng số lượt thi</span>
            <strong className="metric-val">{overview.totalAttempts} lượt</strong>
            <span className="metric-sub">Theo bộ lọc hiện tại</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon green"><CheckCircle2 size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Lượt đã hoàn thành</span>
            <strong className="metric-val text-emerald">{overview.completedAttempts} lượt</strong>
            <span className="metric-sub">Đã nộp hoặc hết giờ</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon amber"><Hourglass size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Chưa hoàn thành</span>
            <strong className="metric-val text-amber">{overview.inProgressAttempts} lượt</strong>
            <span className="metric-sub">Đang làm bài</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon sky"><Clock size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Thời gian làm bài TB</span>
            <strong className="metric-val text-sky">{formatDurationVietnamese(overview.avgAttemptSeconds)}</strong>
            <span className="metric-sub">Giới hạn chuẩn: 60 phút</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon green"><Zap size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Thời gian ngắn nhất</span>
            <strong className="metric-val">{formatDurationVietnamese(overview.minAttemptSeconds)}</strong>
            <span className="metric-sub">Nhanh nhất trong nhóm lọc</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon amber"><TrendingUp size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Thời gian dài nhất</span>
            <strong className="metric-val">{formatDurationVietnamese(overview.maxAttemptSeconds)}</strong>
            <span className="metric-sub">Tối đa trong nhóm lọc</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon blue"><Clock size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">TB mỗi câu hỏi</span>
            <strong className="metric-val">{formatDurationVietnamese(overview.avgQuestionSeconds)}</strong>
            <span className="metric-sub">Trên các câu đã mở xem</span>
          </div>
        </div>

        <div className="metric-card spatial-card tilt-card">
          <div className="metric-icon sky"><BarChart3 size={19} /></div>
          <div className="metric-info">
            <span className="metric-title">Số câu đã ghi thời gian</span>
            <strong className="metric-val">{overview.totalRecordedQuestionEntries} bản ghi</strong>
            <span className="metric-sub">Ghi nhận thực tế</span>
          </div>
        </div>
      </div>

      {/* 7.2 Bộ lọc dữ liệu thực tế */}
      <div className="filter-toolbar-card spatial-card">
        <div className="filter-item">
          <label><Filter size={10} style={{ marginRight: 3 }} /> Tên sinh viên</label>
          <input
            type="text"
            placeholder="Nhập tên..."
            value={filter.studentName || ''}
            onChange={e => setFilter(prev => ({ ...prev, studentName: e.target.value }))}
          />
        </div>

        <div className="filter-item">
          <label>Mã hồ sơ</label>
          <input
            type="text"
            placeholder="VD: FBU-2026-A01"
            value={filter.studentCode || ''}
            onChange={e => setFilter(prev => ({ ...prev, studentCode: e.target.value }))}
          />
        </div>

        <div className="filter-item">
          <label>Mã lượt thi</label>
          <input
            type="text"
            placeholder="VD: ATT_..."
            value={filter.attemptId || ''}
            onChange={e => setFilter(prev => ({ ...prev, attemptId: e.target.value }))}
          />
        </div>

        <div className="filter-item">
          <label>Đề thi</label>
          <select
            value={filter.examId || 'ALL'}
            onChange={e => setFilter(prev => ({ ...prev, examId: e.target.value }))}
          >
            <option value="ALL">Tất cả đề thi</option>
            <option value="A">Đề A (Tiền kiểm)</option>
            <option value="B">Đề B (Hậu kiểm sinh đôi)</option>
            {customExams.map(ex => (
              <option key={ex.id} value={ex.id}>{ex.name}</option>
            ))}
          </select>
        </div>

        <div className="filter-item">
          <label>Từ ngày</label>
          <input
            type="date"
            value={filter.startDate || ''}
            onChange={e => setFilter(prev => ({ ...prev, startDate: e.target.value }))}
          />
        </div>

        <div className="filter-item">
          <label>Đến ngày</label>
          <input
            type="date"
            value={filter.endDate || ''}
            onChange={e => setFilter(prev => ({ ...prev, endDate: e.target.value }))}
          />
        </div>

        <div className="filter-item">
          <label>Trạng thái</label>
          <select
            value={filter.status || 'ALL'}
            onChange={e => setFilter(prev => ({ ...prev, status: e.target.value as TimeFilterCriteria['status'] }))}
          >
            <option value="ALL">Tất cả</option>
            <option value="in_progress">Đang làm bài</option>
            <option value="submitted">Đã nộp bài</option>
            <option value="auto_submitted">Hết giờ tự nộp</option>
          </select>
        </div>

        <div className="filter-item" style={{ justifyContent: 'flex-end', alignSelf: 'flex-end' }}>
          <button type="button" className="pill-btn" onClick={handleResetFilters}>
            Xóa lọc
          </button>
        </div>
      </div>

      {/* Empty State nếu chưa có dữ liệu thi thực tế */}
      {attempts.length === 0 ? (
        <div className="card-panel spatial-card" style={{ textAlign: 'center', padding: '42px 24px' }}>
          <Clock size={36} color="var(--accent)" style={{ margin: '0 auto 12px', opacity: 0.75 }} />
          <h3>Chưa có lượt thi nào khớp với bộ lọc hoặc chưa có dữ liệu ghi nhận</h3>
          <p className="admin-desc" style={{ margin: '8px auto 0' }}>
            Hệ thống chỉ hiển thị dữ liệu thời gian thực tế được ghi nhận khi sinh viên mở và thực hiện bài đánh giá tại tab{' '}
            <strong>Làm bài đánh giá</strong> (không dùng số liệu giả lập).
          </p>
        </div>
      ) : (
        <>
          {/* 7.3 Bảng Danh sách Lượt thi */}
          <div className="card-panel spatial-card">
            <div className="panel-header">
              <Users size={18} color="var(--accent)" />
              <h3>Danh sách Lượt thi đã ghi nhận ({attempts.length} lượt)</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="research-table">
                <thead>
                  <tr>
                    <th>Mã lượt thi</th>
                    <th>Sinh viên</th>
                    <th>Mã hồ sơ</th>
                    <th>Đề thi</th>
                    <th>Bắt đầu</th>
                    <th>Hoàn thành</th>
                    <th>Tổng thời gian</th>
                    <th>Trạng thái</th>
                    <th>Điểm</th>
                    <th>Chi tiết</th>
                  </tr>
                </thead>
                <tbody>
                  {attempts.map(att => {
                    const isSelected = att.id === activeDetailAttemptId;
                    const displayElapsed =
                      att.status === 'in_progress'
                        ? Math.max(0, Math.round((Math.min(Date.now(), att.deadline) - att.startedAt) / 1000))
                        : att.totalElapsedSeconds;
                    return (
                      <tr key={att.id} className={isSelected ? 'highlight-row' : ''}>
                        <td><code>{att.id}</code></td>
                        <td><strong>{att.studentName.split('(')[0].trim()}</strong></td>
                        <td><span className="u037-code-badge">{att.studentCode}</span></td>
                        <td>{att.examName}</td>
                        <td>{formatTimestampLocal(att.startedAt)}</td>
                        <td>{formatTimestampLocal(att.submittedAt)}</td>
                        <td><strong>{formatDurationVietnamese(displayElapsed)}</strong></td>
                        <td>
                          {att.status === 'submitted' && <span className="status-good">Đã nộp</span>}
                          {att.status === 'auto_submitted' && <span className="status-acceptable">Hết giờ tự nộp</span>}
                          {att.status === 'in_progress' && <span className="badge-pill">Đang làm bài</span>}
                        </td>
                        <td>{att.score !== null ? <strong>{att.score}/100</strong> : '—'}</td>
                        <td>
                          <button
                            type="button"
                            className={`pill-btn ${isSelected ? 'active' : ''}`}
                            onClick={() => setSelectedAttemptId(att.id)}
                          >
                            <Eye size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                            {isSelected ? 'Đang xem' : 'Chi tiết'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 7.4 Chi tiết Lượt thi & Thời gian Từng Câu hỏi */}
          {attemptDetail && (
            <div className="card-panel spatial-card">
              <div className="time-detail-header">
                <div>
                  <div className="badge-pill admin-badge">CHI TIẾT THỜI GIAN TỪNG CÂU HỎI</div>
                  <h3>
                    {attemptDetail.attempt.studentName} ({attemptDetail.attempt.studentCode}) —{' '}
                    <code>{attemptDetail.attempt.id}</code>
                  </h3>
                  <p className="panel-sub" style={{ marginBottom: 0 }}>
                    Đề: <strong>{attemptDetail.attempt.examName}</strong> • Bắt đầu:{' '}
                    <strong>{formatTimestampLocal(attemptDetail.attempt.startedAt)}</strong> • Nộp bài:{' '}
                    <strong>{formatTimestampLocal(attemptDetail.attempt.submittedAt)}</strong> • Tổng thời gian:{' '}
                    <strong>{formatDurationVietnamese(attemptDetail.attempt.totalElapsedSeconds)}</strong> • Điểm:{' '}
                    <strong>{attemptDetail.attempt.score !== null ? `${attemptDetail.attempt.score}/100` : 'Chưa chấm'}</strong> • Đã trả lời:{' '}
                    <strong>{attemptDetail.attempt.totalAnswered}/{attemptDetail.attempt.totalQuestions} câu</strong>
                  </p>
                </div>

                {selectedAttemptId && (
                  <button type="button" className="pill-btn" onClick={() => setSelectedAttemptId(null)}>
                    <ArrowLeft size={12} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                    Về lượt mới nhất
                  </button>
                )}
              </div>

              {/* 3 Highlights nhanh: Lâu nhất / Nhanh nhất / Trung bình */}
              <div className="time-detail-highlights">
                <div className="time-highlight-box">
                  <span>Câu mất nhiều thời gian nhất</span>
                  <strong>
                    {attemptDetail.slowestQuestion
                      ? `Câu ${attemptDetail.slowestQuestion.questionNumber} (${formatDurationVietnamese(attemptDetail.slowestQuestion.totalTimeSeconds)})`
                      : 'Chưa có dữ liệu'}
                  </strong>
                </div>
                <div className="time-highlight-box">
                  <span>Câu mất ít thời gian nhất</span>
                  <strong>
                    {attemptDetail.fastestQuestion
                      ? `Câu ${attemptDetail.fastestQuestion.questionNumber} (${formatDurationVietnamese(attemptDetail.fastestQuestion.totalTimeSeconds)})`
                      : 'Chưa có dữ liệu'}
                  </strong>
                </div>
                <div className="time-highlight-box">
                  <span>Thời gian trung bình / câu đã mở</span>
                  <strong>{formatDurationVietnamese(attemptDetail.avgQuestionSeconds)}</strong>
                </div>
              </div>

              {/* Controls sắp xếp & lọc câu hỏi */}
              <div className="time-question-controls">
                <div className="filter-item">
                  <label>Sắp xếp câu hỏi</label>
                  <select
                    value={questionSort}
                    onChange={e => setQuestionSort(e.target.value as typeof questionSort)}
                  >
                    <option value="order">Theo thứ tự câu (1 → 60)</option>
                    <option value="time_desc">Thời gian giảm dần</option>
                    <option value="time_asc">Thời gian tăng dần</option>
                    <option value="visits_desc">Số lần truy cập giảm dần</option>
                  </select>
                </div>

                <div className="filter-item">
                  <label>Trạng thái câu</label>
                  <select
                    value={answerFilter}
                    onChange={e => setAnswerFilter(e.target.value as typeof answerFilter)}
                  >
                    <option value="all">Tất cả câu ({attemptDetail.questionRecords.length})</option>
                    <option value="answered">Đã trả lời</option>
                    <option value="unanswered">Chưa trả lời</option>
                  </select>
                </div>
              </div>

              {/* Bảng thời gian từng câu hỏi */}
              <div style={{ overflowX: 'auto', maxHeight: 420 }}>
                <table className="research-table">
                  <thead>
                    <tr>
                      <th>Câu hỏi</th>
                      <th>Nhóm / Bloom</th>
                      <th>Thời gian</th>
                      <th>Số lần truy cập</th>
                      <th>Truy cập đầu / cuối</th>
                      <th>Trạng thái</th>
                      <th>Lịch sử truy cập</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredQuestionRows.map(row => {
                      const qVisits = attemptDetail.visits.filter(v => v.questionId === row.questionId);
                      const isExpanded = expandedVisitQId === row.questionId;
                      return (
                        <React.Fragment key={row.id}>
                          <tr>
                            <td>
                              <strong>Câu {row.questionNumber}</strong>
                              <div style={{ fontSize: 11, color: 'var(--text-muted)', maxWidth: 320, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {row.questionContent}
                              </div>
                            </td>
                            <td>
                              <span className="badge-pill">{row.skillGroupId}</span>{' '}
                              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{row.bloomLevel}</span>
                            </td>
                            <td>
                              <strong>{row.totalTimeSeconds} giây</strong>
                            </td>
                            <td>{row.visitCount} lần</td>
                            <td style={{ fontSize: 11 }}>
                              <div>Đầu: {formatTimestampLocal(row.firstViewedAt)}</div>
                              <div>Cuối: {formatTimestampLocal(row.lastViewedAt)}</div>
                            </td>
                            <td>
                              {row.isAnswered ? (
                                <span className="status-good">Đã trả lời</span>
                              ) : (
                                <span className="status-acceptable">Chưa trả lời</span>
                              )}
                            </td>
                            <td>
                              {qVisits.length > 0 ? (
                                <button
                                  type="button"
                                  className="pill-btn"
                                  onClick={() => setExpandedVisitQId(isExpanded ? null : row.questionId)}
                                >
                                  {isExpanded ? 'Ẩn log' : `${qVisits.length} lượt xem`}
                                </button>
                              ) : (
                                <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>Chưa mở</span>
                              )}
                            </td>
                          </tr>
                          {isExpanded && qVisits.length > 0 && (
                            <tr>
                              <td colSpan={7} style={{ background: 'var(--bg-card-subtle)', padding: '10px 14px' }}>
                                <div className="visit-log-chips">
                                  {qVisits.map((v, i) => (
                                    <span key={v.id} className="visit-chip">
                                      Lần #{v.visitNumber} (phiên {i + 1}):{' '}
                                      {formatTimestampLocal(v.enteredAt).slice(11)} →{' '}
                                      {v.exitedAt ? formatTimestampLocal(v.exitedAt).slice(11) : 'Đang mở'}{' '}
                                      <strong>({Math.round(v.durationMs / 1000)}s)</strong>
                                    </span>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 7.5 Bốn Biểu đồ Phân tích Dữ liệu Thật */}
          {attemptDetail && (
            <div className="time-charts-grid">
              {/* Chart 1: Biểu đồ cột thời gian từng câu */}
              <div className="card-panel spatial-card">
                <div className="panel-header">
                  <BarChart3 size={18} color="var(--accent)" />
                  <h3>1. Thời gian làm từng câu hỏi (giây)</h3>
                </div>
                <p className="panel-sub" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Info size={13} /> Lưu ý sư phạm: Thời gian làm lâu không mặc định đồng nghĩa trả lời sai.
                </p>
                {viewedChartRecords.length === 0 ? (
                  <p className="admin-desc">Chưa có câu hỏi nào phát sinh thời gian xem.</p>
                ) : (
                  <div className="svg-chart-scroll">
                    <svg
                      viewBox={`0 0 ${Math.max(420, viewedChartRecords.length * 36)} 200`}
                      width="100%"
                      height="200"
                      role="img"
                      aria-label="Biểu đồ cột thời gian từng câu hỏi"
                    >
                      {viewedChartRecords.map((rec, i) => {
                        const sec = Math.round(rec.totalTimeMs / 1000);
                        const barH = Math.max(4, Math.round((sec / maxBarSec) * 140));
                        const x = 18 + i * 34;
                        const y = 165 - barH;
                        const color =
                          sec <= thresholds.fastMaxSeconds
                            ? '#10B981'
                            : sec <= thresholds.mediumMaxSeconds
                            ? '#38BDF8'
                            : '#F59E0B';
                        return (
                          <g key={rec.id}>
                            <rect x={x} y={y} width={22} height={barH} rx={4} fill={color} opacity={0.9}>
                              <title>{`Câu ${rec.questionNumber}: ${sec} giây (${rec.visitCount} lần truy cập)`}</title>
                            </rect>
                            <text x={x + 11} y={y - 5} textAnchor="middle" fontSize="9.5" fill="currentColor">
                              {sec}s
                            </text>
                            <text x={x + 11} y={182} textAnchor="middle" fontSize="9.5" fill="currentColor" opacity={0.75}>
                              C{rec.questionNumber}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                )}
              </div>

              {/* Chart 2: Biểu đồ đường tiến trình làm bài */}
              <div className="card-panel spatial-card">
                <div className="panel-header">
                  <LineChartIcon size={18} color="#10B981" />
                  <h3>2. Tiến trình làm bài theo thời gian tích lũy</h3>
                </div>
                <p className="panel-sub">Biểu diễn tổng thời gian câu hỏi tích lũy theo trình tự các lượt xem câu.</p>
                {progressLinePoints.length === 0 ? (
                  <p className="admin-desc">Chưa có chuỗi sự kiện truy cập câu hỏi.</p>
                ) : (
                  <div className="svg-chart-scroll">
                    <svg
                      viewBox="0 0 460 200"
                      width="100%"
                      height="200"
                      role="img"
                      aria-label="Biểu đồ đường tiến trình làm bài"
                    >
                      <line x1="36" y1="20" x2="36" y2="165" stroke="currentColor" opacity="0.2" />
                      <line x1="36" y1="165" x2="440" y2="165" stroke="currentColor" opacity="0.2" />
                      {(() => {
                        const pts = progressLinePoints.map((p, idx) => {
                          const x =
                            progressLinePoints.length === 1
                              ? 230
                              : 45 + (idx / (progressLinePoints.length - 1)) * 385;
                          const y = 165 - (p.cumSec / maxCumSec) * 135;
                          return { ...p, x, y };
                        });
                        const polyPoints = pts.map(p => `${p.x},${p.y}`).join(' ');
                        return (
                          <>
                            <polyline
                              fill="none"
                              stroke="#38BDF8"
                              strokeWidth="2.5"
                              points={polyPoints}
                            />
                            {pts.map(p => (
                              <g key={`${p.idx}-${p.label}`}>
                                <circle cx={p.x} cy={p.y} r="4" fill="#10B981">
                                  <title>{`Bước ${p.idx} (${p.label}, lần ${p.visitNum}): Tích lũy ${p.cumSec}s`}</title>
                                </circle>
                                <text x={p.x} y={182} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.75}>
                                  {p.label}
                                </text>
                              </g>
                            ))}
                          </>
                        );
                      })()}
                    </svg>
                  </div>
                )}
              </div>

              {/* Chart 3: Biểu đồ phân bố Nhanh / Trung bình / Chậm (có chỉnh ngưỡng) */}
              <div className="card-panel spatial-card">
                <div className="panel-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <PieChart size={18} color="#F59E0B" />
                    <h3 style={{ margin: 0 }}>3. Phân bố Nhóm Tốc độ Câu hỏi</h3>
                  </div>
                  <div className="threshold-inline-controls">
                    <SlidersHorizontal size={13} />
                    <label>
                      Nhanh ≤
                      <input
                        type="number"
                        min={5}
                        max={300}
                        value={thresholds.fastMaxSeconds}
                        onChange={e =>
                          setThresholds(prev => ({
                            ...prev,
                            fastMaxSeconds: Math.max(5, Number(e.target.value) || 30)
                          }))
                        }
                      />
                      s
                    </label>
                    <label>
                      TB ≤
                      <input
                        type="number"
                        min={thresholds.fastMaxSeconds + 5}
                        max={900}
                        value={thresholds.mediumMaxSeconds}
                        onChange={e =>
                          setThresholds(prev => ({
                            ...prev,
                            mediumMaxSeconds: Math.max(prev.fastMaxSeconds + 5, Number(e.target.value) || 90)
                          }))
                        }
                      />
                      s
                    </label>
                  </div>
                </div>
                <p className="panel-sub">
                  Nhanh (≤ {thresholds.fastMaxSeconds}s) • Trung bình ({thresholds.fastMaxSeconds + 1}s – {thresholds.mediumMaxSeconds}s) • Chậm (&gt; {thresholds.mediumMaxSeconds}s)
                </p>

                <div className="distribution-bars">
                  {[
                    { label: `Nhanh (≤ ${thresholds.fastMaxSeconds}s)`, count: distributionStats.fast, color: '#10B981' },
                    { label: `Trung bình (${thresholds.fastMaxSeconds + 1}–${thresholds.mediumMaxSeconds}s)`, count: distributionStats.medium, color: '#38BDF8' },
                    { label: `Chậm (> ${thresholds.mediumMaxSeconds}s)`, count: distributionStats.slow, color: '#F59E0B' }
                  ].map(bucket => {
                    const pct =
                      distributionStats.totalViewed > 0
                        ? Math.round((bucket.count / distributionStats.totalViewed) * 100)
                        : 0;
                    return (
                      <div key={bucket.label} className="dist-row">
                        <div className="dist-row-top">
                          <span>{bucket.label}</span>
                          <strong>{bucket.count} câu ({pct}%)</strong>
                        </div>
                        <div className="dist-track">
                          <div className="dist-fill" style={{ width: `${pct}%`, background: bucket.color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Chart 4: Biểu đồ so sánh giữa các sinh viên */}
              <div className="card-panel spatial-card">
                <div className="panel-header">
                  <Users size={18} color="#818CF8" />
                  <h3>4. So sánh Thời gian giữa các Sinh viên / Lượt thi</h3>
                </div>
                <p className="panel-sub">So sánh tổng thời gian làm bài và thời gian trung bình mỗi câu theo bộ lọc.</p>
                <div className="comparison-bars-list">
                  {comparisonSeries.map(item => {
                    const pct = Math.max(4, Math.round((item.totalElapsedSeconds / maxCompareSec) * 100));
                    return (
                      <div key={item.attemptId} className="dist-row">
                        <div className="dist-row-top">
                          <span>
                            <strong>{item.studentName}</strong> ({item.studentCode} • {item.examName})
                          </span>
                          <strong>
                            {formatDurationVietnamese(item.totalElapsedSeconds)} · TB {item.avgPerQuestionSec}s/câu
                          </strong>
                        </div>
                        <div className="dist-track">
                          <div
                            className="dist-fill"
                            style={{ width: `${pct}%`, background: 'linear-gradient(90deg, #6366F1, #38BDF8)' }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
