// ============================================================================
// VIEW COMPONENT: EXAM IMPORT MODAL (AZOTA-STYLE WORD / EXCEL IMPORTER)
// Upload, Validation, OOXML/Excel Parsing, Preview, Chỉnh sửa tay & Lưu an toàn
// ============================================================================
import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  Upload,
  FileText,
  FileSpreadsheet,
  Download,
  X,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Edit3,
  Trash2,
  ArrowUp,
  ArrowDown,
  Plus,
  Save,
  RotateCcw,
  Sparkles,
  Check,
  Loader2
} from 'lucide-react';
import {
  DestinationExamMode,
  ExamImportParseResult,
  ExamImportSaveResult,
  NormalizedImportedQuestion
} from '../../models/examImportTypes';
import { BloomLevel, Difficulty, ExamHeaderMetadata } from '../../models/types';
import { SEED_SKILL_GROUPS } from '../../models/seedSkills';
import { StorageModel } from '../../models/storage';
import { validateImportFile } from '../../services/import/fileValidation';
import { parseDocxExamFile } from '../../services/import/docxParser';
import { parseExcelExamFile } from '../../services/import/excelParser';
import {
  computeImportSummary,
  normalizeAndValidateQuestions
} from '../../services/import/questionNormalizer';
import {
  downloadExcelTemplate,
  downloadWordTemplate
} from '../../services/import/templateGenerator';
import { ExamMetadataFields } from './ExamMetadataFields';

interface ExamImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSaved: (destinationExamId: string) => void;
}

const DETECTION_BADGE_LABELS: Record<NormalizedImportedQuestion['detectionMethod'], string> = {
  asterisk: 'Nhận diện: Dấu *',
  bold: 'Nhận diện: In đậm',
  underline: 'Nhận diện: Gạch chân',
  column: 'Nhận diện: Cột đáp án',
  manual: 'Đã chọn thủ công',
  none: 'Chưa rõ đáp án',
  multiple: 'Nhiều đáp án được đánh dấu'
};

export const ExamImportModal: React.FC<ExamImportModalProps> = ({
  isOpen,
  onClose,
  onImportSaved
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseProgress, setParseProgress] = useState(0);
  const [cachedBuffer, setCachedBuffer] = useState<ArrayBuffer | null>(null);

  const [parseResult, setParseResult] = useState<ExamImportParseResult | null>(null);
  const [questions, setQuestions] = useState<NormalizedImportedQuestion[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [previewFilter, setPreviewFilter] = useState<'all' | 'issues'>('all');
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});

  const [destinationMode, setDestinationMode] = useState<DestinationExamMode>('NEW');
  const [customExamName, setCustomExamName] = useState<string>('');
  const [examMetadata, setExamMetadata] = useState<ExamHeaderMetadata>({
    examTitle: '',
    examCode: '',
    departmentName: '',
    educationLevel: '',
    examType: '',
    durationMinutes: 60
  });
  const [saveResult, setSaveResult] = useState<ExamImportSaveResult | null>(null);

  // Đóng modal bằng phím Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const getExistingTexts = () => {
    return StorageModel.getAllQuestions().map(q => q.content);
  };

  const summary = useMemo(() => computeImportSummary(questions), [questions]);

  const selectedQuestions = useMemo(
    () => questions.filter(q => q.selected),
    [questions]
  );

  const selectedValidQuestions = useMemo(
    () => selectedQuestions.filter(q => q.status !== 'error'),
    [selectedQuestions]
  );

  const selectedInvalidQuestions = useMemo(
    () => selectedQuestions.filter(q => q.status === 'error'),
    [selectedQuestions]
  );

  const visibleQuestions = useMemo(() => {
    if (previewFilter === 'issues') {
      return questions.filter(q => q.status !== 'valid');
    }
    return questions;
  }, [questions, previewFilter]);

  if (!isOpen) return null;

  const formatBytes = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleResetAll = () => {
    setIsParsing(false);
    setParseProgress(0);
    setCachedBuffer(null);
    setParseResult(null);
    setQuestions([]);
    setUploadError(null);
    setEditingIds({});
    setSaveResult(null);
    setPreviewFilter('all');
    setExamMetadata({
      examTitle: '',
      examCode: '',
      departmentName: '',
      educationLevel: '',
      examType: '',
      durationMinutes: 60
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const processFile = async (file: File) => {
    handleResetAll();
    setIsParsing(true);
    setParseProgress(20);

    const { validation, buffer } = await validateImportFile(file);
    if (!validation.valid || !buffer || !validation.format) {
      setIsParsing(false);
      setParseProgress(0);
      setUploadError(validation.error || 'File không hợp lệ.');
      return;
    }

    setCachedBuffer(buffer);
    setParseProgress(55);

    const baseExamTitle = validation.sanitizedFileName.replace(/\.(docx|xlsx|xls)$/i, '');
    const suggestedTitle = `Đề Import - ${baseExamTitle}`;
    setCustomExamName(suggestedTitle);
    setExamMetadata({
      examTitle: suggestedTitle,
      examCode: '',
      departmentName: '',
      educationLevel: '',
      examType: '',
      durationMinutes: 60
    });

    let result: ExamImportParseResult;
    const existingTexts = getExistingTexts();
    if (validation.format === 'docx') {
      result = await parseDocxExamFile(
        buffer,
        validation.sanitizedFileName,
        validation.fileSize,
        existingTexts
      );
    } else {
      result = parseExcelExamFile(
        buffer,
        validation.sanitizedFileName,
        validation.fileSize,
        validation.format,
        undefined,
        existingTexts
      );
    }

    setParseProgress(100);
    setIsParsing(false);
    setParseResult(result);

    if (!result.success) {
      setUploadError(result.globalErrors[0] || 'Không thể phân tích file đã chọn.');
      setQuestions([]);
    } else {
      setQuestions(result.questions);
    }
  };

  const handleSheetChange = (sheetName: string) => {
    if (!cachedBuffer || !parseResult || parseResult.format === 'docx') return;
    setUploadError(null);
    const updated = parseExcelExamFile(
      cachedBuffer,
      parseResult.fileName,
      parseResult.fileSize,
      parseResult.format,
      sheetName,
      getExistingTexts()
    );
    setParseResult(updated);
    if (!updated.success) {
      setUploadError(updated.globalErrors[0] || 'Trang tính không hợp lệ.');
      setQuestions([]);
    } else {
      setQuestions(updated.questions);
    }
  };

  const revalidateList = (nextList: NormalizedImportedQuestion[]) => {
    const sourceType = parseResult?.format === 'docx' ? 'word' : 'excel';
    setQuestions(normalizeAndValidateQuestions(nextList, getExistingTexts(), sourceType));
  };

  const updateQuestionById = (
    tempId: string,
    updater: (prev: NormalizedImportedQuestion) => NormalizedImportedQuestion
  ) => {
    const nextList = questions.map(q => (q.tempId === tempId ? updater(q) : q));
    revalidateList(nextList);
  };

  const handleSelectCorrectAnswer = (tempId: string, label: string) => {
    updateQuestionById(tempId, q => ({
      ...q,
      correctAnswer: label,
      detectionMethod: 'manual',
      detectedCorrectCandidates: [label]
    }));
  };

  const handleDeleteQuestion = (tempId: string) => {
    const nextList = questions.filter(q => q.tempId !== tempId);
    revalidateList(nextList);
  };

  const handleMoveQuestion = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= questions.length) return;
    const copy = [...questions];
    const temp = copy[index];
    copy[index] = copy[targetIdx];
    copy[targetIdx] = temp;
    revalidateList(copy);
  };

  const handleAddMissingOption = (tempId: string) => {
    updateQuestionById(tempId, q => {
      const standardLabels = ['A', 'B', 'C', 'D'];
      const nextMissing = standardLabels.find(
        lbl => !q.options.some(o => o.label === lbl)
      );
      if (!nextMissing) return q;
      const nextOpts = [...q.options, { label: nextMissing, text: '' }].sort((a, b) =>
        a.label.localeCompare(b.label)
      );
      return { ...q, options: nextOpts };
    });
  };

  const handleRemoveOption = (tempId: string, labelToRemove: string) => {
    updateQuestionById(tempId, q => ({
      ...q,
      options: q.options.filter(o => o.label !== labelToRemove),
      correctAnswer: q.correctAnswer === labelToRemove ? '' : q.correctAnswer
    }));
  };

  const handleToggleAllSelected = (checked: boolean) => {
    setQuestions(prev => prev.map(q => ({ ...q, selected: checked })));
  };

  const handleUnselectErrorQuestions = () => {
    setQuestions(prev =>
      prev.map(q => (q.status === 'error' ? { ...q, selected: false } : q))
    );
  };

  const handleSaveToSystem = () => {
    if (!parseResult) return;
    if (selectedQuestions.length === 0) {
      alert('Vui lòng chọn ít nhất 1 câu hỏi để lưu vào hệ thống.');
      return;
    }
    if (selectedInvalidQuestions.length > 0) {
      alert(
        `Hiện vẫn còn ${selectedInvalidQuestions.length} câu hỏi được chọn đang bị lỗi đỏ. Vui lòng sửa lỗi hoặc bỏ chọn các câu đó trước khi lưu để đảm bảo toàn vẹn dữ liệu.`
      );
      return;
    }
    if (
      destinationMode === 'NEW' &&
      (!examMetadata.examTitle.trim() ||
        !examMetadata.examCode.trim() ||
        !examMetadata.departmentName.trim() ||
        !examMetadata.educationLevel.trim() ||
        !examMetadata.examType.trim() ||
        !Number.isInteger(examMetadata.durationMinutes) ||
        examMetadata.durationMinutes < 1 ||
        examMetadata.durationMinutes > 600)
    ) {
      setUploadError('Vui lòng hoàn tất thông tin đầu đề và thời lượng (1–600 phút) trước khi lưu đề.');
      return;
    }

    const outcome = StorageModel.bulkImportQuestionsAtomic(selectedQuestions, {
      destinationMode,
      customExamName:
        destinationMode === 'NEW'
          ? examMetadata.examTitle.trim() || customExamName.trim() || `Đề Import (${parseResult.fileName})`
          : undefined,
      sourceFileName: parseResult.fileName,
      examMetadata: destinationMode === 'NEW' ? examMetadata : undefined
    });

    setSaveResult(outcome.result);
    if (outcome.result.success) {
      onImportSaved(outcome.result.destinationExamId);
    }
  };

  return (
    <div
      className="twin-modal-overlay import-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Import Đề Thi từ Word hoặc Excel"
    >
      <div
        className="twin-modal-card import-modal-card spatial-card"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="import-modal-header">
          <div className="import-header-title-wrap">
            <div className="import-header-icon">
              <Upload size={20} color="#ffffff" />
            </div>
            <div>
              <div className="badge-pill admin-badge" style={{ marginBottom: '4px' }}>
                <Sparkles size={11} /> CHUẨN AZOTA WORD / EXCEL IMPORTER
              </div>
              <h3>Import Đề Thi (Word / Excel)</h3>
            </div>
          </div>

          <button
            type="button"
            className="pill-btn import-close-btn"
            onClick={onClose}
            aria-label="Đóng cửa sổ import"
          >
            <X size={16} /> Đóng
          </button>
        </div>

        {/* Body */}
        <div className="import-modal-body">
          {/* Thanh tải Template mẫu thật */}
          <div className="import-template-bar">
            <div className="import-template-info">
              <strong>Tải file mẫu chuẩn cấu trúc hệ thống:</strong>
              <span>File mẫu có sẵn hướng dẫn và ví dụ để bạn điền câu hỏi nhanh chóng.</span>
            </div>
            <div className="import-template-actions">
              <button
                type="button"
                className="secondary-action-btn"
                onClick={() => {
                  void downloadWordTemplate();
                }}
              >
                <FileText size={14} color="#38bdf8" />
                <Download size={13} /> Tải mẫu Word (.docx)
              </button>
              <button
                type="button"
                className="secondary-action-btn"
                onClick={downloadExcelTemplate}
              >
                <FileSpreadsheet size={14} color="#10b981" />
                <Download size={13} /> Tải mẫu Excel (.xlsx)
              </button>
            </div>
          </div>

          {/* Kết quả sau khi lưu thành công / thất bại */}
          {saveResult && (
            <div
              className={`import-save-report ${saveResult.success ? 'is-success' : 'is-error'}`}
            >
              <div className="save-report-head">
                {saveResult.success ? (
                  <CheckCircle2 size={22} color="var(--color-success)" />
                ) : (
                  <XCircle size={22} color="var(--color-danger)" />
                )}
                <div>
                  <h4>
                    {saveResult.success
                      ? 'Đã lưu bộ câu hỏi vào hệ thống thành công!'
                      : 'Không thể hoàn tất thao tác lưu vào hệ thống'}
                  </h4>
                  <p>
                    Đề thi đích: <strong>{saveResult.destinationExamLabel}</strong> • Thành công:{' '}
                    <strong>{saveResult.savedCount} câu</strong> • Thất bại:{' '}
                    <strong>{saveResult.failedCount} câu</strong>
                  </p>
                </div>
              </div>

              {saveResult.errorMessage && (
                <p className="save-report-err-msg">{saveResult.errorMessage}</p>
              )}

              {saveResult.failedRecords.length > 0 && (
                <ul className="save-failed-list">
                  {saveResult.failedRecords.map(rec => (
                    <li key={rec.tempId}>
                      <strong>Câu #{rec.order}</strong> ({rec.questionPreview}): {rec.reason}
                    </li>
                  ))}
                </ul>
              )}

              {saveResult.success && (
                <div className="save-report-actions">
                  <button
                    type="button"
                    className="primary-action-btn"
                    onClick={onClose}
                  >
                    <Check size={15} /> Đóng &amp; Xem trong Ngân hàng câu hỏi
                  </button>
                  <button
                    type="button"
                    className="secondary-action-btn"
                    onClick={handleResetAll}
                  >
                    <RotateCcw size={14} /> Import file khác
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Vùng Upload Drag & Drop */}
          {!saveResult?.success && (
            <div
              className={`import-dropzone ${isDragging ? 'dragging' : ''} ${parseResult ? 'compact' : ''}`}
              onDragOver={e => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={e => {
                e.preventDefault();
                setIsDragging(false);
                const droppedFile = e.dataTransfer.files?.[0];
                if (droppedFile) void processFile(droppedFile);
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".docx,.xlsx,.xls"
                style={{ display: 'none' }}
                onChange={e => {
                  const chosen = e.target.files?.[0];
                  if (chosen) void processFile(chosen);
                }}
              />

              {isParsing ? (
                <div className="import-progress-box">
                  <Loader2 size={28} className="spin-animation" color="var(--accent)" />
                  <p>Đang đọc và phân tích cấu trúc đề thi ({parseProgress}%)...</p>
                  <div className="import-progress-track">
                    <div
                      className="import-progress-fill"
                      style={{ width: `${parseProgress}%` }}
                    />
                  </div>
                </div>
              ) : parseResult ? (
                <div className="import-file-meta-bar">
                  <div className="file-meta-left">
                    {parseResult.format === 'docx' ? (
                      <FileText size={22} color="#38bdf8" />
                    ) : (
                      <FileSpreadsheet size={22} color="#10b981" />
                    )}
                    <div>
                      <div className="file-meta-name">{parseResult.fileName}</div>
                      <div className="file-meta-sub">
                        <span className="file-format-badge">{parseResult.format.toUpperCase()}</span>
                        <span>{formatBytes(parseResult.fileSize)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Bộ chọn Worksheet nếu file Excel có nhiều sheet */}
                  {parseResult.sheets && parseResult.sheets.length > 1 && (
                    <div className="worksheet-picker">
                      <label htmlFor="excel-sheet-select">Trang tính (Sheet):</label>
                      <select
                        id="excel-sheet-select"
                        value={parseResult.selectedSheetName || ''}
                        onChange={e => handleSheetChange(e.target.value)}
                      >
                        {parseResult.sheets.map(sh => (
                          <option key={sh.name} value={sh.name}>
                            {sh.name} ({sh.hasValidHeader ? 'Có cột đề thi' : 'Không hợp lệ'} • {sh.rowCount} dòng)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="file-meta-actions">
                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} /> Đổi file
                    </button>
                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={handleResetAll}
                    >
                      <RotateCcw size={13} /> Hủy / Làm mới
                    </button>
                  </div>
                </div>
              ) : (
                <div className="dropzone-empty-content">
                  <div className="dropzone-icon-circle">
                    <Upload size={26} color="var(--accent)" />
                  </div>
                  <h4>Kéo thả file đề thi vào đây hoặc nhấp để chọn tệp</h4>
                  <p>
                    Hỗ trợ <strong>Word (.docx)</strong> (nhận diện <code>*A.</code>, <strong>In đậm</strong>, <u>Gạch chân</u>) và{' '}
                    <strong>Excel (.xlsx, .xls)</strong>. Tối đa 10 MB.
                  </p>
                  <button
                    type="button"
                    className="primary-action-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={15} /> Chọn file từ máy tính
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Thông báo lỗi cấp file */}
          {uploadError && (
            <div className="import-global-alert error">
              <XCircle size={18} />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Cảnh báo chung của file */}
          {parseResult?.globalWarnings && parseResult.globalWarnings.length > 0 && (
            <div className="import-global-alert warning">
              <AlertTriangle size={18} />
              <div>
                {parseResult.globalWarnings.map((w, i) => (
                  <div key={i}>{w}</div>
                ))}
              </div>
            </div>
          )}

          {/* Phần Preview & Chỉnh sửa khi đã có câu hỏi trích xuất */}
          {questions.length > 0 && !saveResult?.success && (
            <>
              {/* Thống kê tổng hợp */}
              <div className="import-summary-grid">
                <div className="import-stat-pill total">
                  <span>Tổng câu trích xuất</span>
                  <strong>{summary.total}</strong>
                </div>
                <div className="import-stat-pill green">
                  <span>Hợp lệ (Xanh)</span>
                  <strong>{summary.valid}</strong>
                </div>
                <div className="import-stat-pill yellow">
                  <span>Cảnh báo (Vàng)</span>
                  <strong>{summary.warning}</strong>
                </div>
                <div className="import-stat-pill red">
                  <span>Lỗi / Thiếu thông tin (Đỏ)</span>
                  <strong>{summary.error}</strong>
                </div>
                <div className="import-stat-pill muted">
                  <span>Thiếu đáp án đúng</span>
                  <strong>{summary.missingAnswer}</strong>
                </div>
                <div className="import-stat-pill muted">
                  <span>Đáp án mơ hồ (&ge;2)</span>
                  <strong>{summary.ambiguousAnswer}</strong>
                </div>
              </div>

              {/* Thanh công cụ lọc & cấu hình đề đích */}
              <div className="import-preview-toolbar">
                <div className="preview-filter-controls">
                  <label className="select-all-checkbox">
                    <input
                      type="checkbox"
                      checked={questions.length > 0 && summary.selectedCount === questions.length}
                      onChange={e => handleToggleAllSelected(e.target.checked)}
                    />
                    <span>Chọn tất cả ({summary.selectedCount}/{questions.length})</span>
                  </label>

                  <div className="preview-filter-pills">
                    <button
                      type="button"
                      className={`pill-btn ${previewFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setPreviewFilter('all')}
                    >
                      Tất cả ({summary.total})
                    </button>
                    <button
                      type="button"
                      className={`pill-btn ${previewFilter === 'issues' ? 'active' : ''}`}
                      onClick={() => setPreviewFilter('issues')}
                    >
                      Cần kiểm tra ({summary.warning + summary.error})
                    </button>
                  </div>

                  {selectedInvalidQuestions.length > 0 && (
                    <button
                      type="button"
                      className="secondary-action-btn"
                      onClick={handleUnselectErrorQuestions}
                    >
                      Bỏ chọn {selectedInvalidQuestions.length} câu lỗi
                    </button>
                  )}
                </div>

                {/* Cấu hình Đề thi đích */}
                <div className="destination-exam-box">
                  <label htmlFor="dest-exam-mode">Đề thi đích:</label>
                  <select
                    id="dest-exam-mode"
                    value={destinationMode}
                    onChange={e => setDestinationMode(e.target.value as DestinationExamMode)}
                  >
                    <option value="NEW">Tạo Đề thi mới</option>
                    <option value="A">Thêm vào Đề A (Tiền kiểm)</option>
                    <option value="B">Thêm vào Đề B (Hậu kiểm)</option>
                  </select>
                  {destinationMode === 'NEW' && (
                    <>
                      <p className="admin-desc">
                        Hoàn tất thông tin đầu đề để sinh viên có thể chọn đề này. Không có dữ liệu chính thức sẽ không được tự điền.
                      </p>
                      <ExamMetadataFields
                        metadata={examMetadata}
                        idPrefix="new-import-exam"
                        onChange={nextMetadata => {
                          setExamMetadata(nextMetadata);
                          setCustomExamName(nextMetadata.examTitle);
                          setUploadError(null);
                        }}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Danh sách câu hỏi Preview + Chỉnh sửa tay */}
              <div className="import-questions-list">
                {visibleQuestions.map((q) => {
                  const actualIndex = questions.findIndex(item => item.tempId === q.tempId);
                  const isEditing = !!editingIds[q.tempId];
                  const canAddMoreOptions =
                    q.options.length < 4 &&
                    ['A', 'B', 'C', 'D'].some(lbl => !q.options.some(o => o.label === lbl));

                  return (
                    <div
                      key={q.tempId}
                      className={`import-question-card status-${q.status} ${!q.selected ? 'is-unselected' : ''}`}
                    >
                      {/* Top Meta Bar */}
                      <div className="iq-top-row">
                        <div className="iq-left-meta">
                          <input
                            type="checkbox"
                            checked={q.selected}
                            onChange={e =>
                              updateQuestionById(q.tempId, prev => ({
                                ...prev,
                                selected: e.target.checked
                              }))
                            }
                            aria-label={`Chọn câu ${q.sourceOrder}`}
                          />
                          <span className="iq-order-badge">Câu #{q.sourceOrder}</span>
                          {q.displayNumber && (
                            <span className="iq-source-tag">{q.displayNumber}</span>
                          )}
                          <span className={`iq-status-badge status-${q.status}`}>
                            {q.status === 'valid' && (
                              <>
                                <CheckCircle2 size={12} /> Hợp lệ
                              </>
                            )}
                            {q.status === 'warning' && (
                              <>
                                <AlertTriangle size={12} /> Cần kiểm tra
                              </>
                            )}
                            {q.status === 'error' && (
                              <>
                                <XCircle size={12} /> Lỗi phân tích
                              </>
                            )}
                          </span>
                          <span className="iq-detect-badge">
                            {DETECTION_BADGE_LABELS[q.detectionMethod]}
                          </span>
                        </div>

                        <div className="iq-card-actions">
                          <button
                            type="button"
                            className="iq-icon-btn"
                            onClick={() => handleMoveQuestion(actualIndex, -1)}
                            disabled={actualIndex === 0}
                            title="Di chuyển lên"
                          >
                            <ArrowUp size={14} />
                          </button>
                          <button
                            type="button"
                            className="iq-icon-btn"
                            onClick={() => handleMoveQuestion(actualIndex, 1)}
                            disabled={actualIndex === questions.length - 1}
                            title="Di chuyển xuống"
                          >
                            <ArrowDown size={14} />
                          </button>
                          <button
                            type="button"
                            className={`iq-icon-btn ${isEditing ? 'active' : ''}`}
                            onClick={() =>
                              setEditingIds(prev => ({
                                ...prev,
                                [q.tempId]: !prev[q.tempId]
                              }))
                            }
                            title="Chỉnh sửa nội dung câu hỏi"
                          >
                            <Edit3 size={14} /> {isEditing ? 'Xong' : 'Sửa'}
                          </button>
                          <button
                            type="button"
                            className="iq-icon-btn danger"
                            onClick={() => handleDeleteQuestion(q.tempId)}
                            title="Xóa câu hỏi này"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* Thông báo lỗi & cảnh báo từng câu */}
                      {q.errors.length > 0 && (
                        <div className="iq-messages error">
                          {q.errors.map((err, i) => (
                            <div key={i}>• {err}</div>
                          ))}
                        </div>
                      )}
                      {q.warnings.length > 0 && (
                        <div className="iq-messages warning">
                          {q.warnings.map((warn, i) => (
                            <div key={i}>• {warn}</div>
                          ))}
                        </div>
                      )}

                      {/* Nội dung câu hỏi */}
                      {isEditing ? (
                        <div className="iq-edit-section">
                          <label>Nội dung câu hỏi:</label>
                          <textarea
                            rows={3}
                            value={q.questionText}
                            onChange={e =>
                              updateQuestionById(q.tempId, prev => ({
                                ...prev,
                                questionText: e.target.value
                              }))
                            }
                          />
                        </div>
                      ) : (
                        <div className="iq-question-content">{q.questionText || '(Chưa có nội dung câu hỏi)'}</div>
                      )}

                      {/* Các phương án trả lời (click để chọn đáp án đúng nhanh, hoặc sửa khi bật Edit) */}
                      <div className="iq-options-grid">
                        {q.options.map(opt => {
                          const isCorrect = q.correctAnswer === opt.label;
                          const isCandidate =
                            !isCorrect &&
                            q.detectedCorrectCandidates?.includes(opt.label);

                          return (
                            <div
                              key={opt.label}
                              className={`iq-option-item ${isCorrect ? 'is-correct' : ''} ${isCandidate ? 'is-ambiguous' : ''}`}
                            >
                              <button
                                type="button"
                                className={`iq-opt-key-btn ${isCorrect ? 'selected' : ''}`}
                                onClick={() => handleSelectCorrectAnswer(q.tempId, opt.label)}
                                title={`Đánh dấu ${opt.label} là đáp án đúng`}
                              >
                                {isCorrect ? <Check size={13} /> : opt.label}
                              </button>

                              {isEditing ? (
                                <div className="iq-opt-edit-row">
                                  <input
                                    type="text"
                                    value={opt.text}
                                    placeholder={`Nhập phương án ${opt.label}...`}
                                    onChange={e =>
                                      updateQuestionById(q.tempId, prev => ({
                                        ...prev,
                                        options: prev.options.map(o =>
                                          o.label === opt.label
                                            ? { ...o, text: e.target.value }
                                            : o
                                        )
                                      }))
                                    }
                                  />
                                  {(q.options.length > 4 || !['A', 'B', 'C', 'D'].includes(opt.label)) && (
                                    <button
                                      type="button"
                                      className="iq-icon-btn danger"
                                      onClick={() => handleRemoveOption(q.tempId, opt.label)}
                                      title={`Xóa phương án ${opt.label}`}
                                    >
                                      <X size={12} />
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <div
                                  className="iq-opt-text"
                                  onClick={() => handleSelectCorrectAnswer(q.tempId, opt.label)}
                                  title="Nhấp để chọn làm đáp án đúng"
                                >
                                  <strong>{opt.label}.</strong> {opt.text || <em>(Phương án trống)</em>}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Nút thêm phương án còn thiếu */}
                      {canAddMoreOptions && (
                        <div style={{ marginTop: '8px' }}>
                          <button
                            type="button"
                            className="pill-btn"
                            onClick={() => handleAddMissingOption(q.tempId)}
                          >
                            <Plus size={12} /> Thêm phương án còn thiếu
                          </button>
                        </div>
                      )}

                      {/* Giải thích & Metadata NCKH */}
                      {isEditing ? (
                        <div className="iq-edit-meta-grid">
                          <div className="iq-edit-field full-span">
                            <label>Giải thích (tùy chọn):</label>
                            <input
                              type="text"
                              value={q.explanation}
                              placeholder="Nhập lời giải thích đáp án..."
                              onChange={e =>
                                updateQuestionById(q.tempId, prev => ({
                                  ...prev,
                                  explanation: e.target.value
                                }))
                              }
                            />
                          </div>

                          <div className="iq-edit-field">
                            <label>Nhóm kỹ năng NCKH:</label>
                            <select
                              value={q.skillGroupId}
                              onChange={e => {
                                const grp = SEED_SKILL_GROUPS.find(g => g.id === e.target.value);
                                updateQuestionById(q.tempId, prev => ({
                                  ...prev,
                                  skillGroupId: e.target.value,
                                  subSkillId: grp?.subSkills[0]?.id || `${e.target.value}.1`
                                }));
                              }}
                            >
                              {SEED_SKILL_GROUPS.map(g => (
                                <option key={g.id} value={g.id}>
                                  {g.id} - {g.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="iq-edit-field">
                            <label>Mức Bloom:</label>
                            <select
                              value={q.bloomLevel}
                              onChange={e =>
                                updateQuestionById(q.tempId, prev => ({
                                  ...prev,
                                  bloomLevel: e.target.value as BloomLevel
                                }))
                              }
                            >
                              <option value="Nhớ">Nhớ</option>
                              <option value="Hiểu">Hiểu</option>
                              <option value="Vận dụng">Vận dụng</option>
                              <option value="Phân tích">Phân tích</option>
                              <option value="Chưa phân loại">Chưa phân loại</option>
                            </select>
                          </div>

                          <div className="iq-edit-field">
                            <label>Độ khó:</label>
                            <select
                              value={q.difficulty}
                              onChange={e =>
                                updateQuestionById(q.tempId, prev => ({
                                  ...prev,
                                  difficulty: e.target.value as Difficulty
                                }))
                              }
                            >
                              <option value="Dễ">Dễ</option>
                              <option value="Trung bình">Trung bình</option>
                              <option value="Khó">Khó</option>
                            </select>
                          </div>
                        </div>
                      ) : (
                        <div className="iq-footer-info">
                          <span>
                            <strong>Đáp án đúng:</strong>{' '}
                            {q.correctAnswer ? (
                              <span className="iq-ans-highlight">{q.correctAnswer}</span>
                            ) : (
                              <span className="iq-ans-missing">Chưa chọn (nhấp A/B/C/D để chọn)</span>
                            )}
                          </span>
                          <span>•</span>
                          <span>Nhóm: {q.skillGroupId}</span>
                          <span>•</span>
                          <span>{q.bloomLevel}</span>
                          {q.explanation && (
                            <>
                              <span>•</span>
                              <span className="iq-exp-preview" title={q.explanation}>
                                Giải thích: {q.explanation}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Modal Footer (chỉ hiển thị khi có câu hỏi sẵn sàng lưu, không còn nút Đóng trùng lặp) */}
        {questions.length > 0 && !saveResult?.success && (
          <div className="import-modal-footer">
            <div className="import-footer-status">
              <span>
                Hợp lệ sẵn sàng lưu: <strong>{selectedValidQuestions.length}</strong> câu
              </span>
              {selectedInvalidQuestions.length > 0 && (
                <span className="footer-error-warn">
                  • Còn <strong>{selectedInvalidQuestions.length}</strong> câu được chọn chưa hợp lệ (không thể lưu khi còn lỗi)
                </span>
              )}
            </div>

            <div className="import-footer-actions">
              <button
                type="button"
                className="primary-action-btn"
                disabled={
                  selectedQuestions.length === 0 ||
                  selectedInvalidQuestions.length > 0 ||
                  (destinationMode === 'NEW' &&
                    (!examMetadata.examTitle.trim() ||
                      !examMetadata.examCode.trim() ||
                      !examMetadata.departmentName.trim() ||
                      !examMetadata.educationLevel.trim() ||
                      !examMetadata.examType.trim() ||
                      examMetadata.durationMinutes < 1 ||
                      examMetadata.durationMinutes > 600))
                }
                onClick={handleSaveToSystem}
                title={
                  selectedInvalidQuestions.length > 0
                    ? 'Vui lòng sửa hoặc bỏ chọn các câu hỏi bị lỗi đỏ trước khi lưu'
                    : 'Lưu toàn bộ câu hỏi hợp lệ đã chọn vào hệ thống'
                }
              >
                <Save size={15} /> Lưu vào hệ thống ({selectedValidQuestions.length} câu)
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
