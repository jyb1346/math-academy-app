/**
 * 🔒 중·고등 성적 분석 센터 비공개 파일럿 접근 제어
 * - 테스트 서버(dev): SCORES_OWNER_ONLY_PREVIEW = false (전체 선생님/시연 가능)
 * - 본서버(main): SCORES_OWNER_ONLY_PREVIEW = true (장영배 원장님 단독 사용)
 *   ※ 1월 정식 오픈 시 main에서 SCORES_OWNER_ONLY_PREVIEW = false 로 변경하면 즉시 전체 공개됩니다.
 */
export const SCORES_OWNER_ONLY_PREVIEW = false;

const OWNER_USER_ID = '9903ca14-11ad-4d81-95f5-c9ded19f98ff';
const OWNER_EMAILS = new Set(['teacher@test.com', '11']);

export function canAccessScoresFeature(user) {
  if (!user) return false;
  if (!SCORES_OWNER_ONLY_PREVIEW) {
    return user.role === 'TEACHER' || user.role === 'HEAD_TEACHER' || user.role === 'ADMIN';
  }
  return (
    String(user.id || '') === OWNER_USER_ID ||
    OWNER_EMAILS.has(String(user.email || '').trim().toLowerCase())
  );
}

export function canViewStudentScoresWidget(user) {
  if (!user) return false;
  if (SCORES_OWNER_ONLY_PREVIEW) return false;
  return true;
}
