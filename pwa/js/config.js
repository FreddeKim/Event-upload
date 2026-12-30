/**
 * config.js — 설정값
 * 버전·드라이브 주소·국가 순서/색·기본 웹앱 주소. 다른 파일보다 먼저 읽힌다.
 * 버전(CLIENT_VERSION)은 서버(Code.gs·Core.gs)와 같아야 한다 — tests/version.test.js 가 검사.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). 함수·전역 변수는 파일끼리 공유된다.
 */
// 서버(Code.gs·Core.gs) 버전과 같아야 한다 — tests/version.test.js 가 검사
var CLIENT_VERSION = '2026.12.30-1';

var DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

var PARALLEL = 3;

var ALLOWED = /\.(jpe?g|png)$/i;

var COUNTRY_ORDER = ['일본', '중국', '태국', '대만', '영어'];

var SHADE = { '일본': 'var(--sh-jp)', '중국': 'var(--sh-cn)', '태국': 'var(--sh-th)', '대만': 'var(--sh-tw)', '영어': 'var(--sh-en)' };

var LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

// 팀원이 링크만 받아 바로 쓰도록 웹앱 주소를 기본값으로 둔다 (회사 계정 로그인이 있어야만 열리므로 주소가 공개돼도 안전).
// 연결 설정에서 다른 주소로 바꾸면 그 주소가 우선한다.
var DEFAULT_EXEC_URL = 'https://script.google.com/a/macros/daplan.com/s/AKfycbwCUJFOFNNDq1FGXGhw1nEXbLAhQ8TAxG0NSgMI0FOeM5fAafbUQPtwCJVLP-shDTJC/exec';

// 누구의 요청을 볼지 (빈 값 = 서버가 내 계정 기준으로 정함). 팀장님처럼 배정이 없는 사람은 화면에서 고른다
var chosenDesigner = '';
