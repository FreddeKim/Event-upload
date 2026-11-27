/**
 * Config.gs — 환경 설정
 *
 * 값은 스크립트 속성(프로젝트 설정 → 스크립트 속성)에 저장된 것이 우선이고,
 * 없으면 아래 DEFAULTS(테스트 환경)를 쓴다.
 * 테스트 → 실운영 전환 시 코드 수정 없이 스크립트 속성만 바꾸면 된다.
 */
var CONFIG_DEFAULTS = {
  SHEET_ID: '15WL60kIEx4SQjyjwDhKF4MnMRVSpvttj-r6VVB3Bgf8', // [테스트] 마케팅,디자인 협업
  SHEET_TAB: '글로벌 입력',
  ROOT_FOLDER_ID: '1oVAM-dH4_1XGFf04nq9MpJ1hy3JhQpPf',       // 테스트 '해외 디자인'
  DESIGNER_NAME: '김준우',
  // 연결 다리(Bridge.html)가 응답할 PWA 주소. 쉼표로 여러 개. 실험은 로컬, 이후 실제 PWA 주소 추가
  PWA_ORIGINS: 'http://localhost:8770,https://freddekim.github.io',
  // 텔레그램 완료 알림 — 비밀값이라 코드에는 비워 두고 **스크립트 속성에만** 넣는다 (공개 저장소에 올라가지 않게).
  // 비어 있으면 알림을 보내지 않는다 (테스트 중 실제 팀 채팅방으로 가는 사고 방지).
  TELEGRAM_BOT_TOKEN: '',
  TELEGRAM_CHAT_ID: '',
  TELEGRAM_LOG_SHEET_ID: ''   // 기존 스크립트의 알림 기록 시트 (선택)
};

function getConfig() {
  var props = PropertiesService.getScriptProperties().getProperties();
  var cfg = {};
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) {
    cfg[k] = props[k] || CONFIG_DEFAULTS[k];
  });
  return cfg;
}

/** 에디터에서 한 번 실행: 현재 기본값을 스크립트 속성에 기록 (권한 승인도 이때 진행됨) */
function setupConfig() {
  // 이미 들어 있는 속성(실운영 시트 ID·텔레그램 토큰 등)은 절대 덮어쓰지 않고, 없는 키만 기본값으로 채운다
  var store = PropertiesService.getScriptProperties();
  var have = store.getProperties();
  var add = {};
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) { if (!(k in have)) add[k] = CONFIG_DEFAULTS[k]; });
  store.setProperties(add, false);
  var shown = getConfig();
  if (shown.TELEGRAM_BOT_TOKEN) shown.TELEGRAM_BOT_TOKEN = '(설정됨)'; // 로그에 토큰을 남기지 않음
  Logger.log('새로 채운 키: ' + Object.keys(add).join(', ') + ' / 현재 설정: ' + JSON.stringify(shown));
}
