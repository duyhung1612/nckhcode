// ============================================================================
// AUTOMATED TEST SUITE: AZOTA-STYLE EXAM IMPORT (WORD / EXCEL / INTEGRATION)
// Chạy qua: npm test (Node v24 + Vite SSR Module Loader)
// ============================================================================
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { createServer } from 'vite';

// 1. Lightweight XML DOMParser polyfill cho môi trường Node (tương thích docxParser.ts)
function decodeXmlEntities(str) {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseAttributes(attrStr) {
  const attrs = {};
  const re = /([^\s=]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2]);
  }
  return attrs;
}

class MiniXmlNode {
  constructor(nodeType, nodeName, nodeValue = '') {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.nodeValue = nodeValue;
    this.childNodes = [];
    this.attributes = {};
    const colon = nodeName.indexOf(':');
    this.localName = colon >= 0 ? nodeName.slice(colon + 1) : nodeName;
  }
  get textContent() {
    if (this.nodeType === 3) return this.nodeValue;
    return this.childNodes.map(c => c.textContent).join('');
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }
  getAttributeNS(_ns, localName) {
    for (const [k, v] of Object.entries(this.attributes)) {
      const idx = k.indexOf(':');
      const ln = idx >= 0 ? k.slice(idx + 1) : k;
      if (ln === localName) return v;
    }
    return null;
  }
  getElementsByTagName(name) {
    const out = [];
    const walk = node => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (ch.nodeName === name || ch.localName === name) out.push(ch);
          walk(ch);
        }
      }
    };
    walk(this);
    return out;
  }
}

class NodeDOMParser {
  parseFromString(xml) {
    const clean = xml.replace(/<\?[\s\S]*?\?>/g, '').trim();
    const root = new MiniXmlNode(9, '#document');
    const stack = [root];
    const tokenRe = /(<\/[^>]+>|<[^>]+\/>|<[^>]+>|[^<]+)/g;
    let m;
    while ((m = tokenRe.exec(clean)) !== null) {
      const tok = m[0];
      if (tok.startsWith('</')) {
        if (stack.length > 1) stack.pop();
      } else if (tok.startsWith('<')) {
        const selfClose = tok.endsWith('/>');
        const inner = tok.slice(1, selfClose ? -2 : -1).trim();
        const spaceIdx = inner.search(/\s/);
        const tagName = spaceIdx >= 0 ? inner.slice(0, spaceIdx) : inner;
        const attrPart = spaceIdx >= 0 ? inner.slice(spaceIdx + 1) : '';
        const el = new MiniXmlNode(1, tagName);
        el.attributes = parseAttributes(attrPart);
        stack[stack.length - 1].childNodes.push(el);
        if (!selfClose) stack.push(el);
      } else {
        const text = decodeXmlEntities(tok);
        if (text.length > 0) {
          stack[stack.length - 1].childNodes.push(new MiniXmlNode(3, '#text', text));
        }
      }
    }
    const docEl = root.childNodes.find(n => n.nodeType === 1) || null;
    return {
      documentElement: docEl,
      getElementsByTagName: name => root.getElementsByTagName(name)
    };
  }
}

// 2. LocalStorage mock cho Node integration tests
function createMemoryStorage() {
  const store = new Map();
  let failNextSet = false;
  return {
    setFailNext(flag) {
      failNextSet = flag;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      if (failNextSet) {
        failNextSet = false;
        throw new Error('Simulated QuotaExceededError');
      }
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    }
  };
}

globalThis.DOMParser = NodeDOMParser;
const mockStorage = createMemoryStorage();
globalThis.localStorage = mockStorage;

// Helper tạo DOCX XML nhanh cho từng test case
async function buildTestDocxBuffer(bodyInnerXml) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyInnerXml}
    <w:sectPr/>
  </w:body>
</w:document>`
  );
  const uint8 = await zip.generateAsync({ type: 'uint8array' });
  return uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
}

function p(text, { bold = false, underline = false } = {}) {
  const props = [];
  if (bold) props.push('<w:b/>');
  if (underline) props.push('<w:u w:val="single"/>');
  const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escaped}</w:t></w:r></w:p>`;
}

function makeMockFile(name, arrayBuffer) {
  return {
    name,
    size: arrayBuffer.byteLength,
    async arrayBuffer() {
      return arrayBuffer;
    }
  };
}

async function runTests() {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent'
  });

  try {
    const fileValidationMod = await vite.ssrLoadModule('/src/services/import/fileValidation.ts');
    const docxParserMod = await vite.ssrLoadModule('/src/services/import/docxParser.ts');
    const excelParserMod = await vite.ssrLoadModule('/src/services/import/excelParser.ts');
    const normalizerMod = await vite.ssrLoadModule('/src/services/import/questionNormalizer.ts');
    const templateMod = await vite.ssrLoadModule('/src/services/import/templateGenerator.ts');
    const storageMod = await vite.ssrLoadModule('/src/models/storage.ts');
    const examCtrlMod = await vite.ssrLoadModule('/src/controllers/ExamController.ts');

    const { validateImportFile } = fileValidationMod;
    const { parseDocxExamFile } = docxParserMod;
    const { parseExcelExamFile } = excelParserMod;
    const { normalizeAndValidateQuestions, computeImportSummary } = normalizerMod;
    const { createWordTemplateBlob, createExcelTemplateWorkbook } = templateMod;
    const { StorageModel } = storageMod;
    const { ExamController } = examCtrlMod;
    const { ExamTimeService } = await vite.ssrLoadModule('/src/services/timeTracking/examTimeService.ts');

    let passed = 0;
    const test = async (name, fn) => {
      try {
        await fn();
        passed++;
        console.log(`  ✓ ${name}`);
      } catch (err) {
        console.error(`  ✗ ${name}`);
        throw err;
      }
    };

    console.log('\n=== FILE VALIDATION TESTS ===');
    await test('Reject unsupported extension (.txt)', async () => {
      const buf = new TextEncoder().encode('hello').buffer;
      const res = await validateImportFile(makeMockFile('exam.txt', buf));
      assert.equal(res.validation.valid, false);
      assert.match(res.validation.error, /Định dạng file không được hỗ trợ/);
    });

    await test('Reject empty file (0 bytes)', async () => {
      const buf = new ArrayBuffer(0);
      const res = await validateImportFile(makeMockFile('empty.docx', buf));
      assert.equal(res.validation.valid, false);
      assert.match(res.validation.error, /File không có dữ liệu/);
    });

    await test('Reject spoofed .docx file (text content)', async () => {
      const buf = new TextEncoder().encode('not a real zip docx').buffer;
      const res = await validateImportFile(makeMockFile('fake.docx', buf));
      assert.equal(res.validation.valid, false);
      assert.match(res.validation.error, /Không thể đọc nội dung tài liệu Word/);
    });

    await test('Reject oversized file (> limit)', async () => {
      const buf = new Uint8Array([0x50, 0x4b, 0x03, 0x04]).buffer;
      const res = await validateImportFile(
        { name: 'big.docx', size: 12 * 1024 * 1024, async arrayBuffer() { return buf; } },
        10 * 1024 * 1024
      );
      assert.equal(res.validation.valid, false);
      assert.match(res.validation.error, /vượt quá dung lượng/);
    });

    console.log('\n=== WORD (.DOCX) PARSER TESTS (12+ CASES) ===');
    await test('Word 1 & 2: Standard DOCX + Asterisk (*A.) + Vietnamese Unicode', async () => {
      const xml = [
        p('Câu 1: HTML là viết tắt của cụm từ nào?'),
        p('*A. Hyper Text Markup Language'),
        p('B. High Text Machine Language'),
        p('C. Hyper Transfer Markup Language'),
        p('D. Home Tool Markup Language'),
        p('Giải thích: HTML là ngôn ngữ đánh dấu siêu văn bản.')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'test1.docx', buf.byteLength);
      assert.equal(res.success, true);
      assert.equal(res.questions.length, 1);
      assert.equal(res.questions[0].status, 'valid');
      assert.equal(res.questions[0].correctAnswer, 'A');
      assert.equal(res.questions[0].detectionMethod, 'asterisk');
      assert.match(res.questions[0].explanation, /ngôn ngữ đánh dấu/);
    });

    await test('Word 3: Correct answer marked using Bold (w:b)', async () => {
      const xml = [
        p('Câu 1. CSS dùng để làm gì?'),
        p('A. Quản lý cơ sở dữ liệu'),
        p('B. Định dạng giao diện trang web', { bold: true }),
        p('C. Xử lý máy chủ'),
        p('D. Biên dịch mã nguồn')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'bold.docx', buf.byteLength);
      assert.equal(res.questions[0].correctAnswer, 'B');
      assert.equal(res.questions[0].detectionMethod, 'bold');
      assert.equal(res.questions[0].status, 'valid');
    });

    await test('Word 4: Correct answer marked using Underline (w:u)', async () => {
      const xml = [
        p('Bài 1: Thẻ nào tạo liên kết trong HTML?'),
        p('A. <div>'),
        p('B. <p>'),
        p('C. <a>', { underline: true }),
        p('D. <span>')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'underline.docx', buf.byteLength);
      assert.equal(res.questions[0].correctAnswer, 'C');
      assert.equal(res.questions[0].detectionMethod, 'underline');
      assert.equal(res.questions[0].status, 'valid');
    });

    await test('Word 5: Multi-paragraph question + Ignore mid-sentence "A." / "B."', async () => {
      const xml = [
        p('Câu 01: Cho hai thành phần A. và B. trong kiến trúc React.'),
        p('Hỏi luồng dữ liệu truyền từ cha xuống con sử dụng cơ chế nào?'),
        p('A. Biến toàn cục window'),
        p('*B. Props một chiều'),
        p('C. LocalStorage trực tiếp'),
        p('D. CSS Variables')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'multipar.docx', buf.byteLength);
      assert.equal(res.questions.length, 1);
      assert.match(res.questions[0].questionText, /thành phần A\. và B\./);
      assert.match(res.questions[0].questionText, /truyền từ cha xuống con/);
      assert.equal(res.questions[0].correctAnswer, 'B');
      assert.equal(res.questions[0].options.length, 4);
    });

    await test('Word 6: Multiple questions in one document', async () => {
      const xml = [
        p('Câu 1: Câu thứ nhất?'),
        p('*A. Opt 1'), p('B. Opt 2'), p('C. Opt 3'), p('D. Opt 4'),
        p('Câu 2. Câu thứ hai?'),
        p('A. One'), p('*B. Two'), p('C. Three'), p('D. Four'),
        p('Bài 3: Câu thứ ba?'),
        p('A. Red'), p('B. Blue'), p('C. Green'), p('*D. Yellow')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'multi.docx', buf.byteLength);
      assert.equal(res.questions.length, 3);
      assert.deepEqual(res.questions.map(q => q.correctAnswer), ['A', 'B', 'D']);
    });

    await test('Word 7: Missing correct answer -> flagged Error (not randomly assigned)', async () => {
      const xml = [
        p('Câu 1: Câu chưa có đáp án đúng?'),
        p('A. Alpha'), p('B. Beta'), p('C. Gamma'), p('D. Delta')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'noans.docx', buf.byteLength);
      assert.equal(res.questions[0].correctAnswer, '');
      assert.equal(res.questions[0].status, 'error');
      assert.ok(res.questions[0].errors.some(e => e.includes('Chưa xác định được đáp án đúng')));
    });

    await test('Word 8: Multiple marked correct answers -> flagged Ambiguous Error', async () => {
      const xml = [
        p('Câu 1: Câu đánh dấu nhầm 2 đáp án?'),
        p('A. Choice A', { bold: true }),
        p('B. Choice B', { bold: true }),
        p('C. Choice C'),
        p('D. Choice D')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'ambig.docx', buf.byteLength);
      assert.equal(res.questions[0].correctAnswer, '');
      assert.equal(res.questions[0].detectionMethod, 'multiple');
      assert.equal(res.questions[0].status, 'error');
      assert.ok(res.questions[0].errors.some(e => e.includes('nhiều đáp án')));
    });

    await test('Word 9: Missing answer choices -> flagged Error', async () => {
      const xml = [
        p('Câu 1: Câu chỉ có 2 phương án?'),
        p('*A. Đúng'),
        p('B. Sai')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const res = await parseDocxExamFile(buf, 'missingopt.docx', buf.byteLength);
      assert.equal(res.questions[0].status, 'error');
      assert.ok(res.questions[0].errors.some(e => e.includes('chưa có đủ 4 phương án')));
    });

    await test('Word 10: DOCX containing tables (2x2 layout & structured table)', async () => {
      const tableXml = `
        <w:p><w:r><w:t>Câu 1: Kết quả của typeof null trong JS là gì?</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc>${p('A. "null"')}</w:tc>
            <w:tc>${p('*B. "object"')}</w:tc>
          </w:tr>
          <w:tr>
            <w:tc>${p('C. "undefined"')}</w:tc>
            <w:tc>${p('D. "number"')}</w:tc>
          </w:tr>
        </w:tbl>
      `;
      const buf = await buildTestDocxBuffer(tableXml);
      const res = await parseDocxExamFile(buf, 'table.docx', buf.byteLength);
      assert.equal(res.questions.length, 1);
      assert.equal(res.questions[0].options.length, 4);
      assert.equal(res.questions[0].correctAnswer, 'B');
      assert.equal(res.questions[0].status, 'valid');
    });

    await test('Word 11: DOCX containing images -> explicit Warning preserved', async () => {
      const imgXml = `
        <w:p>
          <w:r><w:t>Câu 1: Quan sát sơ đồ sau:</w:t></w:r>
          <w:r><w:drawing></w:drawing></w:r>
        </w:p>
        ${p('*A. Phương án A')}
        ${p('B. Phương án B')}
        ${p('C. Phương án C')}
        ${p('D. Phương án D')}
      `;
      const buf = await buildTestDocxBuffer(imgXml);
      const res = await parseDocxExamFile(buf, 'img.docx', buf.byteLength);
      assert.equal(res.questions.length, 1);
      assert.equal(res.questions[0].status, 'warning');
      assert.ok(res.questions[0].warnings.some(w => w.includes('hình ảnh')));
    });

    await test('Word 12: Corrupted DOCX -> graceful failure', async () => {
      const badBuf = new TextEncoder().encode('corrupted-zip-data').buffer;
      const res = await parseDocxExamFile(badBuf, 'broken.docx', badBuf.byteLength);
      assert.equal(res.success, false);
      assert.ok(res.globalErrors[0].includes('Không thể đọc nội dung tài liệu Word'));
    });

    await test('Word Template self-compatibility test', async () => {
      const blob = await createWordTemplateBlob();
      const buf = await blob.arrayBuffer();
      const res = await parseDocxExamFile(buf, 'Mau_De_Thi.docx', buf.byteLength);
      assert.equal(res.success, true);
      assert.equal(res.questions.length, 3);
      assert.deepEqual(res.questions.map(q => q.correctAnswer), ['A', 'B', 'C']);
      assert.deepEqual(res.questions.map(q => q.bloomLevel), ['Nhớ', 'Hiểu', 'Vận dụng']);
      assert.ok(res.questions.every(q => !q.questionText.includes('Mức Bloom:')));
      assert.ok(res.questions.every(q => q.status === 'valid'));
    });

    console.log('\n=== EXCEL (.XLSX / .XLS) PARSER TESTS (12+ CASES) ===');
    await test('Excel 1: Valid XLSX template parses 100% cleanly', () => {
      const wb = createExcelTemplateWorkbook();
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'Mau.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.success, true);
      assert.equal(res.selectedSheetName, 'CauHoi_Mau');
      assert.equal(res.questions.length, 3);
      assert.deepEqual(res.questions.map(q => q.bloomLevel), ['Nhớ', 'Hiểu', 'Vận dụng']);
      assert.ok(res.questions.every(q => q.status === 'valid'));
    });

    await test('Excel 2: Valid XLS (BIFF8) format', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án đúng', 'Giải thích'],
        ['React dùng Virtual DOM để làm gì?', 'Tối ưu cập nhật DOM thật', 'Lưu DB', 'Tạo CSS', 'Chạy PHP', 'A', 'VDOM tối ưu reconciliation.']
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'DeThi');
      const ab = XLSX.write(wb, { bookType: 'biff8', type: 'array' });
      const res = parseExcelExamFile(ab, 'legacy.xls', ab.byteLength, 'xls');
      assert.equal(res.success, true);
      assert.equal(res.questions.length, 1);
      assert.equal(res.questions[0].correctAnswer, 'A');
      assert.equal(res.questions[0].bloomLevel, 'Chưa phân loại');
    });

    await test('Excel 3 & 4: Vietnamese & English headers', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Question Text', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Answer', 'Explanation'],
        ['What does API stand for?', 'Application Programming Interface', 'Applied Program Input', 'App Process ID', 'None', 'A', 'Standard acronym']
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'EnglishSheet');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'en.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.success, true);
      assert.equal(res.questions[0].correctAnswer, 'A');
      assert.equal(res.questions[0].explanation, 'Standard acronym');
    });

    await test('Excel 5 & 6: Multiple worksheets + Empty rows skipped', () => {
      const wb = XLSX.utils.book_new();
      const wsUnrelated = XLSX.utils.aoa_to_sheet([['Ghi chú', 'Tác giả'], ['Không phải đề thi', 'Admin']]);
      const wsReal = XLSX.utils.aoa_to_sheet([
        ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án đúng'],
        ['', '', '', '', '', ''],
        ['DOM là viết tắt của gì?', 'Document Object Model', 'Data Object Map', 'Disk Output Mode', 'None', 'A'],
        ['', '', '', '', '', '']
      ]);
      XLSX.utils.book_append_sheet(wb, wsUnrelated, 'GhiChu');
      XLSX.utils.book_append_sheet(wb, wsReal, 'CauHoiChinh');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'multi.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.success, true);
      assert.equal(res.selectedSheetName, 'CauHoiChinh');
      assert.equal(res.sheets.length, 2);
      assert.equal(res.questions.length, 1);
    });

    await test('Excel 7: Missing required columns -> error', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([['Họ tên', 'Email'], ['Nguyễn A', 'a@fbu.edu.vn']]);
      XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'badcols.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.success, false);
      assert.ok(res.globalErrors[0].includes('Không tìm thấy cấu trúc cột hợp lệ'));
    });

    await test('Excel 8 & 9: Invalid correct-answer label + Missing answer choices', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án đúng'],
        ['Câu sai đáp án?', '1', '2', '3', '4', 'Z'],
        ['Câu thiếu đáp án D?', '1', '2', '3', '', 'A']
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'badrows.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.success, true);
      assert.equal(res.questions[0].status, 'error');
      assert.ok(res.questions[0].errors.some(e => e.includes('không hợp lệ')));
      assert.equal(res.questions[1].status, 'error');
      assert.ok(res.questions[1].errors.some(e => e.includes('chưa có đủ 4 phương án')));
    });

    await test('Excel 10: Duplicate questions flagged Warning', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([
        ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án đúng'],
        ['Câu hỏi trùng lặp?', 'A1', 'B1', 'C1', 'D1', 'A'],
        ['Câu hỏi trùng lặp?', 'A1', 'B1', 'C1', 'D1', 'A']
      ]);
      XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const res = parseExcelExamFile(ab, 'dup.xlsx', ab.byteLength, 'xlsx');
      assert.equal(res.questions[1].status, 'warning');
      assert.ok(res.questions[1].warnings.some(w => w.includes('trùng')));
    });

    await test('Excel 11 & 12: Empty spreadsheet & Corrupted spreadsheet', () => {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([]);
      XLSX.utils.book_append_sheet(wb, ws, 'Empty');
      const ab = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      const resEmpty = parseExcelExamFile(ab, 'empty.xlsx', ab.byteLength, 'xlsx');
      assert.equal(resEmpty.success, false);
      assert.ok(resEmpty.globalErrors[0].includes('không có dữ liệu'));

      const corruptedBuf = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]).buffer;
      const resCorrupt = parseExcelExamFile(corruptedBuf, 'corrupt.xlsx', 6, 'xlsx');
      assert.equal(resCorrupt.success, false);
    });

    console.log('\n=== INTEGRATION, MANUAL FIX & ROLLBACK TESTS ===');
    await test('Integration: Manual correction turns Error -> Valid & saves to New Exam cleanly', async () => {
      mockStorage.clear();
      const xml = [
        p('Câu 1: Câu ban đầu thiếu đáp án đúng?'),
        p('A. Lựa chọn 1'), p('B. Lựa chọn 2'), p('C. Lựa chọn 3'), p('D. Lựa chọn 4')
      ].join('');
      const buf = await buildTestDocxBuffer(xml);
      const parsed = await parseDocxExamFile(buf, 'manual.docx', buf.byteLength);
      assert.equal(parsed.questions[0].status, 'error');

      // Manual correction: user selects B
      const edited = parsed.questions.map(q => ({
        ...q,
        correctAnswer: 'B',
        detectionMethod: 'manual',
        detectedCorrectCandidates: ['B']
      }));
      const revalidated = normalizeAndValidateQuestions(edited, [], 'word');
      assert.equal(revalidated[0].status, 'valid');
      const stats = computeImportSummary(revalidated);
      assert.equal(stats.valid, 1);

      // Save atomic
      const outcome = StorageModel.bulkImportQuestionsAtomic(revalidated, {
        destinationMode: 'NEW',
        customExamName: 'Đề Kiểm Tra Test',
        sourceFileName: 'manual.docx'
      });
      assert.equal(outcome.result.success, true);
      assert.equal(outcome.result.savedCount, 1);

      // Verify existing 120 seed questions preserved + new question accessible
      assert.equal(StorageModel.getQuestionsByExam('A').length, 60);
      assert.equal(StorageModel.getQuestionsByExam('B').length, 60);
      const newExamQs = ExamController.getQuestionsForExam(outcome.result.destinationExamId);
      assert.equal(newExamQs.length, 1);
      assert.equal(newExamQs[0].correctAnswer, 'B');
      assert.equal(StorageModel.getCustomExams().length, 1);
      assert.equal(StorageModel.getCustomExams()[0].sourceFileName, 'manual.docx');
      assert.equal(StorageModel.getCustomExams()[0].questionCount, 1);
      assert.equal(StorageModel.isExamHeaderMetadataComplete(outcome.result.destinationExamId), false);
      StorageModel.saveExamHeaderMetadata(outcome.result.destinationExamId, {
        examTitle: 'Đề Kiểm Tra Test',
        examCode: 'TEST-01',
        departmentName: 'Bộ môn kiểm thử',
        educationLevel: 'Đại học',
        examType: 'Trắc nghiệm trực tuyến',
        durationMinutes: 45
      });
      assert.equal(StorageModel.isExamHeaderMetadataComplete(outcome.result.destinationExamId), true);
      assert.equal(
        StorageModel.getExamHeaderMetadata(outcome.result.destinationExamId).durationMinutes,
        45
      );
      assert.equal(StorageModel.getExamHeaderMetadata('A').durationMinutes, 60);

      const student = StorageModel.getStudents().find(profile => profile.id !== 'STU_001');
      assert.ok(student);
      const report = ExamController.submitExam(
        student.id,
        outcome.result.destinationExamId,
        newExamQs.map(question => ({
          questionId: question.id,
          selectedOption: question.correctAnswer
        }))
      );
      assert.equal(report.examSet, outcome.result.destinationExamId);
      assert.equal(report.skillScores.find(score => score.skillGroupId === 'G1').currentScore, 100);

      const activeAttempt = ExamTimeService.startOrResumeAttempt({
        student,
        examId: outcome.result.destinationExamId,
        examName: 'Đề Kiểm Tra Test',
        questions: newExamQs
      });
      assert.throws(() => StorageModel.deleteCustomExam('A'), /Không thể xóa Đề A/);
      assert.throws(() => StorageModel.deleteCustomExam('B'), /Không thể xóa Đề A/);
      assert.equal(StorageModel.deleteCustomExam(outcome.result.destinationExamId), 1);
      assert.equal(StorageModel.getCustomExams().length, 0);
      assert.equal(StorageModel.getQuestionsByExam(outcome.result.destinationExamId).length, 0);
      assert.equal(StorageModel.getQuestionsByExam('A').length, 60);
      assert.equal(StorageModel.getQuestionsByExam('B').length, 60);
      assert.equal(ExamTimeService.getActiveExamSetForStudent(student.id), 'A');
      assert.equal(ExamTimeService.loadStore().attempts[activeAttempt.attemptId], undefined);
      assert.equal(StorageModel.getStudentById(student.id).preTestReport.examSet, outcome.result.destinationExamId);
    });

    await test('Integration: Rollback on storage failure prevents partial imports', async () => {
      const beforeCount = StorageModel.getAllQuestions().length;
      const beforeExams = StorageModel.getCustomExams().length;

      const sampleValid = normalizeAndValidateQuestions([
        {
          tempId: 't_rb_1',
          sourceOrder: 1,
          questionText: 'Câu test rollback?',
          options: [
            { label: 'A', text: '1' },
            { label: 'B', text: '2' },
            { label: 'C', text: '3' },
            { label: 'D', text: '4' }
          ],
          correctAnswer: 'A',
          explanation: '',
          detectionMethod: 'manual',
          detectedCorrectCandidates: ['A'],
          status: 'valid',
          errors: [],
          warnings: [],
          skillGroupId: 'G1',
          subSkillId: 'G1.1',
          difficulty: 'Dễ',
          bloomLevel: 'Nhớ',
          selected: true
        }
      ]);

      const failOutcome = StorageModel.bulkImportQuestionsAtomic(sampleValid, {
        destinationMode: 'NEW',
        customExamName: 'Đề Sẽ Bị Rollback',
        sourceFileName: 'fail.xlsx',
        simulateFailure: true
      });

      assert.equal(failOutcome.result.success, false);
      assert.equal(failOutcome.result.rolledBack, true);
      assert.equal(StorageModel.getAllQuestions().length, beforeCount);
      assert.equal(StorageModel.getCustomExams().length, beforeExams);
    });

    await test('Integration: Existing ExamController.submitExam continues working', () => {
      const stu = StorageModel.getStudents()[0];
      const qA = ExamController.getQuestionsForExam('A');
      assert.equal(qA.length, 60);
      const answers = qA.map(q => ({ questionId: q.id, selectedOption: q.correctAnswer }));
      const report = ExamController.submitExam(stu.id, 'A', answers, false);
      assert.equal(report.totalScore, 100);
    });

    console.log(`\nALL TESTS PASSED: ${passed}/${passed} passed.\n`);
  } finally {
    await vite.close();
  }
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
