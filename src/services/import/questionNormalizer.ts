// ============================================================================
// SERVICE: QUESTION NORMALIZATION, VALIDATION & MAPPING
// Chuẩn hóa đầu ra từ Word & Excel, kiểm tra lỗi, trùng lặp và ánh xạ về Question
// ============================================================================
import {
  ImportSummaryStats,
  NormalizedImportedQuestion
} from '../../models/examImportTypes';
import { Question } from '../../models/types';
import { SEED_SKILL_GROUPS } from '../../models/seedSkills';

function normalizeCompareText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getLocationLabel(q: NormalizedImportedQuestion, sourceType: 'word' | 'excel'): string {
  if (q.displayNumber && q.displayNumber.toLowerCase().startsWith('dòng')) {
    return q.displayNumber;
  }
  return sourceType === 'excel' ? `Câu ${q.sourceOrder} (${q.displayNumber || ''})` : `Câu ${q.displayNumber || q.sourceOrder}`;
}

/**
 * Chuẩn hóa & kiểm tra lại toàn bộ danh sách câu hỏi (kể cả khi người dùng sửa tay)
 */
export function normalizeAndValidateQuestions(
  questions: NormalizedImportedQuestion[],
  existingQuestionTexts: string[] = [],
  sourceType: 'word' | 'excel' = 'word'
): NormalizedImportedQuestion[] {
  const existingSet = new Set(existingQuestionTexts.map(normalizeCompareText).filter(Boolean));
  const seenInBatch = new Map<string, number>();

  // Giữ lại các cảnh báo gốc do parser sinh ra (thiếu số thứ tự, lặp số thứ tự, ảnh, công thức)
  const PRESERVED_PARSER_WARNING_PATTERNS = [
    'thiếu số thứ tự',
    'bị lặp lại trong tài liệu',
    'hình ảnh',
    'công thức toán học'
  ];

  // Giữ lại lỗi cấu trúc dòng do Excel parser bắt sẵn (VD: đáp án trỏ vào phương án không tồn tại hoặc sai ký tự A-D)
  const PRESERVED_EXCEL_ERROR_PATTERNS = [
    'trỏ tới phương án không tồn tại',
    'không hợp lệ (chỉ chấp nhận'
  ];

  return questions.map((q, idx) => {
    const loc = getLocationLabel({ ...q, sourceOrder: idx + 1 }, sourceType);
    const errors: string[] = [];
    const warnings: string[] = [];

    for (const w of q.warnings || []) {
      if (PRESERVED_PARSER_WARNING_PATTERNS.some(pat => w.includes(pat))) {
        warnings.push(w);
      }
    }

    for (const err of q.errors || []) {
      if (PRESERVED_EXCEL_ERROR_PATTERNS.some(pat => err.includes(pat))) {
        errors.push(err);
      }
    }

    const qTextTrimmed = (q.questionText || '').trim();
    if (!qTextTrimmed) {
      errors.push(`${loc}: Không nhận diện được nội dung câu hỏi.`);
    }

    // Kiểm tra phương án trả lời
    const cleanedOptions = (q.options || []).map(o => ({
      ...o,
      label: o.label.toUpperCase().trim(),
      text: (o.text || '').trim()
    }));

    const nonEmptyOptions = cleanedOptions.filter(o => o.text.length > 0);
    const hasAllStandardAD = ['A', 'B', 'C', 'D'].every(lbl =>
      nonEmptyOptions.some(o => o.label === lbl)
    );

    if (nonEmptyOptions.length < 4 || !hasAllStandardAD) {
      errors.push(`${loc}: Câu hỏi chưa có đủ 4 phương án trả lời hợp lệ (A, B, C, D).`);
    }

    if (cleanedOptions.length > 4) {
      errors.push(
        `${loc}: Câu hỏi có ${cleanedOptions.length} phương án; hệ thống hiện hỗ trợ tối đa 4 phương án A–D (vui lòng xóa bớt phương án thừa).`
      );
    }

    // Kiểm tra trùng nội dung giữa các phương án trong cùng 1 câu
    const optionTextSet = new Set<string>();
    let hasDuplicateOption = false;
    for (const opt of nonEmptyOptions) {
      const normOpt = normalizeCompareText(opt.text);
      if (normOpt && optionTextSet.has(normOpt)) {
        hasDuplicateOption = true;
      }
      optionTextSet.add(normOpt);
    }
    if (hasDuplicateOption) {
      warnings.push(`${loc}: Phát hiện có phương án trả lời bị trùng nội dung.`);
    }

    // Kiểm tra đáp án đúng
    const ans = (q.correctAnswer || '').trim().toUpperCase();
    const isAmbiguous =
      q.detectionMethod === 'multiple' &&
      !ans &&
      (q.detectedCorrectCandidates?.length || 0) > 1;

    if (isAmbiguous) {
      errors.push(
        `${loc}: Phát hiện nhiều đáp án được đánh dấu đúng (${q.detectedCorrectCandidates.join(', ')}). Vui lòng chọn 1 đáp án chính xác.`
      );
    } else if (!ans) {
      // Tránh báo lặp nếu Excel đã bắt lỗi giá trị đáp án sai
      if (!errors.some(e => e.includes('đáp án'))) {
        errors.push(`${loc}: Chưa xác định được đáp án đúng.`);
      }
    } else if (!['A', 'B', 'C', 'D'].includes(ans)) {
      errors.push(`${loc}: Đáp án đúng "${ans}" không thuộc nhóm A, B, C, D.`);
    } else {
      const matchedOpt = nonEmptyOptions.find(o => o.label === ans);
      if (!matchedOpt && !errors.some(e => e.includes('trỏ tới phương án'))) {
        errors.push(`${loc}: Đáp án đúng "${ans}" trỏ tới phương án đang trống.`);
      }
    }

    // Kiểm tra trùng lặp câu hỏi trong batch hoặc với ngân hàng câu hỏi hiện có
    if (qTextTrimmed) {
      const normQ = normalizeCompareText(qTextTrimmed);
      if (existingSet.has(normQ)) {
        warnings.push(`${loc}: Phát hiện câu hỏi có khả năng bị trùng với ngân hàng đề hiện có.`);
      } else if (seenInBatch.has(normQ)) {
        const firstIdx = seenInBatch.get(normQ)!;
        warnings.push(`${loc}: Phát hiện câu hỏi bị trùng nội dung với câu #${firstIdx} trong cùng file.`);
      } else {
        seenInBatch.set(normQ, idx + 1);
      }
    }

    let status: NormalizedImportedQuestion['status'] = 'valid';
    if (errors.length > 0) {
      status = 'error';
    } else if (warnings.length > 0) {
      status = 'warning';
    }

    return {
      ...q,
      sourceOrder: idx + 1,
      questionText: qTextTrimmed,
      options: cleanedOptions,
      correctAnswer: ans,
      explanation: (q.explanation || '').trim(),
      status,
      errors,
      warnings
    };
  });
}

/**
 * Thống kê tổng quan phục vụ Preview Modal
 */
export function computeImportSummary(questions: NormalizedImportedQuestion[]): ImportSummaryStats {
  let valid = 0;
  let warning = 0;
  let error = 0;
  let missingAnswer = 0;
  let ambiguousAnswer = 0;
  let needsManualCorrection = 0;
  let selectedCount = 0;

  for (const q of questions) {
    if (q.selected) selectedCount++;
    if (q.status === 'valid') valid++;
    else if (q.status === 'warning') warning++;
    else error++;

    const isAmbig =
      q.detectionMethod === 'multiple' &&
      !q.correctAnswer &&
      (q.detectedCorrectCandidates?.length || 0) > 1;
    if (isAmbig) ambiguousAnswer++;
    else if (!q.correctAnswer) missingAnswer++;

    if (q.status !== 'valid') needsManualCorrection++;
  }

  return {
    total: questions.length,
    valid,
    warning,
    error,
    missingAnswer,
    ambiguousAnswer,
    needsManualCorrection,
    selectedCount
  };
}

/**
 * Kiểm tra điều kiện hợp lệ để lưu 1 câu hỏi vào cấu trúc Question của hệ thống
 */
export function canSaveNormalizedQuestion(q: NormalizedImportedQuestion): {
  ok: boolean;
  reason?: string;
} {
  if (!q.questionText.trim()) {
    return { ok: false, reason: 'Thiếu nội dung câu hỏi.' };
  }
  const adOptions = ['A', 'B', 'C', 'D'].map(k =>
    q.options.find(o => o.label === k && o.text.trim().length > 0)
  );
  if (adOptions.some(o => !o)) {
    return { ok: false, reason: 'Chưa có đủ 4 phương án A, B, C, D hợp lệ.' };
  }
  if (q.options.length > 4) {
    return { ok: false, reason: 'Có nhiều hơn 4 phương án (vui lòng rút gọn còn A–D).' };
  }
  if (!['A', 'B', 'C', 'D'].includes(q.correctAnswer)) {
    return { ok: false, reason: 'Chưa chọn đáp án đúng hợp lệ (A–D).' };
  }
  return { ok: true };
}

/**
 * Chuyển đổi danh sách câu hỏi đã chọn và hợp lệ sang định dạng Question của hệ thống
 */
export function mapImportedToSystemQuestions(
  items: NormalizedImportedQuestion[],
  targetExamId: string,
  sourceExamName?: string
): Question[] {
  const timestamp = Date.now().toString(36).toUpperCase();

  return items.map((item, idx) => {
    const group = SEED_SKILL_GROUPS.find(g => g.id === item.skillGroupId) || SEED_SKILL_GROUPS[0];
    const validSub =
      group.subSkills.find(s => s.id === item.subSkillId)?.id ||
      group.subSkills[0]?.id ||
      `${group.id}.1`;

    const options = (['A', 'B', 'C', 'D'] as const).map(key => {
      const found = item.options.find(o => o.label === key);
      return {
        key,
        text: found ? found.text.trim() : ''
      };
    });

    return {
      id: `QIMP_${targetExamId}_${group.id}_${timestamp}_${idx + 1}`,
      examSet: targetExamId,
      skillGroupId: group.id,
      subSkillId: validSub,
      difficulty: item.difficulty || 'Trung bình',
      bloomLevel: item.bloomLevel || 'Chưa phân loại',
      content: item.questionText.trim(),
      codeSnippet: item.codeSnippet?.trim() || undefined,
      options,
      correctAnswer: item.correctAnswer as 'A' | 'B' | 'C' | 'D',
      explanation:
        item.explanation.trim() ||
        'Câu hỏi được nhập từ bộ đề kiểm tra Word/Excel.',
      sourceImportExamName: sourceExamName
    };
  });
}
