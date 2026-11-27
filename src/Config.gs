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
  PWA_ORIGINS: 'http://localhost:8770,https://freddekim.github.io'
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
  PropertiesService.getScriptProperties().setProperties(CONFIG_DEFAULTS);
  Logger.log('스크립트 속성 저장 완료: ' + JSON.stringify(getConfig()));
}
