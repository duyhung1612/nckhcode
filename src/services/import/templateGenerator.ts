// ============================================================================
// SERVICE: TEMPLATE GENERATOR (WORD .DOCX & EXCEL .XLSX)
// Tạo file mẫu thật tương thích 100% với parser của hệ thống để tải xuống
// ============================================================================
import JSZip from 'jszip';
import * as XLSX from 'xlsx';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

interface WordRunSpec {
  text: string;
  bold?: boolean;
  underline?: boolean;
  color?: string;
}

function buildWordParagraphXml(runs: WordRunSpec[]): string {
  const runsXml = runs
    .map(r => {
      const props: string[] = [];
      if (r.bold) props.push('<w:b/>');
      if (r.underline) props.push('<w:u w:val="single"/>');
      if (r.color) props.push(`<w:color w:val="${r.color}"/>`);
      const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(r.text)}</w:t></w:r>`;
    })
    .join('');
  return `<w:p>${runsXml}</w:p>`;
}

/**
 * Tạo Blob file Word (.docx) hợp chuẩn OOXML với hướng dẫn và 3 câu ví dụ minh họa cả 3 cách đánh dấu đáp án:
 * 1) Dấu sao *A.
 * 2) In đậm đáp án (w:b)
 * 3) Gạch chân đáp án (w:u)
 */
export async function createWordTemplateBlob(): Promise<Blob> {
  const zip = new JSZip();

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`;

  const paragraphs: string[] = [
    buildWordParagraphXml([
      { text: 'MẪU ĐỀ THI TRẮC NGHIỆM CHUẨN AZOTA / NCKH FBU (.DOCX)', bold: true, color: '0284C7' }
    ]),
    buildWordParagraphXml([
      { text: 'HƯỚNG DẪN ĐỊNH DẠNG:', bold: true }
    ]),
    buildWordParagraphXml([
      { text: '1. Bắt đầu mỗi câu bằng "Câu 1:", "Câu 1.", "Bài 1:" hoặc "Câu 01:".' }
    ]),
    buildWordParagraphXml([
      { text: '2. Đánh dấu đáp án đúng bằng 1 trong 3 cách: thêm dấu * trước đáp án (*A.), IN ĐẬM đáp án, hoặc GẠCH CHÂN đáp án.' }
    ]),
    buildWordParagraphXml([
      { text: '3. Có thể thêm dòng "Giải thích: ..." ngay dưới 4 phương án A, B, C, D.' }
    ]),
    buildWordParagraphXml([
      { text: '4. Có thể thêm dòng "Mức Bloom: Nhớ | Hiểu | Vận dụng | Phân tích" trong mỗi câu; nếu bỏ trống, câu sẽ được đánh dấu Chưa phân loại để chọn trong Preview.' }
    ]),
    buildWordParagraphXml([{ text: '' }]),

    // Ví dụ 1: Dùng dấu *
    buildWordParagraphXml([
      { text: 'Câu 1: ', bold: true },
      { text: 'HTML là viết tắt của cụm từ tiếng Anh nào sau đây? (Ví dụ đánh dấu đáp án bằng dấu *)' }
    ]),
    buildWordParagraphXml([{ text: 'Mức Bloom: Nhớ' }]),
    buildWordParagraphXml([{ text: '*A. Hyper Text Markup Language' }]),
    buildWordParagraphXml([{ text: 'B. High Text Machine Language' }]),
    buildWordParagraphXml([{ text: 'C. Hyper Transfer Markup Language' }]),
    buildWordParagraphXml([{ text: 'D. Home Tool Markup Language' }]),
    buildWordParagraphXml([
      { text: 'Giải thích: HTML là ngôn ngữ đánh dấu siêu văn bản chuẩn dùng để tạo cấu trúc trang web.' }
    ]),
    buildWordParagraphXml([{ text: '' }]),

    // Ví dụ 2: Dùng In đậm (Bold)
    buildWordParagraphXml([
      { text: 'Câu 2. ', bold: true },
      { text: 'CSS chủ yếu được sử dụng để làm gì trong phát triển Frontend? (Ví dụ đánh dấu đáp án bằng IN ĐẬM)' }
    ]),
    buildWordParagraphXml([{ text: 'Mức Bloom: Hiểu' }]),
    buildWordParagraphXml([{ text: 'A. Quản lý và truy vấn cơ sở dữ liệu quan hệ' }]),
    buildWordParagraphXml([{ text: 'B. Định dạng giao diện, màu sắc và bố cục trang web', bold: true }]),
    buildWordParagraphXml([{ text: 'C. Thiết lập máy chủ web và cân bằng tải' }]),
    buildWordParagraphXml([{ text: 'D. Biên dịch mã nguồn JavaScript sang mã máy' }]),
    buildWordParagraphXml([
      { text: 'Giải thích: Cascading Style Sheets (CSS) chịu trách nhiệm trình bày và bố cục giao diện người dùng.' }
    ]),
    buildWordParagraphXml([{ text: '' }]),

    // Ví dụ 3: Dùng Gạch chân (Underline)
    buildWordParagraphXml([
      { text: 'Câu 3: ', bold: true },
      { text: 'Cơ chế nào trong JavaScript hiện đại giúp xử lý tác vụ bất đồng bộ rõ ràng hơn callback lồng nhau? (Ví dụ đánh dấu bằng GẠCH CHÂN)' }
    ]),
    buildWordParagraphXml([{ text: 'Mức Bloom: Vận dụng' }]),
    buildWordParagraphXml([{ text: 'A. Chỉ sử dụng vòng lặp for đồng bộ' }]),
    buildWordParagraphXml([{ text: 'B. Dùng lệnh goto để nhảy khối mã' }]),
    buildWordParagraphXml([{ text: 'C. Promise và async/await', underline: true }]),
    buildWordParagraphXml([{ text: 'D. Biến toàn cục var' }]),
    buildWordParagraphXml([
      { text: 'Giải thích: Promise cùng cú pháp async/await giúp viết code bất đồng bộ dễ đọc và dễ bắt lỗi qua try/catch.' }
    ])
  ];

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphs.join('\n    ')}
    <w:sectPr/>
  </w:body>
</w:document>`;

  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', rootRelsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/document.xml', documentXml);

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
}

/**
 * Tải xuống file Word mẫu (.docx)
 */
export async function downloadWordTemplate(): Promise<void> {
  const blob = await createWordTemplateBlob();
  triggerBlobDownload(blob, 'Mau_De_Thi_FBU_Azota.docx');
}

/**
 * Tạo Workbook Excel (.xlsx) mẫu có Sheet câu hỏi + Sheet hướng dẫn
 */
export function createExcelTemplateWorkbook(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  const questionRows = [
    ['Câu hỏi', 'A', 'B', 'C', 'D', 'Đáp án đúng', 'Giải thích', 'Nhóm kỹ năng', 'Mức Bloom', 'Độ khó'],
    [
      'HTML là gì?',
      'Hyper Text Markup Language',
      'High Text Machine Language',
      'Hyper Transfer Markup Language',
      'Home Tool Markup Language',
      'A',
      'HTML là ngôn ngữ đánh dấu siêu văn bản.',
      'G1',
      'Nhớ',
      'Dễ'
    ],
    [
      'Trong JavaScript ES6, từ khóa nào dùng để khai báo hằng số không thể gán lại tham chiếu?',
      'var',
      'let',
      'const',
      'static',
      'C',
      'const khai báo biến có phạm vi block-scope và không cho phép gán lại giá trị tham chiếu.',
      'G2',
      'Hiểu',
      'Dễ'
    ],
    [
      'Hook nào trong React dùng để xử lý side-effect như gọi API sau khi component render?',
      'useState',
      'useEffect',
      'useMemo',
      'useId',
      'B',
      'useEffect cho phép đồng bộ component với hệ thống bên ngoài hoặc gọi API bất đồng bộ.',
      'G3',
      'Vận dụng',
      'Trung bình'
    ]
  ];

  const wsQuestions = XLSX.utils.aoa_to_sheet(questionRows);
  wsQuestions['!cols'] = [
    { wch: 48 },
    { wch: 28 },
    { wch: 28 },
    { wch: 28 },
    { wch: 28 },
    { wch: 14 },
    { wch: 46 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 }
  ];

  const guideRows = [
    ['HƯỚNG DẪN CHUẨN BỊ FILE EXCEL IMPORT ĐỀ THI (.XLSX / .XLS)'],
    ['Cột', 'Bắt buộc', 'Mô tả & Quy ước hợp lệ'],
    ['Câu hỏi', 'Có', 'Nội dung đề bài câu hỏi (chấp nhận cả tiêu đề: Câu hỏi, Nội dung câu hỏi, Question, Question Text).'],
    ['A, B, C, D', 'Có', 'Nội dung 4 phương án trả lời tương ứng (chấp nhận: A..D, Đáp án A..D, Option A..D).'],
    ['Đáp án đúng', 'Có', 'Chỉ nhập 1 ký tự: A, B, C hoặc D (chấp nhận tiêu đề: Đáp án đúng, Đáp án, Correct Answer, Answer Key).'],
    ['Giải thích', 'Không', 'Giải thích đáp án hiển thị trong ngân hàng đề (chấp nhận: Giải thích, Explanation).'],
    ['Nhóm kỹ năng', 'Không', 'Mã nhóm G1..G6 trong khung năng lực FBU. Nếu bỏ trống sẽ mặc định G1 và có thể sửa trong màn hình Preview.'],
    ['Mức Bloom', 'Không', 'Nhớ | Hiểu | Vận dụng | Phân tích. Nếu thiếu hoặc không hợp lệ, câu được đánh dấu Chưa phân loại để tránh tự gán sai mức.'],
    ['Độ khó', 'Không', 'Dễ | Trung bình | Khó (mặc định: Trung bình).']
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 20 }, { wch: 12 }, { wch: 76 }];

  XLSX.utils.book_append_sheet(wb, wsQuestions, 'CauHoi_Mau');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'HuongDan');

  return wb;
}

/**
 * Tải xuống file Excel mẫu (.xlsx)
 */
export function downloadExcelTemplate(): void {
  const wb = createExcelTemplateWorkbook();
  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  triggerBlobDownload(blob, 'Mau_De_Thi_FBU_Azota.xlsx');
}
