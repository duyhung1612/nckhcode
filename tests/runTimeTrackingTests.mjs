// ============================================================================
// AUTOMATED TEST SUITE: EXAM TIME TRACKING (60-MIN F5-SAFE) & ADMIN RBAC
// Kiểm thử đầy đủ 22 kịch bản bắt buộc và kịch bản mẫu trong yêu cầu
// Chạy qua: node tests/runTimeTrackingTests.mjs
// ============================================================================
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { createServer } from 'vite';

// In-memory localStorage mock cho Node test runner
const memStorage = new Map();
globalThis.localStorage = {
  getItem: k => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(k, String(v)),
  removeItem: k => memStorage.delete(k),
  clear: () => memStorage.clear()
};

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent'
});

try {
  const { StorageModel } = await vite.ssrLoadModule('/src/models/storage.ts');
  const { ExamController } = await vite.ssrLoadModule('/src/controllers/ExamController.ts');
  const { ExamTimeService, DEFAULT_EXAM_DURATION_SECONDS } = await vite.ssrLoadModule(
    '/src/services/timeTracking/examTimeService.ts'
  );
  const { AccessControlService, ADMIN_ACCESS_PASSCODE, UnauthorizedAccessError } =
    await vite.ssrLoadModule('/src/services/auth/accessControlService.ts');
  const { TimeAnalyticsController } = await vite.ssrLoadModule(
    '/src/controllers/TimeAnalyticsController.ts'
  );

  const resetAll = () => {
    localStorage.clear();
  };

  let passed = 0;
  const runTest = (name, fn) => {
    resetAll();
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  };

  console.log('\n=== EXAM TIME TRACKING & 60-MIN F5 RECOVERY TESTS ===');

  runTest('Scenario 1 & 2: Start 60-min exam and timestamp-based countdown', () => {
    const stu = StorageModel.getStudents()[0];
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    const session = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    assert.equal(DEFAULT_EXAM_DURATION_SECONDS, 3600);
    assert.equal(session.deadline - session.startedAt, 3_600_000);
    assert.equal(ExamTimeService.computeRemainingSeconds(session.deadline, t0), 3600);
    assert.equal(ExamTimeService.computeRemainingSeconds(session.deadline, t0 + 125_000), 3475);
  });

  runTest('Scenario 3, 4 & 5: Switch Q1 -> Q2 -> back Q1 accumulates time & visitCount', () => {
    const stu = StorageModel.getStudents()[0];
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    const session = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    // Xem Q1 trong 30 giây
    ExamTimeService.enterQuestion({
      attemptId: session.attemptId,
      question: qs[1],
      questionIndex: 1,
      nowMs: t0 + 30_000
    });

    // Xem Q2 trong 15 giây rồi quay lại Q1
    ExamTimeService.enterQuestion({
      attemptId: session.attemptId,
      question: qs[0],
      questionIndex: 0,
      nowMs: t0 + 45_000
    });

    // Xem Q1 thêm 20 giây rồi chuyển sang Q3 (index 2)
    ExamTimeService.enterQuestion({
      attemptId: session.attemptId,
      question: qs[2],
      questionIndex: 2,
      nowMs: t0 + 65_000
    });

    // Quay lại Q1 lần 3 trong 10 giây
    ExamTimeService.enterQuestion({
      attemptId: session.attemptId,
      question: qs[0],
      questionIndex: 0,
      nowMs: t0 + 75_000
    });
    ExamTimeService.checkpointFlush(session.attemptId, t0 + 85_000);

    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const detail = TimeAnalyticsController.getAttemptDetail(session.attemptId, admin);
    const recQ1 = detail.questionRecords.find(r => r.questionId === qs[0].id);
    const recQ2 = detail.questionRecords.find(r => r.questionId === qs[1].id);

    assert.equal(recQ1.totalTimeSeconds, 60); // 30 + 20 + 10
    assert.equal(recQ1.visitCount, 3);
    assert.equal(recQ2.totalTimeSeconds, 15);
    assert.equal(recQ2.visitCount, 1);
  });

  runTest('Sample Scenario & Scenarios 6-9: Q1(30s) -> Q2(60s) -> F5/Reload -> Q2(30s) -> Q3 = Q1:30s, Q2:90s', () => {
    const stu = StorageModel.getStudents()[0];
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    // Bắt đầu tại Q1 (index 0)
    const s1 = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    // Làm Q1 trong 30 giây, chọn đáp án A
    ExamTimeService.recordAnswer({
      attemptId: s1.attemptId,
      questionId: qs[0].id,
      selectedOption: 'A',
      nowMs: t0 + 20_000
    });

    // Chuyển sang Q2 ở giây 30
    ExamTimeService.enterQuestion({
      attemptId: s1.attemptId,
      question: qs[1],
      questionIndex: 1,
      nowMs: t0 + 30_000
    });

    // Autosave định kỳ trong khi làm Q2 suốt 60 giây (từ +30s -> +90s)
    ExamTimeService.checkpointFlush(s1.attemptId, t0 + 60_000);
    ExamTimeService.checkpointFlush(s1.attemptId, t0 + 90_000);
    ExamTimeService.recordAnswer({
      attemptId: s1.attemptId,
      questionId: qs[1].id,
      selectedOption: 'B',
      nowMs: t0 + 90_000
    });

    // Nhấn F5 / đóng tab mất 5 giây (khôi phục tại +95s)
    ExamTimeService.pauseAttemptCursor(s1.attemptId, t0 + 90_000);
    const s2 = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0 + 95_000
    });

    // Khôi phục đúng attemptId, deadline, câu Q2 (index 1) và đáp án đã chọn
    assert.equal(s2.attemptId, s1.attemptId);
    assert.equal(s2.deadline, s1.deadline);
    assert.equal(s2.lastQuestionIndex, 1);
    assert.equal(s2.answers.find(a => a.questionId === qs[0].id).selectedOption, 'A');
    assert.equal(s2.answers.find(a => a.questionId === qs[1].id).selectedOption, 'B');

    // F5 thêm lần nữa ngay tại +105s (làm thêm 10s rồi reload 2s) -> không nhân đôi!
    ExamTimeService.checkpointFlush(s2.attemptId, t0 + 105_000);
    const s3 = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0 + 107_000
    });
    assert.equal(s3.attemptId, s1.attemptId);

    // Làm tiếp Q2 thêm 20s nữa (từ +107s -> +127s: tổng sau F5 là 10+20 = 30s -> tổng Q2 = 60+30 = 90s)
    ExamTimeService.enterQuestion({
      attemptId: s3.attemptId,
      question: qs[2],
      questionIndex: 2,
      nowMs: t0 + 127_000
    });
    ExamTimeService.checkpointFlush(s3.attemptId, t0 + 140_000);

    // Đồng hồ toàn bài không bị reset
    const rem = ExamTimeService.computeRemainingSeconds(s3.deadline, t0 + 140_000);
    assert.equal(rem, 3600 - 140);

    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const detail = TimeAnalyticsController.getAttemptDetail(s1.attemptId, admin);
    const recQ1 = detail.questionRecords.find(r => r.questionId === qs[0].id);
    const recQ2 = detail.questionRecords.find(r => r.questionId === qs[1].id);
    const recQ3 = detail.questionRecords.find(r => r.questionId === qs[2].id);

    assert.equal(recQ1.totalTimeSeconds, 30);
    assert.equal(recQ2.totalTimeSeconds, 90);
    assert.equal(recQ2.visitCount, 1); // F5 không làm tăng sai visitCount
    assert.equal(recQ3.totalTimeSeconds, 13);
  });

  runTest('Visibility rule: Hidden tab pauses question time while exam clock keeps running', () => {
    const stu = StorageModel.getStudents()[0];
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    const s = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    // Tab ẩn sau 25s
    ExamTimeService.handleVisibilityChange(s.attemptId, false, t0 + 25_000);
    // Mở lại tab sau 100s ẩn
    ExamTimeService.handleVisibilityChange(s.attemptId, true, t0 + 125_000);
    // Xem thêm 15s -> tổng câu 1 chỉ tính 25 + 15 = 40s (không cộng 100s tab ẩn!)
    ExamTimeService.checkpointFlush(s.attemptId, t0 + 140_000);

    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const detail = TimeAnalyticsController.getAttemptDetail(s.attemptId, admin);
    const recQ1 = detail.questionRecords.find(r => r.questionId === qs[0].id);

    assert.equal(recQ1.totalTimeSeconds, 40);
    assert.equal(ExamTimeService.computeRemainingSeconds(s.deadline, t0 + 140_000), 3460);
  });

  runTest('Scenarios 10-13: Expiry while browser closed + idempotent single submit + lock after submit', () => {
    const stu = StorageModel.getStudents()[2]; // C03
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    const s1 = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    // Mở lại trang sau khi đã quá hạn 60 phút (t0 + 75 phút)
    const restored = ExamTimeService.startOrResumeAttempt({
      student: stu,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0 + 75 * 60_000
    });

    assert.equal(restored.wasAutoSubmittedOnRestore, true);
    assert.equal(restored.status, 'auto_submitted');

    // Không được submit trùng lần 2
    const secondSubmit = ExamController.submitTimedAttempt({
      attemptId: restored.attemptId,
      studentId: stu.id,
      examSet: 'A',
      answers: restored.answers,
      isAutoTimeout: true,
      nowMs: t0 + 75 * 60_000
    });
    assert.equal(secondSubmit.alreadySubmitted, true);

    // Không ghi thêm thời gian câu hỏi sau khi đã hoàn thành
    ExamTimeService.checkpointFlush(restored.attemptId, t0 + 80 * 60_000);
    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const detail = TimeAnalyticsController.getAttemptDetail(restored.attemptId, admin);
    assert.equal(detail.attempt.totalElapsedSeconds, 3600);
    assert.equal(detail.attempt.submittedAt, s1.deadline);
  });

  runTest('Scenarios 14, 15 & 21: New attempt, multi-student & multi-exam isolation', () => {
    const students = StorageModel.getStudents();
    const stuA = students[0];
    const stuB = students[1];
    const qsA = ExamController.getQuestionsForExam('A');
    const qsB = ExamController.getQuestionsForExam('B');
    const t0 = 1_700_000_000_000;

    const attA1 = ExamTimeService.startOrResumeAttempt({
      student: stuA,
      examId: 'A',
      examName: 'Đề A',
      questions: qsA,
      nowMs: t0
    });
    ExamTimeService.checkpointFlush(attA1.attemptId, t0 + 40_000);
    ExamController.submitTimedAttempt({
      attemptId: attA1.attemptId,
      studentId: stuA.id,
      examSet: 'A',
      answers: attA1.answers,
      nowMs: t0 + 40_000
    });

    // Sinh viên A bắt đầu lượt thi mới ở Đề A -> Attempt ID mới, không ghi đè lượt cũ
    const attA2 = ExamTimeService.startOrResumeAttempt({
      student: stuA,
      examId: 'A',
      examName: 'Đề A',
      questions: qsA,
      nowMs: t0 + 100_000
    });
    assert.notEqual(attA2.attemptId, attA1.attemptId);

    // Sinh viên B làm Đề B độc lập hoàn toàn
    const attB = ExamTimeService.startOrResumeAttempt({
      student: stuB,
      examId: 'B',
      examName: 'Đề B',
      questions: qsB,
      nowMs: t0 + 120_000
    });
    ExamTimeService.checkpointFlush(attB.attemptId, t0 + 170_000);

    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const allAttempts = TimeAnalyticsController.getFilteredAttempts({}, admin);
    assert.equal(allAttempts.length, 3);
    const detailA1 = TimeAnalyticsController.getAttemptDetail(attA1.attemptId, admin);
    const detailB = TimeAnalyticsController.getAttemptDetail(attB.attemptId, admin);
    assert.equal(detailA1.attempt.totalElapsedSeconds, 40);
    assert.equal(detailB.attempt.totalElapsedSeconds, 50);
    assert.equal(detailB.attempt.examId, 'B');
  });

  runTest('Academic results drafts restore per attempt, commit to profile, and reject cross-student access', () => {
    const [student, otherStudent] = StorageModel.getStudents();
    StorageModel.setCurrentStudentId(student.id);
    AccessControlService.switchToStudent();
    const attempt = ExamTimeService.startOrResumeAttempt({
      student,
      examId: 'A',
      examName: 'Đề A',
      questions: ExamController.getQuestionsForExam('A'),
      nowMs: 1_700_000_000_000
    });
    const draft = {
      javaScore: '8.5',
      htmlCssScore: '9',
      relatedCourseName: 'Lập trình Web',
      relatedCourseScore: '8',
      semester: '1',
      academicYear: '2025–2026'
    };

    ExamController.saveAcademicResultsDraft(student.id, attempt.attemptId, draft);
    assert.deepEqual(
      ExamController.getAcademicResultsForAttempt(student.id, attempt.attemptId).draft,
      draft
    );
    assert.throws(
      () => ExamController.getAcademicResultsForAttempt(otherStudent.id, attempt.attemptId),
      UnauthorizedAccessError
    );

    const results = {
      javaScore: 8.5,
      htmlCssScore: 9,
      relatedCourseName: 'Lập trình Web',
      relatedCourseScore: 8,
      semester: '1',
      academicYear: '2025–2026'
    };
    assert.throws(
      () => ExamController.saveAcademicResults(student.id, attempt.attemptId, {
        ...results,
        javaScore: 10.1
      }),
      /0–10/
    );
    assert.throws(
      () => ExamController.saveAcademicResults(student.id, attempt.attemptId, {
        ...results,
        academicYear: ''
      }),
      /học kỳ và năm học/
    );
    ExamController.saveAcademicResults(student.id, attempt.attemptId, results);

    assert.equal('academicResults' in StorageModel.getStudentById(student.id), false);
    assert.deepEqual(
      StorageModel.getStudentByIdWithAcademicResults(student.id).academicResults,
      results
    );
    assert.deepEqual(
      ExamController.getAcademicResultsForAttempt(student.id, attempt.attemptId).academicResults,
      results
    );

    const nextAttempt = ExamTimeService.startOrResumeAttempt({
      student,
      examId: 'A',
      examName: 'Đề A',
      questions: ExamController.getQuestionsForExam('A'),
      nowMs: 1_700_000_060_000,
      forceNewAttempt: true
    });
    const nextResults = { ...results, javaScore: 7.5 };
    ExamController.saveAcademicResults(student.id, nextAttempt.attemptId, nextResults);
    assert.deepEqual(
      ExamController.getAcademicResultsForAttempt(student.id, attempt.attemptId).academicResults,
      results
    );
    assert.deepEqual(
      ExamController.getAcademicResultsForAttempt(student.id, nextAttempt.attemptId).academicResults,
      nextResults
    );
  });

  console.log('\n=== RBAC SECURITY, ADMIN FILTERS, ANALYTICS & EXPORT TESTS ===');

  runTest('Scenarios 19 & 20: Student blocked from Dashboard route, Admin APIs, other student data & stripped DTO', () => {
    const students = StorageModel.getStudents();
    const stuA = students[0];
    const stuB = students[1];
    const qs = ExamController.getQuestionsForExam('A');
    const t0 = 1_700_000_000_000;

    const studentSession = AccessControlService.switchToStudent();
    assert.equal(AccessControlService.canAccessTab('timeAnalytics', studentSession), false);
    assert.equal(AccessControlService.canAccessTab('assessment', studentSession), true);

    const safeSession = ExamTimeService.startOrResumeAttempt({
      student: stuA,
      examId: 'A',
      examName: 'Đề A',
      questions: qs,
      nowMs: t0
    });

    // StudentSafeExamSession tuyệt đối KHÔNG chứa dữ liệu phân tích thời gian
    assert.equal('totalElapsedSeconds' in safeSession, false);
    assert.equal('questionTimes' in safeSession, false);
    assert.equal('visits' in safeSession, false);

    // Sinh viên gọi API Admin phải bị chặn 403 UnauthorizedAccessError
    assert.throws(
      () => TimeAnalyticsController.getOverviewMetrics({}, studentSession),
      UnauthorizedAccessError
    );
    assert.throws(
      () => TimeAnalyticsController.getFilteredAttempts({}, studentSession),
      UnauthorizedAccessError
    );
    assert.throws(
      () => TimeAnalyticsController.getAttemptDetail(safeSession.attemptId, studentSession),
      UnauthorizedAccessError
    );
    assert.throws(
      () => TimeAnalyticsController.exportFilteredCSV({}, studentSession),
      UnauthorizedAccessError
    );
    assert.throws(
      () => TimeAnalyticsController.exportFilteredXLSX({}, studentSession),
      UnauthorizedAccessError
    );

    // Sinh viên không được truy vấn dữ liệu phiên thi của sinh viên khác
    assert.throws(
      () => ExamTimeService.getStudentActiveSession(studentSession, stuA.id, stuB.id, 'A'),
      UnauthorizedAccessError
    );

    // Sai passcode không được cấp quyền Admin
    const badLogin = AccessControlService.loginAsAdmin('WRONG-PASS');
    assert.equal(badLogin.ok, false);

    // Đúng passcode -> mở khóa
    const goodLogin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE);
    assert.equal(goodLogin.ok, true);
    assert.equal(AccessControlService.canAccessTab('timeAnalytics', goodLogin.session), true);
  });

  runTest('Scenarios 16, 17 & 18: Admin overview metrics, filters, distribution thresholds, CSV & XLSX export', () => {
    const students = StorageModel.getStudents();
    const qsA = ExamController.getQuestionsForExam('A');
    const qsB = ExamController.getQuestionsForExam('B');
    const t0 = new Date('2026-12-06T09:00:00').getTime();

    const s1 = ExamTimeService.startOrResumeAttempt({
      student: students[0],
      examId: 'A',
      examName: 'Đề A',
      questions: qsA,
      nowMs: t0
    });
    ExamTimeService.enterQuestion({
      attemptId: s1.attemptId,
      question: qsA[1],
      questionIndex: 1,
      nowMs: t0 + 20_000
    });
    ExamController.submitTimedAttempt({
      attemptId: s1.attemptId,
      studentId: students[0].id,
      examSet: 'A',
      answers: s1.answers,
      nowMs: t0 + 120_000
    });

    const s2 = ExamTimeService.startOrResumeAttempt({
      student: students[1],
      examId: 'B',
      examName: 'Đề B',
      questions: qsB,
      nowMs: t0 + 300_000
    });
    ExamTimeService.checkpointFlush(s2.attemptId, t0 + 350_000);

    const admin = AccessControlService.loginAsAdmin(ADMIN_ACCESS_PASSCODE).session;
    const overview = TimeAnalyticsController.getOverviewMetrics({}, admin);
    assert.equal(overview.totalAttempts, 2);
    assert.equal(overview.completedAttempts, 1);
    assert.equal(overview.inProgressAttempts, 1);

    // Lọc theo Đề B & mã hồ sơ B02
    const filteredB = TimeAnalyticsController.getFilteredAttempts(
      { examId: 'B', studentCode: 'B02' },
      admin
    );
    assert.equal(filteredB.length, 1);
    assert.equal(filteredB[0].id, s2.attemptId);

    // Kiểm tra Distribution thresholds
    const detail1 = TimeAnalyticsController.getAttemptDetail(s1.attemptId, admin);
    const dist = TimeAnalyticsController.getDistributionStats(
      detail1.questionRecords,
      { fastMaxSeconds: 30, mediumMaxSeconds: 90 },
      admin
    );
    assert.equal(dist.fast, 1); // C1 = 20s
    assert.equal(dist.slow, 1); // C2 = 100s

    // Xuất CSV khớp bộ lọc
    const csv = TimeAnalyticsController.exportFilteredCSV({ examId: 'B' }, admin);
    assert.ok(csv.includes('FBU-2026-B02'));
    assert.ok(!csv.includes('FBU-2026-A01'));

    // Xuất Excel (.xlsx) khớp bộ lọc, có magic bytes PKZIP hợp lệ và đọc lại được 2 sheets
    const xlsxBytes = TimeAnalyticsController.exportFilteredXLSX({ examId: 'A' }, admin);
    assert.ok(xlsxBytes instanceof Uint8Array);
    assert.deepEqual(Array.from(xlsxBytes.slice(0, 4)), [0x50, 0x4b, 0x03, 0x04]);
    const wb = XLSX.read(xlsxBytes, { type: 'array' });
    assert.deepEqual(wb.SheetNames, ['TongQuanLuotThi', 'ChiTietTungCau']);
    const sheetSummary = XLSX.utils.sheet_to_json(wb.Sheets.TongQuanLuotThi);
    assert.equal(sheetSummary.length, 1);
    assert.equal(sheetSummary[0]['Mã hồ sơ'], 'FBU-2026-A01');
  });

  console.log(`\nALL TIME TRACKING & RBAC TESTS PASSED: ${passed}/${passed} passed.\n`);
} finally {
  await vite.close();
}
