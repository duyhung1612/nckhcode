// ============================================================================
// APP ROOT CONTROLLER / VIEW COORDINATOR (MÔ HÌNH MVC)
// Đề tài NCKH Viện CNTT FBU
// ============================================================================
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { StorageModel } from './models/storage';
import { StudentProfile } from './models/types';
import { AuthSession } from './models/examTimeTypes';
import { AccessControlService } from './services/auth/accessControlService';
import { Navbar } from './views/components/Navbar';
import { ErrorBoundary } from './views/components/ErrorBoundary';
import { AdminAccessModal, UnauthorizedView } from './views/components/AdminAccessModal';
import { animatePageEntrance } from './utils/motion';

// Views
import { AssessmentView } from './views/student/AssessmentView';
import { DiagnosticReportView } from './views/student/DiagnosticReportView';
import { InteractiveRoadmapView } from './views/student/InteractiveRoadmapView';
import { PracticalSubmitView } from './views/student/PracticalSubmitView';
import { JobMatcherView } from './views/student/JobMatcherView';
import { MockInterviewView } from './views/student/MockInterviewView';
import { QuestionBankView } from './views/admin/QuestionBankView';
import { BlindGradingView } from './views/admin/BlindGradingView';
import { ComparativeStudyView } from './views/admin/ComparativeStudyView';
import { ResearchDashboardView } from './views/admin/ResearchDashboardView';
import { ParameterSettingsView } from './views/admin/ParameterSettingsView';
import { TimeAnalyticsDashboardView } from './views/admin/TimeAnalyticsDashboardView';

const CURRENT_TAB_STORAGE_KEY = 'fbu_nckh_current_tab_v1';

function resolveInitialTab(): string {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const urlTab = params.get('tab');
    if (urlTab) return urlTab;
    const hash = window.location.hash.replace(/^#\/?/, '');
    if (hash.startsWith('tab=')) return hash.slice(4);
    if (hash === 'timeAnalytics') return 'timeAnalytics';
    const saved = localStorage.getItem(CURRENT_TAB_STORAGE_KEY);
    if (saved) return saved;
  }
  return 'diagnostic';
}

export function App() {
  const [students, setStudents] = useState<StudentProfile[]>([]);
  const [currentStudent, setCurrentStudent] = useState<StudentProfile | null>(null);
  const [currentTab, setCurrentTab] = useState<string>(() => resolveInitialTab());
  const [authSession, setAuthSession] = useState<AuthSession>(() => AccessControlService.getSession());
  const [isAdminModalOpen, setIsAdminModalOpen] = useState<boolean>(false);
  const mainContentRef = useRef<HTMLElement | null>(null);

  // Tải dữ liệu ban đầu
  const refreshData = () => {
    const list = StorageModel.getStudents();
    setStudents(list);
    const activeId = StorageModel.getCurrentStudentId();
    const active = list.find(s => s.id === activeId) || list[0];
    setCurrentStudent(active);
  };

  useEffect(() => {
    refreshData();
  }, []);

  const handleTabChange = useCallback((nextTab: string) => {
    setCurrentTab(nextTab);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CURRENT_TAB_STORAGE_KEY, nextTab);
    }
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('tab')) {
        url.searchParams.set('tab', nextTab);
        window.history.replaceState({}, '', url.toString());
      }
    }
  }, []);

  // Lắng nghe thay đổi URL trực tiếp (hash/popstate) để áp dụng phân quyền tức thì
  useEffect(() => {
    const syncFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const urlTab = params.get('tab');
      if (urlTab) {
        setCurrentTab(urlTab);
        return;
      }
      const hash = window.location.hash.replace(/^#\/?/, '');
      if (hash === 'timeAnalytics') {
        setCurrentTab('timeAnalytics');
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, []);

  // GSAP Smooth spatial tab transition
  useEffect(() => {
    if (mainContentRef.current) {
      animatePageEntrance(mainContentRef.current);
    }
  }, [currentTab]);

  if (!currentStudent) {
    return <div className="loading-screen">Đang khởi tạo hệ thống NCKH...</div>;
  }

  const canAccessCurrentTab = AccessControlService.canAccessTab(currentTab, authSession);

  return (
    <div className="app-layout">
      {/* Antigravity Ambient Spatial Lighting Background */}
      <div className="spatial-bg-ambient" aria-hidden="true">
        <div className="ambient-orb orb-1"></div>
        <div className="ambient-orb orb-2"></div>
        <div className="ambient-orb orb-3"></div>
        <div className="spatial-grid-overlay"></div>
      </div>

      {/* Navbar & Navigation */}
      <Navbar
        currentTab={currentTab}
        onTabChange={handleTabChange}
        currentStudent={currentStudent}
        onStudentChange={(stu) => {
          setCurrentStudent(stu);
          StorageModel.setCurrentStudentId(stu.id);
        }}
        students={students}
        authSession={authSession}
        onRequestAdminLogin={() => setIsAdminModalOpen(true)}
        onSwitchToStudent={() => {
          const next = AccessControlService.switchToStudent();
          setAuthSession(next);
          if (currentTab === 'timeAnalytics') {
            handleTabChange('diagnostic');
          }
        }}
      />

      <AdminAccessModal
        isOpen={isAdminModalOpen}
        onClose={() => setIsAdminModalOpen(false)}
        onAuthenticated={(session) => {
          setAuthSession(session);
          handleTabChange('timeAnalytics');
        }}
      />

      {/* Main View Workspace */}
      <main className="app-main-content" ref={mainContentRef}>
        <ErrorBoundary>
        {!canAccessCurrentTab ? (
          <UnauthorizedView
            onGoBackStudent={() => handleTabChange('diagnostic')}
            onRequestAdminLogin={() => setIsAdminModalOpen(true)}
          />
        ) : (
          <>
            {currentTab === 'assessment' && (
              <AssessmentView
                key={currentStudent.id}
                student={currentStudent}
                onExamCompleted={() => {
                  refreshData();
                  handleTabChange('diagnostic');
                }}
              />
            )}

            {currentTab === 'diagnostic' && (
              <DiagnosticReportView
                student={currentStudent}
                onNavigateToRoadmap={() => handleTabChange('roadmap')}
                onRetakeExam={() => handleTabChange('assessment')}
                students={students}
                onStudentChange={(stu) => {
                  setCurrentStudent(stu);
                  StorageModel.setCurrentStudentId(stu.id);
                }}
              />
            )}

            {currentTab === 'roadmap' && (
              <InteractiveRoadmapView
                student={currentStudent}
                onStartPostTest={() => handleTabChange('assessment')}
              />
            )}

            {currentTab === 'practical' && (
              <PracticalSubmitView
                student={currentStudent}
                onSubmitted={() => refreshData()}
              />
            )}

            {currentTab === 'jobMatcher' && (
              <JobMatcherView student={currentStudent} />
            )}

            {currentTab === 'mockInterview' && (
              <MockInterviewView />
            )}

            {currentTab === 'questionBank' && <QuestionBankView />}

            {currentTab === 'blindGrading' && (
              <BlindGradingView onGradingCompleted={() => refreshData()} />
            )}

            {currentTab === 'comparative' && (
              <ComparativeStudyView />
            )}

            {currentTab === 'analytics' && <ResearchDashboardView />}

            {currentTab === 'timeAnalytics' && (
              <TimeAnalyticsDashboardView
                authSession={authSession}
                onExitToStudent={() => handleTabChange('diagnostic')}
              />
            )}

            {currentTab === 'settings' && (
              <ParameterSettingsView onSettingsChanged={() => refreshData()} />
            )}
          </>
        )}
        </ErrorBoundary>
      </main>

      {/* Footer */}
      <footer className="app-footer">
        <div className="footer-content">
          <p>
            <strong>Đề tài Nghiên cứu Khoa học Sinh viên 2026–2027</strong> • Viện Công nghệ thông tin – Trường ĐH Tài chính – Ngân hàng Hà Nội (FBU)
          </p>
          <p className="footer-sub">
            Nhóm sinh viên nghiên cứu: <strong>Nguyễn Duy Hưng (Trưởng nhóm), Nguyễn Hải Đăng</strong> • GVHD: <strong>Nguyễn Thanh Tuyên</strong>
          </p>
        </div>
      </footer>
    </div>
  );
}

export default App;
