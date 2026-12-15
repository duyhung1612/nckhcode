// ============================================================================
// SERVICE: EXCEL PARSER (.XLSX & .XLS) VIA SHEETJS
// Hỗ trợ: đa worksheet, nhận diện header Việt/Anh, bỏ dòng trống/ẩn,
// xử lý ô gộp (merged cells) & giá trị công thức, kiểm tra đáp án hợp lệ
// ============================================================================
import * as XLSX from 'xlsx';
import {
  ExamImportParseResult,
  ImportedOption,
  NormalizedImportedQuestion,
  ParsedSheetInfo
} from '../../models/examImportTypes';
import { BloomLevel, Difficulty } from '../../models/types';
import { SEED_SKILL_GROUPS } from '../../models/seedSkills';
import { normalizeAndValidateQuestions } from './questionNormalizer';

interface ColumnMapping {
  questionCol: number;
  optionCols: { label: string; colIndex: number }[];
  correctAnswerCol: number;
  explanationCol: number;
  skillGroupCol: number;
  bloomCol: number;
  difficultyCol: number;
}

/**
 * Chuẩn hóa tên tiêu đề cột tiếng Việt / tiếng Anh để so khớp linh hoạt
 */
export function normalizeHeaderName(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[_\-.:()/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const QUESTION_HEADERS = new Set([
  'cau hoi',
  'noi dung cau hoi',
  'noi dung',
  'de bai',
  'question',
  'question text',
  'question content',
  'content'
]);

const CORRECT_HEADERS = new Set([
  'dap an dung',
  'dap an',
  'dap an chuan',
  'correct answer',
  'answer key',
  'correct',
  'key',
  'ket qua'
]);

const EXPLANATION_HEADERS = new Set([
  'giai thich',
  'loi giai',
  'huong dan',
  'huong dan giai',
  'explanation',
  'note',
  'ghi chu'
]);

const OPTION_HEADER_MAP: Record<string, string> = {
  a: 'A',
  'dap an a': 'A',
  'phuong an a': 'A',
  'lua chon a': 'A',
  'option a': 'A',
  'answer a': 'A',
  b: 'B',
  'dap an b': 'B',
  'phuong an b': 'B',
  'lua chon b': 'B',
  'option b': 'B',
  'answer b': 'B',
  c: 'C',
  'dap an c': 'C',
  'phuong an c': 'C',
  'lua chon c': 'C',
  'option c': 'C',
  'answer c': 'C',
  d: 'D',
  'dap an d': 'D',
  'phuong an d': 'D',
  'lua chon d': 'D',
  'option d': 'D',
  'answer d': 'D',
  e: 'E',
  'dap an e': 'E',
  'phuong an e': 'E',
  'option e': 'E',
  'answer e': 'E',
  f: 'F',
  'dap an f': 'F',
  'phuong an f': 'F',
  'option f': 'F',
  'answer f': 'F'
};

function detectColumnsFromHeaderRow(rowValues: string[], hiddenCols: Set<number>): ColumnMapping | null {
  let questionCol = -1;
  let correctAnswerCol = -1;
  let explanationCol = -1;
  let skillGroupCol = -1;
  let bloomCol = -1;
  let difficultyCol = -1;
  const optionCols: { label: string; colIndex: number }[] = [];

  for (let c = 0; c < rowValues.length; c++) {
    if (hiddenCols.has(c)) continue;
    const norm = normalizeHeaderName(rowValues[c]);
    if (!norm) continue;

    if (questionCol === -1 && QUESTION_HEADERS.has(norm)) {
      questionCol = c;
    } else if (Object.hasOwn(OPTION_HEADER_MAP, norm)) {
      const label = OPTION_HEADER_MAP[norm];
      if (!optionCols.some(o => o.label === label)) {
        optionCols.push({ label, colIndex: c });
      }
    } else if (correctAnswerCol === -1 && CORRECT_HEADERS.has(norm)) {
      correctAnswerCol = c;
    } else if (explanationCol === -1 && EXPLANATION_HEADERS.has(norm)) {
      explanationCol = c;
    } else if (skillGroupCol === -1 && (norm === 'nhom ky nang' || norm === 'ma nhom' || norm === 'skill group')) {
      skillGroupCol = c;
    } else if (bloomCol === -1 && (
      norm === 'muc bloom' ||
      norm === 'muc do nhan thuc' ||
      norm === 'cap do bloom' ||
      norm === 'bloom' ||
      norm === 'bloom level' ||
      norm === 'bloom taxonomy'
    )) {
      bloomCol = c;
    } else if (difficultyCol === -1 && (norm === 'do kho' || norm === 'difficulty')) {
      difficultyCol = c;
    }
  }

  optionCols.sort((a, b) => a.label.localeCompare(b.label));

  if (questionCol === -1 || optionCols.length < 2) {
    return null;
  }

  return {
    questionCol,
    optionCols,
    correctAnswerCol,
    explanationCol,
    skillGroupCol,
    bloomCol,
    difficultyCol
  };
}

function getWorksheetGrid(ws: XLSX.WorkSheet): {
  grid: string[][];
  hiddenRows: Set<number>;
  hiddenCols: Set<number>;
} {
  const ref = ws['!ref'];
  if (!ref) {
    return { grid: [], hiddenRows: new Set(), hiddenCols: new Set() };
  }

  const range = XLSX.utils.decode_range(ref);
  const MAX_SCAN_ROWS = 5000;
  const MAX_SCAN_COLS = 50;
  const clampedEndRow = Math.min(range.e.r, range.s.r + MAX_SCAN_ROWS - 1);
  const clampedEndCol = Math.min(range.e.c, range.s.c + MAX_SCAN_COLS - 1);

  const rowsMeta = ws['!rows'] || [];
  const colsMeta = ws['!cols'] || [];
  const merges = ws['!merges'] || [];

  const hiddenRows = new Set<number>();
  const hiddenCols = new Set<number>();

  for (let r = range.s.r; r <= clampedEndRow; r++) {
    if (rowsMeta[r]?.hidden) hiddenRows.add(r - range.s.r);
  }
  for (let c = range.s.c; c <= clampedEndCol; c++) {
    if (colsMeta[c]?.hidden) hiddenCols.add(c - range.s.c);
  }

  const rowCount = clampedEndRow - range.s.r + 1;
  const colCount = clampedEndCol - range.s.c + 1;
  const grid: string[][] = Array.from({ length: rowCount }, () => Array(colCount).fill(''));

  for (let r = range.s.r; r <= clampedEndRow; r++) {
    for (let c = range.s.c; c <= clampedEndCol; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr];
      if (!cell) continue;
      const val = cell.v !== undefined && cell.v !== null ? String(cell.v) : (cell.w || '');
      grid[r - range.s.r][c - range.s.c] = val.trim();
    }
  }

  // Hỗ trợ merged cells: nếu ô đầu vùng merge có giá trị, sao chép giá trị xuống các ô trong vùng merge
  for (const merge of merges) {
    const topR = merge.s.r - range.s.r;
    const topC = merge.s.c - range.s.c;
    if (topR < 0 || topC < 0 || topR >= rowCount || topC >= colCount) continue;
    const topVal = grid[topR][topC];
    if (!topVal) continue;
    for (let r = merge.s.r; r <= merge.e.r; r++) {
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        const rr = r - range.s.r;
        const cc = c - range.s.c;
        if (rr >= 0 && rr < rowCount && cc >= 0 && cc < colCount && !grid[rr][cc]) {
          grid[rr][cc] = topVal;
        }
      }
    }
  }

  return { grid, hiddenRows, hiddenCols };
}

function findHeaderRow(grid: string[][], hiddenRows: Set<number>, hiddenCols: Set<number>): {
  headerRowIndex: number;
  mapping: ColumnMapping;
} | null {
  const maxScan = Math.min(grid.length, 15);
  for (let r = 0; r < maxScan; r++) {
    if (hiddenRows.has(r)) continue;
    const mapping = detectColumnsFromHeaderRow(grid[r], hiddenCols);
    if (mapping) {
      return { headerRowIndex: r, mapping };
    }
  }
  return null;
}

function resolveBloom(raw: string): BloomLevel {
  const norm = normalizeHeaderName(raw);
  if (norm.includes('nho') || norm.includes('remember')) return 'Nhớ';
  if (norm.includes('van dung') || norm.includes('apply')) return 'Vận dụng';
  if (norm.includes('phan tich') || norm.includes('analyze')) return 'Phân tích';
  if (norm.includes('hieu') || norm.includes('understand')) return 'Hiểu';
  return 'Chưa phân loại';
}

function resolveDifficulty(raw: string): Difficulty {
  const norm = normalizeHeaderName(raw);
  if (norm === 'de' || norm === 'easy') return 'Dễ';
  if (norm === 'kho' || norm === 'hard') return 'Khó';
  return 'Trung bình';
}

function resolveSkillGroup(raw: string): { skillGroupId: string; subSkillId: string } {
  const upper = (raw || '').trim().toUpperCase();
  const matched = SEED_SKILL_GROUPS.find(g => g.id === upper);
  if (matched) {
    return { skillGroupId: matched.id, subSkillId: matched.subSkills[0]?.id || `${matched.id}.1` };
  }
  return { skillGroupId: 'G1', subSkillId: 'G1.1' };
}

/**
 * Đọc workbook Excel (.xlsx hoặc .xls) và phân tích worksheet được chọn (hoặc worksheet hợp lệ đầu tiên)
 */
export function parseExcelExamFile(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  format: 'xlsx' | 'xls',
  requestedSheetName?: string,
  existingQuestionTexts: string[] = []
): ExamImportParseResult {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'array',
      cellFormula: false,
      cellHTML: false,
      cellNF: false
    });
  } catch {
    return {
      success: false,
      format,
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không thể đọc nội dung bảng tính Excel. File có thể bị hỏng hoặc không đúng định dạng.'],
      globalWarnings: []
    };
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    return {
      success: false,
      format,
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['File Excel không chứa trang tính (worksheet) nào.'],
      globalWarnings: []
    };
  }

  const sheetsMeta = workbook.Workbook?.Sheets || [];
  const sheetInfos: ParsedSheetInfo[] = workbook.SheetNames.map((name, idx) => {
    const ws = workbook.Sheets[name];
    const { grid, hiddenRows, hiddenCols } = getWorksheetGrid(ws);
    const headerMatch = findHeaderRow(grid, hiddenRows, hiddenCols);
    const isHidden = Boolean(sheetsMeta[idx]?.Hidden);
    const matchedColumnsCount = headerMatch
      ? 1 +
        headerMatch.mapping.optionCols.length +
        (headerMatch.mapping.correctAnswerCol >= 0 ? 1 : 0) +
        (headerMatch.mapping.explanationCol >= 0 ? 1 : 0)
      : 0;
    return {
      name,
      rowCount: grid.length,
      hasValidHeader: Boolean(headerMatch),
      isHidden,
      matchedColumnsCount
    };
  });

  // Chọn worksheet: ưu tiên sheet được chỉ định, sau đó tới sheet hiển thị có cấu trúc cột hợp lệ
  let targetSheetName = requestedSheetName && workbook.Sheets[requestedSheetName] ? requestedSheetName : '';
  if (!targetSheetName) {
    const bestValid = sheetInfos.find(s => !s.isHidden && s.hasValidHeader) || sheetInfos.find(s => s.hasValidHeader);
    targetSheetName = bestValid ? bestValid.name : workbook.SheetNames[0];
  }

  const ws = workbook.Sheets[targetSheetName];
  const { grid, hiddenRows, hiddenCols } = getWorksheetGrid(ws);

  if (grid.length === 0) {
    return {
      success: false,
      format,
      fileName,
      fileSize,
      questions: [],
      sheets: sheetInfos,
      selectedSheetName: targetSheetName,
      globalErrors: ['Trang tính Excel được chọn không có dữ liệu.'],
      globalWarnings: []
    };
  }

  const headerInfo = findHeaderRow(grid, hiddenRows, hiddenCols);
  if (!headerInfo) {
    return {
      success: false,
      format,
      fileName,
      fileSize,
      questions: [],
      sheets: sheetInfos,
      selectedSheetName: targetSheetName,
      globalErrors: [
        'Không tìm thấy cấu trúc cột hợp lệ (cần có ít nhất cột "Câu hỏi" và các cột đáp án "A", "B", "C", "D").'
      ],
      globalWarnings: []
    };
  }

  const { headerRowIndex, mapping } = headerInfo;
  const globalWarnings: string[] = [];

  if (hiddenRows.size > 0) {
    globalWarnings.push(`Đã bỏ qua ${hiddenRows.size} dòng đang bị ẩn trong trang tính "${targetSheetName}".`);
  }

  const rawQuestions: NormalizedImportedQuestion[] = [];
  let orderCounter = 0;

  for (let r = headerRowIndex + 1; r < grid.length; r++) {
    if (hiddenRows.has(r)) continue;
    const row = grid[r];
    // Kiểm tra dòng hoàn toàn trống
    if (!row || row.every(cell => !cell || cell.trim() === '')) {
      continue;
    }

    const qText = (row[mapping.questionCol] || '').trim();
    const rawOptions: ImportedOption[] = mapping.optionCols.map(oc => ({
      label: oc.label,
      text: (row[oc.colIndex] || '').trim()
    }));

    // Nếu cả câu hỏi và toàn bộ phương án đều trống -> bỏ qua dòng rác/ghi chú rỗng
    if (!qText && rawOptions.every(o => !o.text)) {
      continue;
    }

    // Bỏ qua dòng hướng dẫn mẫu nếu còn sót
    if (/^(?:ví\s*dụ\s*hướng\s*dẫn|lưu\s*ý|ghi\s*chú\s*mẫu)/i.test(qText)) {
      continue;
    }

    orderCounter++;
    const excelRowNum = r + 1;
    const rawAns = mapping.correctAnswerCol >= 0 ? (row[mapping.correctAnswerCol] || '').trim() : '';
    const explanation = mapping.explanationCol >= 0 ? (row[mapping.explanationCol] || '').trim() : '';
    const skillInfo = mapping.skillGroupCol >= 0 ? resolveSkillGroup(row[mapping.skillGroupCol]) : { skillGroupId: 'G1', subSkillId: 'G1.1' };
    const bloomLevel = mapping.bloomCol >= 0 ? resolveBloom(row[mapping.bloomCol]) : 'Chưa phân loại';
    const difficulty = mapping.difficultyCol >= 0 ? resolveDifficulty(row[mapping.difficultyCol]) : 'Trung bình';

    // Loại bỏ phương án E/F nếu hoàn toàn trống (không tự ý cắt nếu có nội dung để bắt lỗi >4 phương án)
    const activeOptions = rawOptions.filter((opt, idx) => idx < 4 || opt.text.length > 0);

    // Kiểm tra và tách đáp án đúng từ cột Đáp án đúng
    const normalizedAns = rawAns.toUpperCase().replace(/[.*)\s]/g, '');
    let correctAnswer = '';
    let detectionMethod: NormalizedImportedQuestion['detectionMethod'] = 'none';
    const detectedCandidates: string[] = [];
    const customErrors: string[] = [];

    if (!normalizedAns) {
      detectionMethod = 'none';
    } else if (/^[A-F]$/.test(normalizedAns)) {
      const targetOpt = activeOptions.find(o => o.label === normalizedAns);
      if (!targetOpt || !targetOpt.text) {
        customErrors.push(`Dòng ${excelRowNum}: Đáp án đúng "${normalizedAns}" trỏ tới phương án không tồn tại hoặc đang trống.`);
      } else {
        correctAnswer = normalizedAns;
        detectionMethod = 'column';
        detectedCandidates.push(normalizedAns);
      }
    } else if (/^[A-F]([,;/|&+][A-F])+$/.test(rawAns.toUpperCase().replace(/\s+/g, ''))) {
      const parts = rawAns.toUpperCase().match(/[A-F]/g) || [];
      detectedCandidates.push(...Array.from(new Set(parts)));
      detectionMethod = 'multiple';
    } else {
      customErrors.push(`Dòng ${excelRowNum}: Giá trị đáp án đúng "${rawAns}" không hợp lệ (chỉ chấp nhận A, B, C hoặc D).`);
    }

    rawQuestions.push({
      tempId: `xls_${Date.now()}_${excelRowNum}`,
      sourceOrder: orderCounter,
      displayNumber: `Dòng ${excelRowNum}`,
      questionText: qText,
      options: activeOptions,
      correctAnswer,
      explanation,
      detectionMethod,
      detectedCorrectCandidates: detectedCandidates,
      status: 'valid',
      errors: customErrors,
      warnings: [],
      skillGroupId: skillInfo.skillGroupId,
      subSkillId: skillInfo.subSkillId,
      difficulty,
      bloomLevel,
      selected: true
    });
  }

  if (rawQuestions.length === 0) {
    return {
      success: false,
      format,
      fileName,
      fileSize,
      questions: [],
      sheets: sheetInfos,
      selectedSheetName: targetSheetName,
      globalErrors: ['Không tìm thấy câu hỏi nào trong các dòng dữ liệu của trang tính.'],
      globalWarnings
    };
  }

  const validated = normalizeAndValidateQuestions(rawQuestions, existingQuestionTexts, 'excel');

  return {
    success: true,
    format,
    fileName,
    fileSize,
    questions: validated,
    sheets: sheetInfos,
    selectedSheetName: targetSheetName,
    globalErrors: [],
    globalWarnings
  };
}
