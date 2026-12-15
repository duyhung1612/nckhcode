// ============================================================================
// SERVICE: DOCX OOXML PARSER (AZOTA-STYLE)
// Phân tích trực tiếp WordprocessingML (word/document.xml, styles.xml, numbering.xml)
// Hỗ trợ: *A., In đậm (w:b), Gạch chân (w:u), Bảng (w:tbl), Cảnh báo ảnh/OMML
// ============================================================================
import JSZip from 'jszip';
import {
  ExamImportParseResult,
  ImportedOption,
  NormalizedImportedQuestion
} from '../../models/examImportTypes';
import { BloomLevel } from '../../models/types';
import { normalizeAndValidateQuestions } from './questionNormalizer';

interface DocxRunSegment {
  text: string;
  isBold: boolean;
  isUnderlined: boolean;
}

interface DocxLine {
  segments: DocxRunSegment[];
  fullText: string;
  hasImage: boolean;
  hasFormula: boolean;
  fromTable: boolean;
}

interface StyleFormatInfo {
  isBold?: boolean;
  isUnderlined?: boolean;
}

interface NumberingLevelInfo {
  numFmt: string;
  lvlText: string;
  start: number;
}

function parseXmlString(xml: string): Document {
  if (typeof DOMParser === 'undefined') {
    throw new Error('Môi trường hiện tại không hỗ trợ DOMParser để đọc tài liệu XML.');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const parseError = doc.getElementsByTagName('parsererror');
  if (parseError && parseError.length > 0) {
    throw new Error('Không thể đọc nội dung tài liệu Word.');
  }
  return doc;
}

function getLocalName(node: Node): string {
  const el = node as Element;
  if (el.localName) return el.localName;
  const name = el.nodeName || '';
  const idx = name.indexOf(':');
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function getAttr(el: Element, localAttrName: string): string | null {
  return (
    el.getAttribute(`w:${localAttrName}`) ??
    el.getAttribute(localAttrName) ??
    el.getAttributeNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', localAttrName)
  );
}

function findDirectChildren(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1 && getLocalName(child) === localName) {
      result.push(child as Element);
    }
  }
  return result;
}

function findDirectChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1 && getLocalName(child) === localName) {
      return child as Element;
    }
  }
  return null;
}

function hasDescendantByLocalName(root: Element, targets: Set<string>): boolean {
  for (let i = 0; i < root.childNodes.length; i++) {
    const child = root.childNodes[i];
    if (child.nodeType === 1) {
      const el = child as Element;
      if (targets.has(getLocalName(el))) return true;
      if (hasDescendantByLocalName(el, targets)) return true;
    }
  }
  return false;
}

function extractMathText(el: Element): string {
  let out = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 3) {
      out += child.nodeValue || '';
    } else if (child.nodeType === 1) {
      const childEl = child as Element;
      const ln = getLocalName(childEl);
      if (ln === 't') {
        out += childEl.textContent || '';
      } else {
        out += extractMathText(childEl);
      }
    }
  }
  return out;
}

function readRPrFormat(rPr: Element | null, stylesMap: Map<string, StyleFormatInfo>): StyleFormatInfo {
  if (!rPr) return {};
  let isBold: boolean | undefined;
  let isUnderlined: boolean | undefined;

  const rStyleEl = findDirectChild(rPr, 'rStyle');
  if (rStyleEl) {
    const styleId = getAttr(rStyleEl, 'val');
    if (styleId && stylesMap.has(styleId)) {
      const base = stylesMap.get(styleId)!;
      if (base.isBold !== undefined) isBold = base.isBold;
      if (base.isUnderlined !== undefined) isUnderlined = base.isUnderlined;
    }
  }

  const bEl = findDirectChild(rPr, 'b');
  if (bEl) {
    const val = getAttr(bEl, 'val');
    isBold = val === null ? true : val !== '0' && val.toLowerCase() !== 'false';
  }

  const uEl = findDirectChild(rPr, 'u');
  if (uEl) {
    const val = getAttr(uEl, 'val');
    isUnderlined =
      val === null
        ? true
        : val.toLowerCase() !== 'none' && val !== '0' && val.toLowerCase() !== 'false';
  }

  return { isBold, isUnderlined };
}

function parseStylesXml(xml: string | null): Map<string, StyleFormatInfo> {
  const map = new Map<string, StyleFormatInfo>();
  if (!xml) return map;
  try {
    const doc = parseXmlString(xml);
    const root = doc.documentElement;
    if (!root) return map;
    const styleEls = findDirectChildren(root, 'style');
    for (const styleEl of styleEls) {
      const styleId = getAttr(styleEl, 'styleId');
      if (!styleId) continue;
      const rPr = findDirectChild(styleEl, 'rPr');
      if (rPr) {
        map.set(styleId, readRPrFormat(rPr, map));
      }
    }
  } catch {
    // Ignore malformed optional styles.xml
  }
  return map;
}

function parseNumberingXml(xml: string | null): {
  numToAbstract: Map<string, string>;
  abstractLevels: Map<string, Map<number, NumberingLevelInfo>>;
} {
  const numToAbstract = new Map<string, string>();
  const abstractLevels = new Map<string, Map<number, NumberingLevelInfo>>();
  if (!xml) return { numToAbstract, abstractLevels };

  try {
    const doc = parseXmlString(xml);
    const root = doc.documentElement;
    if (!root) return { numToAbstract, abstractLevels };

    for (const absEl of findDirectChildren(root, 'abstractNum')) {
      const absId = getAttr(absEl, 'abstractNumId');
      if (!absId) continue;
      const lvlMap = new Map<number, NumberingLevelInfo>();
      for (const lvlEl of findDirectChildren(absEl, 'lvl')) {
        const ilvl = parseInt(getAttr(lvlEl, 'ilvl') || '0', 10);
        const numFmtEl = findDirectChild(lvlEl, 'numFmt');
        const lvlTextEl = findDirectChild(lvlEl, 'lvlText');
        const startEl = findDirectChild(lvlEl, 'start');
        lvlMap.set(ilvl, {
          numFmt: (numFmtEl && getAttr(numFmtEl, 'val')) || 'decimal',
          lvlText: (lvlTextEl && getAttr(lvlTextEl, 'val')) || '%1.',
          start: parseInt((startEl && getAttr(startEl, 'val')) || '1', 10) || 1
        });
      }
      abstractLevels.set(absId, lvlMap);
    }

    for (const numEl of findDirectChildren(root, 'num')) {
      const numId = getAttr(numEl, 'numId');
      const absRefEl = findDirectChild(numEl, 'abstractNumId');
      const absId = absRefEl ? getAttr(absRefEl, 'val') : null;
      if (numId && absId) {
        numToAbstract.set(numId, absId);
      }
    }
  } catch {
    // Ignore malformed optional numbering.xml
  }

  return { numToAbstract, abstractLevels };
}

function formatNumberingPrefix(numFmt: string, lvlText: string, index: number): string {
  let token = String(index);
  if (numFmt === 'upperLetter') {
    const code = 64 + ((index - 1) % 26) + 1;
    token = String.fromCharCode(code);
  } else if (numFmt === 'lowerLetter') {
    const code = 96 + ((index - 1) % 26) + 1;
    token = String.fromCharCode(code);
  }
  const formatted = (lvlText || '%1.').replace(/%\d+/g, token);
  return formatted.endsWith(' ') ? formatted : `${formatted} `;
}

function extractLinesFromParagraph(
  pEl: Element,
  stylesMap: Map<string, StyleFormatInfo>,
  numberingInfo: ReturnType<typeof parseNumberingXml>,
  numberingCounters: Map<string, number>,
  fromTable: boolean
): DocxLine[] {
  const pPr = findDirectChild(pEl, 'pPr');
  let pStyleFmt: StyleFormatInfo = {};
  let listPrefix = '';

  if (pPr) {
    const pStyleEl = findDirectChild(pPr, 'pStyle');
    const styleId = pStyleEl ? getAttr(pStyleEl, 'val') : null;
    if (styleId && stylesMap.has(styleId)) {
      pStyleFmt = stylesMap.get(styleId)!;
    }

    const pRPr = findDirectChild(pPr, 'rPr');
    if (pRPr) {
      const pRunFmt = readRPrFormat(pRPr, stylesMap);
      pStyleFmt = {
        isBold: pRunFmt.isBold ?? pStyleFmt.isBold,
        isUnderlined: pRunFmt.isUnderlined ?? pStyleFmt.isUnderlined
      };
    }

    const numPr = findDirectChild(pPr, 'numPr');
    if (numPr) {
      const numIdEl = findDirectChild(numPr, 'numId');
      const ilvlEl = findDirectChild(numPr, 'ilvl');
      const numId = numIdEl ? getAttr(numIdEl, 'val') : null;
      const ilvl = ilvlEl ? parseInt(getAttr(ilvlEl, 'val') || '0', 10) : 0;
      if (numId && numId !== '0') {
        const absId = numberingInfo.numToAbstract.get(numId);
        const lvl = absId ? numberingInfo.abstractLevels.get(absId)?.get(ilvl) : undefined;
        if (lvl && (lvl.numFmt === 'upperLetter' || lvl.numFmt === 'lowerLetter' || lvl.numFmt === 'decimal')) {
          const counterKey = `${numId}:${ilvl}`;
          const nextVal = (numberingCounters.get(counterKey) ?? lvl.start - 1) + 1;
          numberingCounters.set(counterKey, nextVal);
          listPrefix = formatNumberingPrefix(lvl.numFmt, lvl.lvlText, nextVal);
        }
      }
    }
  }

  const lineBuilders: DocxRunSegment[][] = [[]];
  let hasImage = hasDescendantByLocalName(pEl, new Set(['drawing', 'pict', 'imagedata', 'blip']));
  let hasFormula = hasDescendantByLocalName(pEl, new Set(['oMath', 'oMathPara']));

  const pushSegment = (text: string, isBold: boolean, isUnderlined: boolean) => {
    if (!text) return;
    const currentLine = lineBuilders[lineBuilders.length - 1];
    const last = currentLine[currentLine.length - 1];
    if (last && last.isBold === isBold && last.isUnderlined === isUnderlined) {
      last.text += text;
    } else {
      currentLine.push({ text, isBold, isUnderlined });
    }
  };

  if (listPrefix) {
    pushSegment(listPrefix, Boolean(pStyleFmt.isBold), Boolean(pStyleFmt.isUnderlined));
  }

  const walkNode = (node: Element) => {
    const ln = getLocalName(node);
    if (ln === 'r') {
      const rPr = findDirectChild(node, 'rPr');
      const rFmt = readRPrFormat(rPr, stylesMap);
      const isBold = rFmt.isBold ?? Boolean(pStyleFmt.isBold);
      const isUnderlined = rFmt.isUnderlined ?? Boolean(pStyleFmt.isUnderlined);

      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType !== 1) continue;
        const childEl = child as Element;
        const childLn = getLocalName(childEl);
        if (childLn === 't' || childLn === 'delText') {
          pushSegment(childEl.textContent || '', isBold, isUnderlined);
        } else if (childLn === 'tab') {
          pushSegment(' ', isBold, isUnderlined);
        } else if (childLn === 'br' || childLn === 'cr') {
          lineBuilders.push([]);
        } else if (childLn === 'drawing' || childLn === 'pict') {
          hasImage = true;
        }
      }
      return;
    }

    if (ln === 'oMath' || ln === 'oMathPara') {
      hasFormula = true;
      const mText = extractMathText(node).trim();
      if (mText) {
        pushSegment(` ${mText} `, Boolean(pStyleFmt.isBold), Boolean(pStyleFmt.isUnderlined));
      }
      return;
    }

    if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins') {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType === 1) {
          walkNode(child as Element);
        }
      }
    }
  };

  for (let i = 0; i < pEl.childNodes.length; i++) {
    const child = pEl.childNodes[i];
    if (child.nodeType === 1) {
      walkNode(child as Element);
    }
  }

  return lineBuilders.map((segments, idx) => ({
    segments,
    fullText: segments.map(s => s.text).join('').replace(/\u00A0/g, ' '),
    hasImage: idx === 0 ? hasImage : false,
    hasFormula: idx === 0 ? hasFormula : false,
    fromTable
  }));
}

function getRangeFormatFlags(segments: DocxRunSegment[], start: number, end: number): {
  isBold: boolean;
  isUnderlined: boolean;
} {
  let offset = 0;
  let totalVisible = 0;
  let boldVisible = 0;
  let underlinedVisible = 0;

  for (const seg of segments) {
    const segStart = offset;
    const segEnd = offset + seg.text.length;
    offset = segEnd;

    const overlapStart = Math.max(start, segStart);
    const overlapEnd = Math.min(end, segEnd);
    if (overlapEnd <= overlapStart) continue;

    const slice = seg.text.slice(overlapStart - segStart, overlapEnd - segStart);
    const visibleLen = slice.replace(/\s+/g, '').length;
    if (visibleLen === 0) continue;

    totalVisible += visibleLen;
    if (seg.isBold) boldVisible += visibleLen;
    if (seg.isUnderlined) underlinedVisible += visibleLen;
  }

  if (totalVisible === 0) {
    return { isBold: false, isUnderlined: false };
  }

  return {
    isBold: boldVisible / totalVisible >= 0.6,
    isUnderlined: underlinedVisible / totalVisible >= 0.5
  };
}

function sliceLine(line: DocxLine, start: number, end: number): {
  text: string;
  segments: DocxRunSegment[];
} {
  const newSegments: DocxRunSegment[] = [];
  let offset = 0;
  for (const seg of line.segments) {
    const segStart = offset;
    const segEnd = offset + seg.text.length;
    offset = segEnd;
    const overlapStart = Math.max(start, segStart);
    const overlapEnd = Math.min(end, segEnd);
    if (overlapEnd > overlapStart) {
      newSegments.push({
        text: seg.text.slice(overlapStart - segStart, overlapEnd - segStart),
        isBold: seg.isBold,
        isUnderlined: seg.isUnderlined
      });
    }
  }
  return {
    text: line.fullText.slice(start, end),
    segments: newSegments
  };
}

interface DetectedInlineOption {
  label: string;
  hasAsterisk: boolean;
  text: string;
  labelBold: boolean;
  bodyBold: boolean;
  isUnderlined: boolean;
  rawSegments: DocxRunSegment[];
}

const OPTION_START_REGEX = /^\s*(\*?)\s*([A-F])\s*[.)]\s*(.*)$/;
const INLINE_OPTION_FINDER = /(?:^|\s)(\*?)\s*([A-F])\s*[.)]\s+/g;

/**
 * Tách một dòng thành nhiều phương án nếu có chuỗi phương án liên tiếp (VD: *A. foo   B. bar   C. baz)
 * Không tách nhầm nếu chữ "A." hoặc "B." xuất hiện đơn lẻ giữa câu hỏi.
 */
function trySplitInlineOptions(line: DocxLine): DetectedInlineOption[] | null {
  const text = line.fullText;
  const trimmed = text.trim();
  if (!trimmed) return null;

  // Tìm tất cả ứng viên nhãn A-F đứng đầu dòng hoặc sau khoảng trắng
  const matches: {
    matchIndex: number;
    labelStart: number;
    bodyStart: number;
    hasAsterisk: boolean;
    label: string;
  }[] = [];

  INLINE_OPTION_FINDER.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = INLINE_OPTION_FINDER.exec(text)) !== null) {
    const leadingSpaceLen = m[0].startsWith(' ') || m[0].startsWith('\t') ? 1 : 0;
    const labelStart = m.index + leadingSpaceLen;
    matches.push({
      matchIndex: m.index,
      labelStart,
      bodyStart: m.index + m[0].length,
      hasAsterisk: m[1] === '*',
      label: m[2].toUpperCase()
    });
  }

  // Trường hợp dòng chỉ có 1 phương án bắt đầu ngay đầu dòng: "A. text" hoặc "*B) text"
  const singleStart = OPTION_START_REGEX.exec(text);
  if (matches.length <= 1 && singleStart) {
    // Nếu chỉ có "A. " không kèm B., cần đảm bảo hợp lệ ở bước gọi (bối cảnh phương án)
    const label = singleStart[2].toUpperCase();
    const hasAsterisk = singleStart[1] === '*';
    const bodyText = singleStart[3].trim();
    const prefixEnd = text.length - singleStart[3].length;
    const labelFmt = getRangeFormatFlags(line.segments, 0, prefixEnd);
    const bodyFmt = getRangeFormatFlags(line.segments, prefixEnd, text.length);

    return [
      {
        label,
        hasAsterisk,
        text: bodyText,
        labelBold: labelFmt.isBold,
        bodyBold: bodyFmt.isBold,
        isUnderlined: labelFmt.isUnderlined || bodyFmt.isUnderlined,
        rawSegments: sliceLine(line, prefixEnd, text.length).segments
      }
    ];
  }

  // Nếu có >= 2 phương án trên cùng 1 dòng: phải bắt đầu bằng chuỗi hợp lệ (A->B, C->D...)
  if (matches.length >= 2) {
    const first = matches[0];
    const second = matches[1];
    // Kiểm tra tiến trình chữ cái liên tiếp (A->B hoặc C->D) và đứng gần đầu dòng
    const isSequential = second.label.charCodeAt(0) === first.label.charCodeAt(0) + 1;
    const startsNearLineBeginning = text.slice(0, first.labelStart).trim().length === 0;
    if (isSequential && startsNearLineBeginning) {
      const filtered: typeof matches = [first];
      for (let i = 1; i < matches.length; i++) {
        const prev = filtered[filtered.length - 1];
        if (matches[i].label.charCodeAt(0) === prev.label.charCodeAt(0) + 1) {
          filtered.push(matches[i]);
        }
      }

      if (filtered.length >= 2) {
        return filtered.map((cur, idx) => {
          const endIdx = idx < filtered.length - 1 ? filtered[idx + 1].labelStart : text.length;
          const labelFmt = getRangeFormatFlags(line.segments, cur.labelStart, cur.bodyStart);
          const bodyFmt = getRangeFormatFlags(line.segments, cur.bodyStart, endIdx);
          return {
            label: cur.label,
            hasAsterisk: cur.hasAsterisk,
            text: text.slice(cur.bodyStart, endIdx).trim(),
            labelBold: labelFmt.isBold,
            bodyBold: bodyFmt.isBold,
            isUnderlined: labelFmt.isUnderlined || bodyFmt.isUnderlined,
            rawSegments: sliceLine(line, cur.bodyStart, endIdx).segments
          };
        });
      }
    }
  }

  return null;
}

const QUESTION_HEADER_REGEX = /^\s*(?:Câu(?:\s+hỏi)?|Bài)\s*(?:(\d+)\s*[:.)-]|[:.])\s*(.*)$/i;
const EXPLANATION_REGEX = /^\s*(?:Giải\s*thích|Lời\s*giải|Hướng\s*dẫn(?:\s+giải)?|Explanation)\s*[:.]\s*(.*)$/i;
const ANSWER_KEY_LINE_REGEX = /^\s*(?:Đáp\s*án(?:\s+đúng)?|Correct\s*Answer|Answer(?:\s+Key)?)\s*[:.]\s*\*?\s*([A-F])\b(.*)$/i;

function isPlausibleOptionSequence(options: DetectedInlineOption[]): boolean {
  if (options.length === 0) return false;
  // Chuỗi đáp án thường bắt đầu từ A (hoặc chứa ít nhất A + B)
  if (options[0].label !== 'A') return false;
  for (let i = 1; i < options.length; i++) {
    const prev = options[i - 1].label.charCodeAt(0);
    const cur = options[i].label.charCodeAt(0);
    if (cur <= prev || cur - prev > 2) return false;
  }
  return true;
}

function appendWrappedOptionText(opt: DetectedInlineOption, extraLine: DocxLine) {
  const extraTrimmed = extraLine.fullText.trim();
  if (!extraTrimmed) return;
  opt.text = opt.text ? `${opt.text}\n${extraTrimmed}` : extraTrimmed;
  const extraFmt = getRangeFormatFlags(extraLine.segments, 0, extraLine.fullText.length);
  opt.bodyBold = opt.bodyBold || extraFmt.isBold;
  opt.isUnderlined = opt.isUnderlined || extraFmt.isUnderlined;
}

function normalizeBloomValue(value: string): BloomLevel {
  const norm = value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
  if (norm.includes('nho') || norm.includes('remember')) return 'Nhớ';
  if (norm.includes('hieu') || norm.includes('understand')) return 'Hiểu';
  if (norm.includes('van dung') || norm.includes('apply')) return 'Vận dụng';
  if (norm.includes('phan tich') || norm.includes('analyze')) return 'Phân tích';
  return 'Chưa phân loại';
}

interface RawParsedQuestionBlock {
  sourceOrder: number;
  displayNumber?: string;
  missingNumber: boolean;
  stemLines: string[];
  options: DetectedInlineOption[];
  explanationLines: string[];
  explicitAnswerKey?: string;
  hasImage: boolean;
  hasFormula: boolean;
}

function finalizeQuestionFormatting(block: RawParsedQuestionBlock): NormalizedImportedQuestion {
  const asteriskCandidates = block.options.filter(o => o.hasAsterisk).map(o => o.label);
  const underlineCandidates = block.options.filter(o => o.isUnderlined).map(o => o.label);
  const bodyBoldCandidates = block.options.filter(o => o.bodyBold).map(o => o.label);
  const labelBoldCandidates = block.options.filter(o => o.labelBold).map(o => o.label);

  let detectedCandidates: string[] = [];
  let detectionMethod: NormalizedImportedQuestion['detectionMethod'] = 'none';

  // Phương pháp 1: Dấu sao *
  if (asteriskCandidates.length > 0) {
    detectedCandidates = asteriskCandidates;
    detectionMethod = asteriskCandidates.length === 1 ? 'asterisk' : 'multiple';
  }
  // Phương pháp 2: Gạch chân (w:u)
  else if (underlineCandidates.length > 0 && underlineCandidates.length < block.options.length) {
    detectedCandidates = underlineCandidates;
    detectionMethod = underlineCandidates.length === 1 ? 'underline' : 'multiple';
  }
  // Phương pháp 3a: In đậm nội dung đáp án (w:b)
  else if (bodyBoldCandidates.length > 0 && bodyBoldCandidates.length < block.options.length) {
    detectedCandidates = bodyBoldCandidates;
    detectionMethod = bodyBoldCandidates.length === 1 ? 'bold' : 'multiple';
  }
  // Phương pháp 3b: Chỉ in đậm nhãn A./B. một số đáp án (không in đậm cả 4 nhãn)
  else if (labelBoldCandidates.length > 0 && labelBoldCandidates.length < block.options.length) {
    detectedCandidates = labelBoldCandidates;
    detectionMethod = labelBoldCandidates.length === 1 ? 'bold' : 'multiple';
  }
  // Nếu tất cả đều gạch chân hoặc tất cả nội dung đáp án đều in đậm
  else if (underlineCandidates.length === block.options.length && block.options.length > 1) {
    detectedCandidates = underlineCandidates;
    detectionMethod = 'multiple';
  } else if (bodyBoldCandidates.length === block.options.length && block.options.length > 1) {
    detectedCandidates = bodyBoldCandidates;
    detectionMethod = 'multiple';
  }

  // Nếu có dòng "Đáp án đúng: X" đi kèm và chưa phát hiện mâu thuẫn
  if (block.explicitAnswerKey) {
    if (detectedCandidates.length === 0) {
      detectedCandidates = [block.explicitAnswerKey];
      detectionMethod = 'column';
    } else if (!detectedCandidates.includes(block.explicitAnswerKey)) {
      detectedCandidates = Array.from(new Set([...detectedCandidates, block.explicitAnswerKey]));
      detectionMethod = 'multiple';
    }
  }

  const normalizedOptions: ImportedOption[] = block.options.map(o => ({
    label: o.label,
    text: o.text,
    isBold: o.bodyBold || o.labelBold,
    isUnderlined: o.isUnderlined,
    hasAsterisk: o.hasAsterisk
  }));

  let bloomLevel: BloomLevel = 'Chưa phân loại';
  const questionLines = block.stemLines.filter(line => {
    const bloomMatch = line.match(/^\s*(?:mức\s*bloom|bloom(?:\s*level)?)\s*:\s*(.+)$/i);
    if (!bloomMatch) return true;
    bloomLevel = normalizeBloomValue(bloomMatch[1]);
    return false;
  });

  const warnings: string[] = [];
  if (block.missingNumber) {
    warnings.push('Câu hỏi bị thiếu số thứ tự trong file Word (đã tự động khôi phục theo cấu trúc).');
  }
  if (block.hasImage) {
    warnings.push('Câu hỏi có chứa hình ảnh/sơ đồ không thể trích xuất tự động, vui lòng kiểm tra lại.');
  }
  if (block.hasFormula) {
    warnings.push('Câu hỏi có chứa công thức toán học (OMML), vui lòng kiểm tra lại ký hiệu hiển thị.');
  }

  return {
    tempId: `doc_${Date.now()}_${block.sourceOrder}`,
    sourceOrder: block.sourceOrder,
    displayNumber: block.displayNumber || String(block.sourceOrder),
    questionText: questionLines.join('\n').trim(),
    options: normalizedOptions,
    correctAnswer: detectedCandidates.length === 1 ? detectedCandidates[0] : '',
    explanation: block.explanationLines.join('\n').trim(),
    detectionMethod,
    detectedCorrectCandidates: detectedCandidates,
    status: 'valid',
    errors: [],
    warnings,
    skillGroupId: 'G1',
    subSkillId: 'G1.1',
    difficulty: 'Trung bình',
    bloomLevel,
    selected: true
  };
}

/**
 * Thử nhận diện bảng Word có dạng cấu trúc cột chuẩn (Câu hỏi | A | B | C | D | Đáp án | Giải thích)
 */
function tryParseStructuredExamTable(
  tblEl: Element,
  stylesMap: Map<string, StyleFormatInfo>,
  numberingInfo: ReturnType<typeof parseNumberingXml>,
  numberingCounters: Map<string, number>
): RawParsedQuestionBlock[] | null {
  const rows = findDirectChildren(tblEl, 'tr');
  if (rows.length < 2) return null;

  const rowTexts = rows.map(row =>
    findDirectChildren(row, 'tc').map(cell => {
      const ps = findDirectChildren(cell, 'p');
      const lines = ps.flatMap(p =>
        extractLinesFromParagraph(p, stylesMap, numberingInfo, numberingCounters, true)
      );
      return {
        text: lines.map(l => l.fullText.trim()).filter(Boolean).join('\n'),
        lines,
        hasImage: lines.some(l => l.hasImage),
        hasFormula: lines.some(l => l.hasFormula)
      };
    })
  );

  const header = rowTexts[0].map(c => c.text.toLowerCase().trim());
  const qIdx = header.findIndex(h => h.includes('câu hỏi') || h.includes('question') || h === 'nội dung');
  const aIdx = header.findIndex(h => h === 'a' || h === 'đáp án a');
  const bIdx = header.findIndex(h => h === 'b' || h === 'đáp án b');
  if (qIdx === -1 || aIdx === -1 || bIdx === -1) return null;

  const cIdx = header.findIndex(h => h === 'c' || h === 'đáp án c');
  const dIdx = header.findIndex(h => h === 'd' || h === 'đáp án d');
  const keyIdx = header.findIndex(h => h.includes('đáp án đúng') || h.includes('correct') || h === 'đáp án');
  const expIdx = header.findIndex(h => h.includes('giải thích') || h.includes('explanation'));

  const blocks: RawParsedQuestionBlock[] = [];
  for (let r = 1; r < rowTexts.length; r++) {
    const cells = rowTexts[r];
    const qText = cells[qIdx]?.text?.trim() || '';
    if (!qText) continue;

    const opts: DetectedInlineOption[] = [];
    const optMap: [string, number][] = [
      ['A', aIdx],
      ['B', bIdx],
      ['C', cIdx],
      ['D', dIdx]
    ];
    for (const [label, idx] of optMap) {
      if (idx >= 0 && cells[idx]) {
        const cell = cells[idx];
        const fmt = cell.lines[0]
          ? getRangeFormatFlags(cell.lines[0].segments, 0, cell.lines[0].fullText.length)
          : { isBold: false, isUnderlined: false };
        opts.push({
          label,
          hasAsterisk: cell.text.startsWith('*'),
          text: cell.text.replace(/^\*\s*/, '').trim(),
          labelBold: false,
          bodyBold: fmt.isBold,
          isUnderlined: fmt.isUnderlined,
          rawSegments: []
        });
      }
    }

    const ansRaw = keyIdx >= 0 && cells[keyIdx] ? cells[keyIdx].text.trim().toUpperCase() : '';
    const ansMatch = ansRaw.match(/([A-D])/);

    blocks.push({
      sourceOrder: blocks.length + 1,
      displayNumber: String(blocks.length + 1),
      missingNumber: false,
      stemLines: [qText],
      options: opts,
      explanationLines: expIdx >= 0 && cells[expIdx]?.text ? [cells[expIdx].text] : [],
      explicitAnswerKey: ansMatch ? ansMatch[1] : undefined,
      hasImage: cells.some(c => c.hasImage),
      hasFormula: cells.some(c => c.hasFormula)
    });
  }

  return blocks;
}

/**
 * Hàm parse chính dành cho file Word (.docx)
 */
export async function parseDocxExamFile(
  buffer: ArrayBuffer,
  fileName: string,
  fileSize: number,
  existingQuestionTexts: string[] = []
): Promise<ExamImportParseResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không thể đọc nội dung tài liệu Word. File có thể bị hỏng hoặc sai định dạng .docx.'],
      globalWarnings: []
    };
  }

  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không thể đọc nội dung tài liệu Word (thiếu word/document.xml).'],
      globalWarnings: []
    };
  }

  let docXml: string;
  try {
    docXml = await docEntry.async('string');
  } catch {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không thể giải mã nội dung XML bên trong file Word.'],
      globalWarnings: []
    };
  }

  const stylesXml = (await zip.file('word/styles.xml')?.async('string')) || null;
  const numberingXml = (await zip.file('word/numbering.xml')?.async('string')) || null;
  const stylesMap = parseStylesXml(stylesXml);
  const numberingInfo = parseNumberingXml(numberingXml);
  const numberingCounters = new Map<string, number>();

  let xmlDoc: Document;
  try {
    xmlDoc = parseXmlString(docXml);
  } catch {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không thể đọc nội dung tài liệu Word (cấu trúc XML bị lỗi).'],
      globalWarnings: []
    };
  }

  const body = findDirectChild(xmlDoc.documentElement, 'body');
  if (!body) {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Tài liệu Word không có nội dung hợp lệ.'],
      globalWarnings: []
    };
  }

  const lines: DocxLine[] = [];
  const tableBlocks: RawParsedQuestionBlock[] = [];
  const globalWarnings: string[] = [];

  for (let i = 0; i < body.childNodes.length; i++) {
    const child = body.childNodes[i];
    if (child.nodeType !== 1) continue;
    const el = child as Element;
    const ln = getLocalName(el);

    if (ln === 'p') {
      const pLines = extractLinesFromParagraph(el, stylesMap, numberingInfo, numberingCounters, false);
      lines.push(...pLines);
    } else if (ln === 'tbl') {
      const structured = tryParseStructuredExamTable(el, stylesMap, numberingInfo, numberingCounters);
      if (structured && structured.length > 0) {
        tableBlocks.push(...structured);
      } else {
        // Bảng trình bày câu hỏi / phương án dạng grid 2x2 hoặc khung đề: trích xuất từng ô theo thứ tự
        for (const tr of findDirectChildren(el, 'tr')) {
          for (const tc of findDirectChildren(tr, 'tc')) {
            for (const p of findDirectChildren(tc, 'p')) {
              const pLines = extractLinesFromParagraph(p, stylesMap, numberingInfo, numberingCounters, true);
              lines.push(...pLines);
            }
          }
        }
      }
    }
  }

  // Nhóm các dòng thành từng khối câu hỏi (Chunking)
  const rawChunks: {
    lines: DocxLine[];
    displayNumber?: string;
    missingNumber: boolean;
  }[] = [];

  let currentChunk: { lines: DocxLine[]; displayNumber?: string; missingNumber: boolean } | null = null;
  let inIntroGuideSection = false;

  const hasUnnumberedOptionsBeforeNextHeader = (startIdx: number): boolean => {
    const windowLines = lines.slice(startIdx + 1, startIdx + 9);
    for (const nextL of windowLines) {
      const t = nextL.fullText.trim();
      if (!t) continue;
      if (QUESTION_HEADER_REGEX.test(t)) {
        // Các phương án phía sau thuộc về tiêu đề Câu/Bài kế tiếp, không phải đoạn văn hiện tại
        return false;
      }
      const sp = trySplitInlineOptions(nextL);
      if (sp && sp.some(o => o.label === 'A')) {
        return true;
      }
    }
    return false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.fullText.trim();

    if (!trimmed && !line.hasImage && !line.hasFormula) {
      continue;
    }

    const headerMatch = QUESTION_HEADER_REGEX.exec(line.fullText);
    if (headerMatch) {
      inIntroGuideSection = false;
      if (currentChunk) {
        rawChunks.push(currentChunk);
      }
      const num = headerMatch[1]?.trim() || '';
      const rest = headerMatch[2]?.trim() || '';
      const clonedLine: DocxLine = rest
        ? { ...line, fullText: rest, segments: sliceLine(line, line.fullText.length - headerMatch[2].length, line.fullText.length).segments }
        : { ...line, fullText: '', segments: [] };

      currentChunk = {
        lines: rest || line.hasImage || line.hasFormula ? [clonedLine] : [],
        displayNumber: num || undefined,
        missingNumber: !num
      };
      continue;
    }

    // Bỏ qua tiêu đề và các dòng hướng dẫn mẫu ở đầu file trước Câu 1
    if (rawChunks.length === 0 && !currentChunk) {
      if (/^(?:HƯỚNG\s*DẪN|LƯU\s*Ý|MẪU\s*ĐỀ\s*THI)/i.test(trimmed)) {
        inIntroGuideSection = true;
        continue;
      }
      if (inIntroGuideSection && /^\d+[.)]\s+/.test(trimmed)) {
        continue;
      }
      inIntroGuideSection = false;
    }

    // Kiểm tra trường hợp câu hỏi KHÔNG có tiêu đề "Câu X:" nhưng nằm sau một cụm đáp án đã kết thúc
    if (currentChunk) {
      const alreadyHasOptions = currentChunk.lines.some(l => {
        const split = trySplitInlineOptions(l);
        return split !== null && split.length > 0;
      });
      const currentLineOption = trySplitInlineOptions(line);
      const isExplanationOrKey = EXPLANATION_REGEX.test(trimmed) || ANSWER_KEY_LINE_REGEX.test(trimmed);

      // Nếu khối hiện tại đã có ít nhất 2 dòng phương án (A, B...) và dòng mới không phải phương án/giải thích/đáp án,
      // kiểm tra xem phía sau nó có một cụm A. B. mới (trước Câu kế tiếp) không -> bắt đầu câu hỏi thiếu số thứ tự
      if (alreadyHasOptions && !currentLineOption && !isExplanationOrKey) {
        const currentOptsCount = currentChunk.lines.filter(l => {
          const sp = trySplitInlineOptions(l);
          return sp && sp.length > 0;
        }).length;

        if (currentOptsCount >= 2 && hasUnnumberedOptionsBeforeNextHeader(i)) {
          rawChunks.push(currentChunk);
          currentChunk = {
            lines: [line],
            missingNumber: true
          };
          continue;
        }
      }

      currentChunk.lines.push(line);
    } else {
      // Văn bản trước câu hỏi đầu tiên: chỉ tạo chunk nếu theo sau có phương án A. B. mà không bị ngắt bởi Câu 1:
      if (hasUnnumberedOptionsBeforeNextHeader(i)) {
        currentChunk = {
          lines: [line],
          missingNumber: true
        };
      }
    }
  }

  if (currentChunk) {
    rawChunks.push(currentChunk);
  }

  // Phân tích chi tiết từng chunk thành câu hỏi + phương án A-D... + giải thích
  const parsedBlocks: RawParsedQuestionBlock[] = [...tableBlocks];
  const seenNumbers = new Map<string, number>();

  rawChunks.forEach((chunk, chunkIdx) => {
    const order = parsedBlocks.length + 1;

    // Tìm cụm phương án liên tiếp cuối cùng trong chunk để KHÔNG bao giờ cắt nhầm "A." / "B." nằm giữa đề bài
    let bestOptionClusterStart = -1;
    for (let li = 0; li < chunk.lines.length; li++) {
      const split = trySplitInlineOptions(chunk.lines[li]);
      if (split && split[0].label === 'A') {
        // Kiểm tra từ vị trí này trở đi có tạo thành chuỗi phương án hợp lệ (ít nhất A và B) không
        const collected: DetectedInlineOption[] = [];
        for (let lj = li; lj < chunk.lines.length; lj++) {
          const ln = chunk.lines[lj];
          if (EXPLANATION_REGEX.test(ln.fullText) || ANSWER_KEY_LINE_REGEX.test(ln.fullText)) {
            break;
          }
          const subSplit = trySplitInlineOptions(ln);
          if (subSplit && subSplit.length > 0) {
            collected.push(...subSplit);
          }
        }
        if (collected.length >= 2 && isPlausibleOptionSequence(collected)) {
          bestOptionClusterStart = li;
        }
      }
    }

    // Fallback: nếu câu hỏi thiếu phương án B hoặc chỉ có 1 dòng bắt đầu bằng "A."
    if (bestOptionClusterStart === -1) {
      bestOptionClusterStart = chunk.lines.findIndex(l => {
        const sp = trySplitInlineOptions(l);
        return sp && sp[0].label === 'A';
      });
    }

    const stemEndIdx = bestOptionClusterStart >= 0 ? bestOptionClusterStart : chunk.lines.length;
    const stemLines: string[] = [];
    const options: DetectedInlineOption[] = [];
    const explanationLines: string[] = [];
    let explicitAnswerKey: string | undefined;
    let hasImage = chunk.lines.some(l => l.hasImage);
    let hasFormula = chunk.lines.some(l => l.hasFormula);

    for (let li = 0; li < stemEndIdx; li++) {
      const txt = chunk.lines[li].fullText.trim();
      const expMatch = EXPLANATION_REGEX.exec(txt);
      const keyMatch = ANSWER_KEY_LINE_REGEX.exec(txt);
      if (expMatch) {
        if (expMatch[1].trim()) explanationLines.push(expMatch[1].trim());
      } else if (keyMatch) {
        explicitAnswerKey = keyMatch[1].toUpperCase();
      } else if (txt) {
        stemLines.push(txt);
      }
    }

    let inExplanation = false;
    if (bestOptionClusterStart >= 0) {
      for (let li = bestOptionClusterStart; li < chunk.lines.length; li++) {
        const line = chunk.lines[li];
        const trimmed = line.fullText.trim();
        if (!trimmed) continue;

        const expMatch = EXPLANATION_REGEX.exec(trimmed);
        if (expMatch) {
          inExplanation = true;
          if (expMatch[1].trim()) explanationLines.push(expMatch[1].trim());
          continue;
        }

        const keyMatch = ANSWER_KEY_LINE_REGEX.exec(trimmed);
        if (keyMatch) {
          explicitAnswerKey = keyMatch[1].toUpperCase();
          continue;
        }

        if (inExplanation) {
          explanationLines.push(trimmed);
          continue;
        }

        const sp = trySplitInlineOptions(line);
        if (sp && sp.length > 0) {
          const lastLabelCode = options.length > 0 ? options[options.length - 1].label.charCodeAt(0) : 64;
          const firstNewCode = sp[0].label.charCodeAt(0);
          if (firstNewCode > lastLabelCode && firstNewCode <= lastLabelCode + 3) {
            options.push(...sp);
            continue;
          }
        }

        // Dòng văn bản kéo dài của phương án đang mở (multi-paragraph answer)
        if (options.length > 0) {
          appendWrappedOptionText(options[options.length - 1], line);
        } else {
          stemLines.push(trimmed);
        }
      }
    }

    const block: RawParsedQuestionBlock = {
      sourceOrder: order,
      displayNumber: chunk.displayNumber || String(chunkIdx + 1),
      missingNumber: chunk.missingNumber,
      stemLines,
      options,
      explanationLines,
      explicitAnswerKey,
      hasImage,
      hasFormula
    };

    if (chunk.displayNumber) {
      const count = (seenNumbers.get(chunk.displayNumber) || 0) + 1;
      seenNumbers.set(chunk.displayNumber, count);
    }

    parsedBlocks.push(block);
  });

  if (parsedBlocks.length === 0) {
    return {
      success: false,
      format: 'docx',
      fileName,
      fileSize,
      questions: [],
      globalErrors: ['Không nhận diện được câu hỏi nào trong tài liệu Word. Vui lòng kiểm tra cấu trúc đề thi hoặc tải file Word mẫu để tham khảo.'],
      globalWarnings
    };
  }

  const normalizedPre = parsedBlocks.map(finalizeQuestionFormatting);
  // Gắn cảnh báo nếu phát hiện trùng số thứ tự câu trong file Word
  for (const item of normalizedPre) {
    if (item.displayNumber && (seenNumbers.get(item.displayNumber) || 0) > 1) {
      item.warnings.push(`Số thứ tự câu "Câu ${item.displayNumber}" bị lặp lại trong tài liệu.`);
    }
  }

  const validated = normalizeAndValidateQuestions(normalizedPre, existingQuestionTexts, 'word');

  return {
    success: true,
    format: 'docx',
    fileName,
    fileSize,
    questions: validated,
    globalErrors: [],
    globalWarnings
  };
}
