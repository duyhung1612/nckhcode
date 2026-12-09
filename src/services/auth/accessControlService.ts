// ============================================================================
// SERVICE LAYER: ACCESS CONTROL & ROLE GUARD (RBAC)
// Bảo vệ chặt chẽ các API phân tích thời gian và route dành riêng cho Admin
// ============================================================================
import { AuthSession, UserRole } from '../../models/examTimeTypes';

const AUTH_SESSION_KEY = 'fbu_nckh_auth_session_v1';

// Mã xác thực Admin mặc định cho giảng viên / nhà nghiên cứu trong môi trường SPA
export const ADMIN_ACCESS_PASSCODE = 'FBU-ADMIN-2026';

export const ADMIN_ONLY_TABS = new Set<string>(['timeAnalytics']);

export class UnauthorizedAccessError extends Error {
  public readonly statusCode = 403;

  constructor(message = 'Truy cập bị từ chối: Chức năng phân tích thời gian chỉ dành riêng cho Admin.') {
    super(message);
    this.name = 'UnauthorizedAccessError';
  }
}

export class AccessControlService {
  static getSession(): AuthSession {
    if (typeof localStorage === 'undefined') {
      return { role: 'student', displayName: 'Sinh viên thực nghiệm', authenticatedAt: Date.now() };
    }
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) {
      return { role: 'student', displayName: 'Sinh viên thực nghiệm', authenticatedAt: Date.now() };
    }
    try {
      const parsed = JSON.parse(raw) as Partial<AuthSession>;
      if (parsed.role === 'admin') {
        return {
          role: 'admin',
          displayName: parsed.displayName || 'Quản trị viên NCKH (Admin)',
          authenticatedAt: typeof parsed.authenticatedAt === 'number' ? parsed.authenticatedAt : Date.now()
        };
      }
    } catch {
      // fallback về student
    }
    return { role: 'student', displayName: 'Sinh viên thực nghiệm', authenticatedAt: Date.now() };
  }

  static saveSession(session: AuthSession): AuthSession {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
    }
    return session;
  }

  static loginAsAdmin(passcode: string): { ok: boolean; session?: AuthSession; error?: string } {
    if (passcode.trim() !== ADMIN_ACCESS_PASSCODE) {
      return {
        ok: false,
        error: 'Mã xác thực Admin không chính xác.'
      };
    }
    const session: AuthSession = {
      role: 'admin',
      displayName: 'Quản trị viên NCKH (Admin)',
      authenticatedAt: Date.now()
    };
    this.saveSession(session);
    return { ok: true, session };
  }

  static switchToStudent(): AuthSession {
    const session: AuthSession = {
      role: 'student',
      displayName: 'Sinh viên thực nghiệm',
      authenticatedAt: Date.now()
    };
    return this.saveSession(session);
  }

  static isAdmin(session?: AuthSession | null): boolean {
    const resolved = session ?? this.getSession();
    return resolved.role === 'admin';
  }

  static canAccessTab(tabId: string, session?: AuthSession | null): boolean {
    if (ADMIN_ONLY_TABS.has(tabId)) {
      return this.isAdmin(session);
    }
    return true;
  }

  static assertAdmin(session?: AuthSession | null): void {
    if (!this.isAdmin(session)) {
      throw new UnauthorizedAccessError();
    }
  }

  static assertStudentOrAdminAccess(session: AuthSession | null | undefined, targetStudentId: string, activeStudentId: string): void {
    if (this.isAdmin(session)) return;
    if (targetStudentId !== activeStudentId) {
      throw new UnauthorizedAccessError('Sinh viên không được phép truy vấn dữ liệu lượt thi của sinh viên khác.');
    }
  }

  static createSessionForRole(role: UserRole): AuthSession {
    return {
      role,
      displayName: role === 'admin' ? 'Quản trị viên NCKH (Admin)' : 'Sinh viên thực nghiệm',
      authenticatedAt: Date.now()
    };
  }
}
