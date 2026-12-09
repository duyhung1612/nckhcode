// ============================================================================
// VIEW: ASSESSMENT VIEW (GIAO DIỆN LÀM BÀI ĐÁNH GIÁ TRẮC NGHIỆM)
// Thiết kế thích ứng theo ma trận Bloom (Bảng 4 trong đề cương)
// - Đồng hồ đếm ngược 60 phút dựa trên timestamp (deadline - now), chịu được F5
// - Âm thầm ghi nhận & cộng dồn thời gian từng câu cho Admin Dashboard
// - Sinh viên tuyệt đối chỉ thấy đồng hồ đếm ngược & trạng thái lưu đáp án
// ============================================================================
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Question, ExamAnswer, StudentProfile } from '../../models/types';
import { ExamController } from '../../controllers/ExamController';
import { GapDiagnosticController } from '../../controllers/GapDiagnosticController';
import { RoadmapEngineController } from '../../controllers/RoadmapEngineController';
import { StorageModel } from '../../models/storage';
import {
  DEFAULT_EXAM_DURATION_SECONDS,
  ExamTimeService
} from '../../services/timeTracking/examTimeService';
import {
  Clock,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Layers,
  Zap,
  Code,
  RotateCcw,
  CloudCheck
} from 'lucide-react';
import { animatePageEntrance } from '../../utils/motion';

interface AssessmentViewProps {
  student: StudentProfile;
  onExamCompleted: () => void;
}

export const AssessmentView: React.FC<AssessmentViewProps> = ({
  student,
  onExamCompleted
}) => {
  const [examSet, setExamSet] = useState<'A' | 'B' | string>(() =>
    ExamTimeService.getActiveExamSetForStudent(student.id)
  );
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<ExamAnswer[]>([]);
  const [timeLeft, setTimeLeft] = useState(DEFAULT_EXAM_DURATION_SECONDS);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved'>('idle');
  const [confirmModal, setConfirmModal] = useState<'submit' | 'fresh' | null>(null);
  const [submitError, setSubmitError] = useState<string>('');

  const questionCardRef = useRef<HTMLDivElement | null>(null);
  const deadlineRef = useRef<number>(Date.now() + DEFAULT_EXAM_DURATION_SECONDS * 1000);
  const attemptIdRef = useRef<string | null>(null);
  const answersRef = useRef<ExamAnswer[]>([]);
  const examSetRef = useRef<string>(examSet);
  const studentIdRef = useRef<string>(student.id);
  const submitLockRef = useRef<boolean>(false);
  const saveIndicatorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const customExams = StorageModel.getCustomExams();

  answersRef.current = answers;
  examSetRef.current = examSet;
  studentIdRef.current = student.id;

  const getExamDisplayName = useCallback(
    (targetExamSet: string) => {
      if (targetExamSet === 'A') return 'Đề A (Tiền kiểm)';
      if (targetExamSet === 'B') return 'Đề B (Hậu kiểm sinh đôi)';
      return customExams.find(e => e.id === targetExamSet)?.name || targetExamSet;
    },
    [customExams]
  );

  // Đồng bộ lại examSet đã lưu nếu đổi sang hồ sơ sinh viên khác
  useEffect(() => {
    const savedExam = ExamTimeService.getActiveExamSetForStudent(student.id);
    setExamSet(savedExam);
  }, [student.id]);

  const submitTimedSafely = useCallback(
    (params: {
      targetAttemptId: string;
      targetStudentId: string;
      targetExam: string;
      targetAnswers: ExamAnswer[];
      isPostTest: boolean;
      isAutoTimeout: boolean;
    }) => {
      const {
        targetAttemptId,
        targetStudentId,
        targetExam,
        targetAnswers,
        isPostTest,
        isAutoTimeout
      } = params;

      if (typeof ExamController.submitTimedAttempt === 'function') {
        return ExamController.submitTimedAttempt({
          attemptId: targetAttemptId,
          studentId: targetStudentId,
          examSet: targetExam,
          answers: targetAnswers,
          isPostTest,
          isAutoTimeout
        });
      }

      // Fallback an toàn nếu Vite HMR chưa nạp lại class ExamController trong tab đang mở
      const finalized = ExamTimeService.finalizeAttempt(targetAttemptId, {
        nowMs: Date.now(),
        isAutoTimeout
      });
      if (finalized.alreadyFinalized) {
        return { alreadySubmitted: true };
      }
      const effectiveAnswers = finalized.attempt?.answers || targetAnswers;
      const report = ExamController.submitExam(targetStudentId, targetExam, effectiveAnswers, isPostTest);
      ExamTimeService.attachScoreToFinalizedAttempt(targetAttemptId, report.totalScore);
      return { alreadySubmitted: false, report };
    },
    []
  );

  // Nộp bài tự động khi hết 60 phút (chỉ xử lý đúng 1 lần duy nhất)
  const executeAutoTimeoutSubmit = useCallback(
    (targetAttemptId: string, targetAnswers: ExamAnswer[], targetExam: string) => {
      if (submitLockRef.current) return;
      submitLockRef.current = true;
      try {
        submitTimedSafely({
          targetAttemptId,
          targetStudentId: studentIdRef.current,
          targetExam,
          targetAnswers,
          isPostTest: false,
          isAutoTimeout: true
        });
        onExamCompleted();
      } catch (err) {
        submitLockRef.current = false;
        setSubmitError(err instanceof Error ? err.message : 'Có lỗi xảy ra khi tự động nộp bài.');
      }
    },
    [onExamCompleted, submitTimedSafely]
  );

  // Khởi tạo hoặc khôi phục lượt thi đang diễn ra khi vào trang / F5 / đổi đề / đổi sinh viên
  useEffect(() => {
    submitLockRef.current = false;
    setConfirmModal(null);
    setSubmitError('');
    const qList = ExamController.getQuestionsForExam(examSet);
    setQuestions(qList);

    const session = ExamTimeService.startOrResumeAttempt({
      student,
      examId: examSet,
      examName: getExamDisplayName(examSet),
      questions: qList,
      durationSeconds: DEFAULT_EXAM_DURATION_SECONDS,
      isVisible: typeof document !== 'undefined' ? !document.hidden : true
    });

    // Nếu hết 60 phút trong lúc trình duyệt đóng -> tự động chốt & nộp 1 lần
    if (session.wasAutoSubmittedOnRestore) {
      if (!submitLockRef.current) {
        submitLockRef.current = true;
        const report = ExamController.submitExam(student.id, session.examId, session.answers, false);
        ExamTimeService.attachScoreToFinalizedAttempt(session.attemptId, report.totalScore);
        onExamCompleted();
      }
      return;
    }

    attemptIdRef.current = session.attemptId;
    deadlineRef.current = session.deadline;
    setAttemptId(session.attemptId);
    setCurrentIndex(session.lastQuestionIndex);
    setAnswers(session.answers);
    setTimeLeft(ExamTimeService.computeRemainingSeconds(session.deadline));
    setSaveStatus('saved');

    return () => {
      if (attemptIdRef.current) {
        ExamTimeService.pauseAttemptCursor(attemptIdRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [student.id, examSet]);

  // Duy trì ĐÚNG MỘT interval để đồng bộ UI đồng hồ (tính từ timestamp) & autosave mỗi 2 giây
  useEffect(() => {
    if (!attemptId) return;
    let tickCount = 0;

    const timer = setInterval(() => {
      const nowMs = Date.now();
      const remaining = ExamTimeService.computeRemainingSeconds(deadlineRef.current, nowMs);
      setTimeLeft(remaining);

      if (remaining <= 0) {
        clearInterval(timer);
        executeAutoTimeoutSubmit(attemptId, answersRef.current, examSetRef.current);
        return;
      }

      tickCount += 1;
      if (tickCount % 2 === 0) {
        const res = ExamTimeService.checkpointFlush(attemptId, nowMs);
        if (res.expired) {
          clearInterval(timer);
          executeAutoTimeoutSubmit(attemptId, answersRef.current, examSetRef.current);
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [attemptId, executeAutoTimeoutSubmit]);

  // Xử lý visibilitychange, pagehide, beforeunload để không mất thời gian câu hỏi & không cộng khi tab ẩn
  useEffect(() => {
    if (!attemptId) return;

    const onVisibilityChange = () => {
      const visible = !document.hidden;
      const nowMs = Date.now();
      const res = ExamTimeService.handleVisibilityChange(attemptId, visible, nowMs);
      setTimeLeft(ExamTimeService.computeRemainingSeconds(deadlineRef.current, nowMs));
      if (res.expired) {
        executeAutoTimeoutSubmit(attemptId, answersRef.current, examSetRef.current);
      }
    };

    const onPageExitFlush = () => {
      ExamTimeService.checkpointFlush(attemptId, Date.now());
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageExitFlush);
    window.addEventListener('beforeunload', onPageExitFlush);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageExitFlush);
      window.removeEventListener('beforeunload', onPageExitFlush);
    };
  }, [attemptId, executeAutoTimeoutSubmit]);

  // Smooth animate on changing question
  useEffect(() => {
    if (questionCardRef.current) {
      animatePageEntrance(questionCardRef.current);
    }
  }, [currentIndex]);

  useEffect(() => {
    return () => {
      if (saveIndicatorTimerRef.current) {
        clearTimeout(saveIndicatorTimerRef.current);
      }
    };
  }, []);

  const formatTime = (seconds: number) => {
    const safe = Math.max(0, seconds);
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const currentQ = questions[currentIndex];
  const currentAnswer = answers.find(a => a.questionId === currentQ?.id)?.selectedOption;

  // Chuyển câu hỏi (chốt câu cũ, mở & cộng dồn câu mới)
  const handleNavigateQuestion = (targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= questions.length || targetIndex === currentIndex) return;
    const nextQ = questions[targetIndex];
    if (attemptId && nextQ) {
      ExamTimeService.enterQuestion({
        attemptId,
        question: nextQ,
        questionIndex: targetIndex,
        isVisible: typeof document !== 'undefined' ? !document.hidden : true
      });
    }
    setCurrentIndex(targetIndex);
  };

  // Đổi bộ đề (tạm dừng cursor đề cũ, mở/khôi phục đề mới)
  const handleSwitchExamSet = (nextExam: string) => {
    if (nextExam === examSet) return;
    ExamTimeService.setActiveExamSetForStudent(student.id, nextExam);
    setExamSet(nextExam);
  };

  // Chủ động mở hộp thoại xác nhận lượt thi mới (không dùng window.confirm tránh bị trình duyệt chặn)
  const handleStartFreshAttempt = () => {
    setConfirmModal('fresh');
  };

  const confirmStartFreshAttempt = () => {
    setConfirmModal(null);
    if (attemptId) {
      ExamTimeService.pauseAttemptCursor(attemptId);
    }
    submitLockRef.current = false;
    setSubmitError('');
    const qList = ExamController.getQuestionsForExam(examSet);
    const session = ExamTimeService.startOrResumeAttempt({
      student,
      examId: examSet,
      examName: getExamDisplayName(examSet),
      questions: qList,
      durationSeconds: DEFAULT_EXAM_DURATION_SECONDS,
      isVisible: typeof document !== 'undefined' ? !document.hidden : true,
      forceNewAttempt: true
    });
    attemptIdRef.current = session.attemptId;
    deadlineRef.current = session.deadline;
    setAttemptId(session.attemptId);
    setQuestions(qList);
    setCurrentIndex(0);
    setAnswers(session.answers);
    setTimeLeft(ExamTimeService.computeRemainingSeconds(session.deadline));
  };

  const handleSelectOption = (key: 'A' | 'B' | 'C' | 'D') => {
    if (!currentQ) return;
    if (attemptId) {
      const updated = ExamTimeService.recordAnswer({
        attemptId,
        questionId: currentQ.id,
        selectedOption: key
      });
      setAnswers(updated);
    } else {
      setAnswers(prev =>
        prev.map(a =>
          a.questionId === currentQ.id ? { ...a, selectedOption: key } : a
        )
      );
    }
    setSaveStatus('saved');
    if (saveIndicatorTimerRef.current) {
      clearTimeout(saveIndicatorTimerRef.current);
    }
    saveIndicatorTimerRef.current = setTimeout(() => {
      setSaveStatus('idle');
    }, 1800);
  };

  // Mở modal xác nhận nộp bài trong trang (tránh window.confirm bị chặn ở embedded browser / iframe)
  const handleSubmit = () => {
    if (submitLockRef.current) return;
    setSubmitError('');
    setConfirmModal('submit');
  };

  // Thực thi nộp bài (chốt thời gian & chấm điểm đúng 1 lần)
  const handleConfirmSubmit = (isPostTest = false) => {
    if (submitLockRef.current) return;
    submitLockRef.current = true;
    setConfirmModal(null);
    setSubmitError('');

    try {
      if (attemptId) {
        const res = submitTimedSafely({
          targetAttemptId: attemptId,
          targetStudentId: student.id,
          targetExam: examSet,
          targetAnswers: answersRef.current,
          isPostTest,
          isAutoTimeout: false
        });
        if (res.alreadySubmitted) {
          // Đảm bảo vẫn chấm & chuyển sang Báo cáo Chẩn đoán nếu lượt thi vừa được chốt trước đó
          ExamController.submitExam(student.id, examSet, answersRef.current, isPostTest);
        }
        onExamCompleted();
      } else {
        ExamController.submitExam(student.id, examSet, answersRef.current, isPostTest);
        onExamCompleted();
      }
    } catch (err) {
      submitLockRef.current = false;
      setSubmitError(
        err instanceof Error ? `Không thể nộp bài: ${err.message}` : 'Không thể nộp bài. Vui lòng thử lại.'
      );
    }
  };

  // Tính năng giả lập nhanh theo Hồ sơ nghiên cứu (Bảng 6)
  const handleQuickLoadProfile = (profileType: 'A' | 'B') => {
    const targetScores = profileType === 'A'
      ? { G1: 80, G2: 40, G3: 35, G4: 45, G5: 75, G6: 50 } // Hồ sơ A hổng JS/React
      : { G1: 55, G2: 78, G3: 72, G4: 68, G5: 30, G6: 42 }; // Hồ sơ B hổng Git/Debug

    const simulatedSkillScores = GapDiagnosticController.createFromPresetScores(targetScores);
    const roadmap = RoadmapEngineController.generateRoadmap(simulatedSkillScores, student.availableHoursPerDay || 2.0);
    const totalRecommendedHours = roadmap.reduce((acc, step) => acc + step.estimatedHours, 0);

    const weightedTotal = Math.round(
      simulatedSkillScores.reduce((acc, s) => acc + s.currentScore * s.weight, 0)
    );

    const now = new Date();
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const report = {
      studentId: student.id,
      studentCode: student.code,
      examSet,
      completedAt: dateStr,
      totalScore: weightedTotal,
      overallRating: 'Cần bổ sung một số kỹ năng' as const,
      skillScores: simulatedSkillScores,
      roadmap,
      totalRecommendedHours
    };

    const updatedStudent: StudentProfile = {
      ...student,
      preTestReport: report
    };
    StorageModel.updateStudent(updatedStudent);
    alert(`Đã nạp thành công dữ liệu mẫu ${profileType === 'A' ? 'Hồ sơ A (Hổng JS/React)' : 'Hồ sơ B (Hổng Git/Debug)'}! Chuyển sang Báo cáo chẩn đoán.`);
    onExamCompleted();
  };

  const answeredCount = answers.filter(a => a.selectedOption !== null).length;
  const progressPercent = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;

  if (!currentQ) return <div className="loading-box">Đang tải ngân hàng đề...</div>;

  return (
    <div className="assessment-container">
      {submitError && (
        <div className="admin-auth-error" role="alert">
          {submitError}
        </div>
      )}

      {/* Top Header Controls */}
      <div className="assessment-header-card spatial-card">
        <div className="exam-info">
          <div className="badge-pill exam-badge">
            <Layers size={13} /> Bộ đề:{' '}
            {examSet === 'A' || examSet === 'B'
              ? `Đề ${examSet}`
              : (customExams.find(e => e.id === examSet)?.name || examSet)}{' '}
            ({questions.length} câu)
          </div>
          <div className="exam-selection-group">
            <label>Đổi đề:</label>
            <button
              type="button"
              className={`pill-btn ${examSet === 'A' ? 'active' : ''}`}
              onClick={() => handleSwitchExamSet('A')}
            >
              Đề A (Tiền kiểm)
            </button>
            <button
              type="button"
              className={`pill-btn ${examSet === 'B' ? 'active' : ''}`}
              onClick={() => handleSwitchExamSet('B')}
            >
              Đề B (Hậu kiểm sinh đôi)
            </button>
            {customExams.map(ex => (
              <button
                type="button"
                key={ex.id}
                className={`pill-btn ${examSet === ex.id ? 'active' : ''}`}
                onClick={() => handleSwitchExamSet(ex.id)}
              >
                {ex.name}
              </button>
            ))}
            <button
              type="button"
              className="pill-btn"
              onClick={handleStartFreshAttempt}
              title="Bắt đầu lượt thi mới 60 phút"
            >
              <RotateCcw size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              Lượt mới
            </button>
          </div>
        </div>

        {/* Đồng hồ đếm ngược 60 phút (chỉ hiển thị thời gian còn lại cho sinh viên) */}
        <div
          className={`timer-box ${timeLeft < 300 ? 'timer-urgent' : ''}`}
          title="Thời gian làm bài còn lại (mặc định 60 phút)"
        >
          <Clock size={18} className="timer-icon" />
          <span className="timer-text">{formatTime(timeLeft)}</span>
        </div>

        {/* Quick Simulation Buttons for Research Verification */}
        <div className="quick-sim-tools">
          <span className="sim-label">
            <Zap size={13} color="var(--accent)" /> Nạp nhanh dữ liệu NCKH:
          </span>
          <button
            type="button"
            className="sim-btn sim-btn-a"
            title="Sinh viên khá HTML/CSS nhưng hổng nặng JavaScript & React (Bảng 6)"
            onClick={() => handleQuickLoadProfile('A')}
          >
            Hồ sơ A (Hổng JS/React)
          </button>
          <button
            type="button"
            className="sim-btn sim-btn-b"
            title="Sinh viên code JS tốt nhưng hổng Git/DevTools & Debug (Bảng 6)"
            onClick={() => handleQuickLoadProfile('B')}
          >
            Hồ sơ B (Hổng Git/Debug)
          </button>
        </div>
      </div>

      <div className="assessment-workspace">
        {/* Main Question Area */}
        <div className="question-main-card spatial-card" ref={questionCardRef}>
          {/* Linear Exam Progress Line */}
          <div className="question-progress-track">
            <div
              className="question-progress-bar"
              style={{ width: `${((currentIndex + 1) / questions.length) * 100}%` }}
            ></div>
          </div>

          <div className="question-meta-bar">
            <span className="question-number-tag">
              Câu {currentIndex + 1} / {questions.length}
            </span>
            <span className="badge-pill bloom-badge">Mức Bloom: {currentQ.bloomLevel}</span>
            <span className="badge-pill diff-badge">Độ khó: {currentQ.difficulty}</span>
            <span className="badge-pill group-badge">Mã nhóm: {currentQ.skillGroupId}</span>
            <span
              className="badge-pill"
              style={{
                marginLeft: 'auto',
                background: 'var(--bg-card-subtle)',
                color: saveStatus === 'saved' ? 'var(--color-success-text)' : 'var(--text-muted)',
                border: '1px solid var(--border-subtle)'
              }}
            >
              <CloudCheck size={12} /> {saveStatus === 'saved' ? 'Đã lưu đáp án' : 'Tự động lưu'}
            </span>
          </div>

          <div className="question-content-box">
            <p className="question-text">{currentQ.content}</p>
            {currentQ.codeSnippet && (
              <div className="terminal-code-wrapper">
                <div className="terminal-topbar">
                  <div className="terminal-dots">
                    <span className="dot dot-red"></span>
                    <span className="dot dot-yellow"></span>
                    <span className="dot dot-green"></span>
                  </div>
                  <span className="terminal-title">
                    <Code size={12} /> snippet.js
                  </span>
                </div>
                <pre className="code-snippet-box">
                  <code>{currentQ.codeSnippet}</code>
                </pre>
              </div>
            )}
          </div>

          {/* Options */}
          <div className="options-list">
            {currentQ.options.map(opt => {
              const isSelected = currentAnswer === opt.key;
              return (
                <div
                  key={opt.key}
                  className={`option-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => handleSelectOption(opt.key)}
                >
                  <div className="option-key-circle">{opt.key}</div>
                  <div className="option-text">{opt.text}</div>
                </div>
              );
            })}
          </div>

          {/* Navigation Prev / Next */}
          <div className="question-action-bar">
            <button
              type="button"
              className="action-btn secondary-btn"
              disabled={currentIndex === 0}
              onClick={() => handleNavigateQuestion(currentIndex - 1)}
            >
              <ArrowLeft size={16} /> Câu trước
            </button>
            <div className="answered-stats">
              Đã trả lời: <strong>{answeredCount}</strong> / {questions.length} câu ({progressPercent}%)
            </div>
            {currentIndex < questions.length - 1 ? (
              <button
                type="button"
                className="action-btn primary-btn"
                onClick={() => handleNavigateQuestion(currentIndex + 1)}
              >
                Câu tiếp theo <ArrowRight size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="action-btn submit-btn"
                onClick={handleSubmit}
              >
                <CheckCircle2 size={16} /> Nộp bài đánh giá
              </button>
            )}
          </div>
        </div>

        {/* Question Matrix Navigator */}
        <div className="question-matrix-sidebar spatial-card">
          <h3 className="matrix-title">Ma trận {questions.length} câu hỏi</h3>
          <p className="matrix-sub">Nhấp vào ô số để chuyển nhanh tới câu hỏi</p>

          <div className="matrix-grid">
            {questions.map((q, idx) => {
              const isAnswered = answers.find(a => a.questionId === q.id)?.selectedOption !== null;
              const isCurrent = idx === currentIndex;
              return (
                <button
                  type="button"
                  key={q.id}
                  className={`matrix-node ${isCurrent ? 'current' : ''} ${isAnswered ? 'answered' : ''}`}
                  onClick={() => handleNavigateQuestion(idx)}
                  title={`Câu ${idx + 1}: ${isAnswered ? 'Đã làm' : 'Chưa làm'}`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>

          <div className="matrix-legend">
            <span className="legend-item">
              <span className="legend-dot answered"></span> Đã trả lời
            </span>
            <span className="legend-item">
              <span className="legend-dot current"></span> Đang xem
            </span>
            <span className="legend-item">
              <span className="legend-dot"></span> Chưa làm
            </span>
          </div>

          <button
            type="button"
            className="full-submit-btn"
            onClick={handleSubmit}
          >
            <CheckCircle2 size={18} /> Nộp bài &amp; Xem kết quả
          </button>
        </div>
      </div>

      {/* Hộp thoại xác nhận nộp bài / làm lượt mới (Portal trong trang, không phụ thuộc window.confirm) */}
      {confirmModal && typeof document !== 'undefined' && createPortal(
        <div className="admin-modal-overlay" role="dialog" aria-modal="true" aria-label="Xác nhận thao tác bài thi">
          <div className="admin-modal-card spatial-card">
            {confirmModal === 'submit' ? (
              <>
                <div className="admin-modal-header">
                  <div>
                    <h3>Xác nhận nộp bài đánh giá</h3>
                    <p>Hệ thống sẽ chấm điểm C(s), xác định lỗ hổng kỹ năng và tạo lộ trình học.</p>
                  </div>
                </div>
                <div className="admin-auth-hint" style={{ marginBottom: 14 }}>
                  <span>
                    Bộ đề: <strong>{getExamDisplayName(examSet)}</strong> • Đã trả lời:{' '}
                    <strong>{answeredCount} / {questions.length} câu</strong>
                    {answeredCount < questions.length
                      ? ` (Còn ${questions.length - answeredCount} câu chưa chọn đáp án).`
                      : ' (Đã hoàn thành toàn bộ câu hỏi).'}
                  </span>
                </div>
                <div className="admin-modal-actions">
                  <button
                    type="button"
                    className="secondary-action-btn"
                    onClick={() => setConfirmModal(null)}
                  >
                    Quay lại làm tiếp
                  </button>
                  <button
                    type="button"
                    className="primary-action-btn"
                    onClick={() => handleConfirmSubmit(false)}
                  >
                    <CheckCircle2 size={15} /> Xác nhận nộp bài
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="admin-modal-header">
                  <div>
                    <h3>Bắt đầu lượt thi mới (60 phút)</h3>
                    <p>Tạo phiên làm bài mới cho bộ đề {getExamDisplayName(examSet)}.</p>
                  </div>
                </div>
                <div className="admin-auth-hint" style={{ marginBottom: 14 }}>
                  <span>
                    Đáp án đang chọn ở lượt hiện tại sẽ được thay thế bằng lượt thi mới với đồng hồ 60:00.
                  </span>
                </div>
                <div className="admin-modal-actions">
                  <button
                    type="button"
                    className="secondary-action-btn"
                    onClick={() => setConfirmModal(null)}
                  >
                    Giữ lượt hiện tại
                  </button>
                  <button
                    type="button"
                    className="primary-action-btn"
                    onClick={confirmStartFreshAttempt}
                  >
                    <RotateCcw size={15} /> Bắt đầu lượt mới
                  </button>
                </div>
              </>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
