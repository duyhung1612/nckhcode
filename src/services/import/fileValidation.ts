// ============================================================================
// SERVICE: FILE VALIDATION FOR EXAM IMPORT (.DOCX, .XLSX, .XLS)
// Kiểm tra định dạng, kích thước, nội dung rỗng và magic bytes an toàn
// ============================================================================
import { ImportSourceFormat } from '../../models/examImportTypes';

export const MAX_IMPORT_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB mặc định

export interface FileValidationResult {
  valid: boolean;
  format?: ImportSourceFormat;
  sanitizedFileName: string;
  fileSize: number;
  error?: string;
}

/**
 * Loại bỏ ký tự nguy hiểm / path traversal khỏi tên file người dùng cung cấp
 */
export function sanitizeImportFileName(rawName: string): string {
  const withoutControls = Array.from(rawName || 'exam_import')
    .filter(ch => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('');

  const baseName = withoutControls
    .replace(/[/\\]/g, '_')
    .replace(/\.\.+/g, '.')
    .replace(/[<>:"|?*]/g, '')
    .trim();
  return baseName || 'exam_import';
}

/**
 * Xác định extension hợp lệ từ tên file
 */
export function getExtensionFromName(fileName: string): ImportSourceFormat | null {
  const lower = fileName.toLowerCase().trim();
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.xls')) return 'xls';
  return null;
}

/**
 * Kiểm tra magic bytes của ArrayBuffer:
 * - ZIP (OOXML .docx / .xlsx): 50 4B 03 04 (hoặc 50 4B 05 06 / 50 4B 07 08)
 * - OLE2 CFBF (.xls binary): D0 CF 11 E0 A1 B1 1A E1
 */
export function inspectBinarySignature(buffer: ArrayBuffer): 'zip' | 'ole2' | 'text' | 'unknown' {
  if (!buffer || buffer.byteLength < 4) return 'unknown';
  const bytes = new Uint8Array(buffer.slice(0, 16));

  // ZIP header (PK\x03\x04 or empty/spanned PK)
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)) {
    return 'zip';
  }

  // Legacy MS Office OLE2 Compound File (.xls)
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    return 'ole2';
  }

  // Một số file .xls xuất từ phần mềm cũ thực chất là XML SpreadsheetML 2003 hoặc HTML table
  const headText = new TextDecoder('utf-8', { fatal: false }).decode(bytes).trimStart().toLowerCase();
  if (headText.startsWith('<?xml') || headText.startsWith('<html') || headText.startsWith('<table') || headText.startsWith('<workbook')) {
    return 'text';
  }

  return 'unknown';
}

/**
 * Kiểm tra toàn diện file trước khi đưa vào parser
 */
export async function validateImportFile(
  file: { name: string; size: number; arrayBuffer: () => Promise<ArrayBuffer> },
  maxBytes: number = MAX_IMPORT_FILE_SIZE_BYTES
): Promise<{ validation: FileValidationResult; buffer?: ArrayBuffer }> {
  const sanitizedFileName = sanitizeImportFileName(file.name);
  const ext = getExtensionFromName(sanitizedFileName);

  if (!ext) {
    return {
      validation: {
        valid: false,
        sanitizedFileName,
        fileSize: file.size || 0,
        error: 'Định dạng file không được hỗ trợ. Chỉ chấp nhận file Word (.docx) hoặc Excel (.xlsx, .xls).'
      }
    };
  }

  if (!file.size || file.size <= 0) {
    return {
      validation: {
        valid: false,
        format: ext,
        sanitizedFileName,
        fileSize: 0,
        error: 'File không có dữ liệu.'
      }
    };
  }

  if (file.size > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(0);
    return {
      validation: {
        valid: false,
        format: ext,
        sanitizedFileName,
        fileSize: file.size,
        error: `File vượt quá dung lượng cho phép (tối đa ${maxMb} MB).`
      }
    };
  }

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    return {
      validation: {
        valid: false,
        format: ext,
        sanitizedFileName,
        fileSize: file.size,
        error: 'Không thể đọc nội dung file từ thiết bị.'
      }
    };
  }

  if (!buffer || buffer.byteLength === 0) {
    return {
      validation: {
        valid: false,
        format: ext,
        sanitizedFileName,
        fileSize: 0,
        error: 'File không có dữ liệu.'
      }
    };
  }

  const signature = inspectBinarySignature(buffer);

  if (ext === 'docx') {
    if (signature !== 'zip') {
      return {
        validation: {
          valid: false,
          format: ext,
          sanitizedFileName,
          fileSize: buffer.byteLength,
          error: 'Không thể đọc nội dung tài liệu Word. File không đúng cấu trúc .docx hợp lệ (hoặc là file .doc cũ đổi đuôi).'
        }
      };
    }
  } else if (ext === 'xlsx') {
    if (signature !== 'zip') {
      return {
        validation: {
          valid: false,
          format: ext,
          sanitizedFileName,
          fileSize: buffer.byteLength,
          error: 'File Excel (.xlsx) bị hỏng hoặc sai định dạng nội dung.'
        }
      };
    }
  } else if (ext === 'xls') {
    if (signature !== 'ole2' && signature !== 'zip' && signature !== 'text') {
      return {
        validation: {
          valid: false,
          format: ext,
          sanitizedFileName,
          fileSize: buffer.byteLength,
          error: 'File Excel (.xls) bị hỏng hoặc không đúng định dạng bảng tính.'
        }
      };
    }
  }

  return {
    validation: {
      valid: true,
      format: ext,
      sanitizedFileName,
      fileSize: buffer.byteLength
    },
    buffer
  };
}
