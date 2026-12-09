// ============================================================================
// COMPONENT: ADMIN ACCESS MODAL & UNAUTHORIZED 403 GUARD VIEW
// Xác thực quyền Admin và chặn truy cập trái phép khi sinh viên mở URL Admin
// ============================================================================
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Lock, ShieldAlert, ArrowLeft, KeyRound, X, Info } from 'lucide-react';
import { ADMIN_ACCESS_PASSCODE, AccessControlService } from '../../services/auth/accessControlService';
import { AuthSession } from '../../models/examTimeTypes';

interface AdminAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

export const AdminAccessModal: React.FC<AdminAccessModalProps> = ({
  isOpen,
  onClose,
  onAuthenticated
}) => {
  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <AdminAccessDialogBody onClose={onClose} onAuthenticated={onAuthenticated} />,
    document.body
  );
};

const AdminAccessDialogBody: React.FC<{
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
}> = ({ onClose, onAuthenticated }) => {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = AccessControlService.loginAsAdmin(passcode);
    if (!res.ok || !res.session) {
      setError(res.error || 'Mã xác thực Admin không hợp lệ.');
      return;
    }
    onAuthenticated(res.session);
    onClose();
  };

  return (
    <div className="admin-modal-overlay" role="dialog" aria-modal="true" aria-label="Xác thực quyền Quản trị viên">
      <div className="admin-modal-card spatial-card">
        <div className="admin-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="admin-lock-badge">
              <Lock size={16} />
            </span>
            <div>
              <h3>Xác thực Quyền Admin</h3>
              <p>Truy cập Dashboard Quản lý &amp; Phân tích Thời gian Làm bài</p>
            </div>
          </div>
          <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Đóng hộp thoại">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="admin-modal-form">
          <label htmlFor="admin-passcode-input">Mã truy cập Quản trị viên (Admin Passcode)</label>
          <div className="passcode-input-wrap">
            <KeyRound size={15} />
            <input
              id="admin-passcode-input"
              type="password"
              autoFocus
              placeholder="Nhập mã xác thực Admin..."
              value={passcode}
              onChange={(e) => {
                setPasscode(e.target.value);
                setError('');
              }}
            />
          </div>

          {error && <div className="admin-auth-error">{error}</div>}

          <div className="admin-auth-hint">
            <Info size={14} />
            <span>
              Môi trường thử nghiệm NCKH nội bộ: mã mặc định là <code>{ADMIN_ACCESS_PASSCODE}</code>.
              Phân quyền được kiểm tra ở cả Router, UI và Controller/Service API.
            </span>
          </div>

          <div className="admin-modal-actions">
            <button type="button" className="secondary-action-btn" onClick={onClose}>
              Hủy bỏ
            </button>
            <button type="submit" className="primary-action-btn">
              <Lock size={14} /> Kích hoạt quyền Admin
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface UnauthorizedViewProps {
  onGoBackStudent: () => void;
  onRequestAdminLogin: () => void;
}

export const UnauthorizedView: React.FC<UnauthorizedViewProps> = ({
  onGoBackStudent,
  onRequestAdminLogin
}) => {
  return (
    <div className="unauthorized-guard-card spatial-card" role="alert">
      <div className="unauth-icon-circle">
        <ShieldAlert size={34} />
      </div>
      <span className="badge-pill unauth-pill">HTTP 403 • TRUY CẬP BỊ TỪ CHỐI</span>
      <h2>Bạn không có quyền truy cập Dashboard Quản lý Thời gian</h2>
      <p>
        Dữ liệu phân tích thời gian làm bài toàn bài và từng câu hỏi là thông tin chuyên môn nội bộ,
        chỉ tài khoản có quyền <strong>Admin</strong> mới được phép truy cập và truy vấn.
      </p>
      <div className="unauth-actions">
        <button type="button" className="primary-action-btn" onClick={onGoBackStudent}>
          <ArrowLeft size={15} /> Quay về giao diện Sinh viên
        </button>
        <button type="button" className="secondary-action-btn" onClick={onRequestAdminLogin}>
          <Lock size={15} /> Đăng nhập quyền Admin
        </button>
      </div>
    </div>
  );
};
