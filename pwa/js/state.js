/**
 * state.js — 여러 파일이 함께 쓰는 화면 상태 (한곳에 모음)
 *
 * 규칙
 *  - 다른 파일의 상태는 S.xxx 로 "읽기만" 한다.
 *  - 바꿀 때는 그 상태의 주인 파일에서만 바꾸거나, 아래 함수(setTasks·clearTasks·setDesigner·markDoneStale)를 쓴다.
 *    주인: current=tasks.js · view=list.js(showView) · bridge=api.js · account=account.js(setAccount)
 *          panel·picked·knownFiles=drawer.js · bulk=bulk-ui.js · jobs=queue.js(addJob) · doneData=done.js
 *  - 한 파일 안에서만 쓰는 값은 여기 두지 않고 그 파일에 둔다.
 *
 * 화면 파일은 모듈 도구 없이 <script> 순서대로 읽힌다 (index.html). config.js·common.js 다음에 읽어야 한다.
 */
var S = {
  current: null,     // 할 일 목록 (서버 응답, 또는 지난 목록이면 stale=true)
  view: 'todo',      // 'todo' | 'done'
  designer: store('designer') || '', // 누구의 요청을 볼지 (빈 값 = 서버가 내 계정 기준으로 정함). 이 PC에 기억
  bridge: null,      // 서버 연결 (api.js connect)
  account: { state: 'checking', email: '', checkedAt: null, error: '' },
  panel: null,       // 열린 업로드 서랍
  picked: null,      // 아직 요청을 정하지 않은 파일들
  knownFiles: {},    // 폴더별 이미 있는 파일 이름 → id
  bulk: null,        // 폴더째 올리기 확인 표 { groups, ignored }
  jobs: [],          // 업로드 대기열
  doneData: null,    // 완료 탭 데이터
  doneStale: true    // 완료 탭을 다음에 열 때 새로 불러와야 함
};

/** 새 할 일 목록으로 교체 */
function setTasks(r) { S.current = r; }

/** 목록을 비움 (디자이너를 바꾸거나 연결을 다시 설정할 때). 완료 탭도 다시 불러오게 함 */
function clearTasks() { S.current = null; S.doneData = null; S.doneStale = true; }

/** 볼 디자이너를 바꾸고 이 PC에 기억 */
function setDesigner(d) { S.designer = d || ''; store('designer', S.designer); }

/** 완료 탭은 다음에 열 때 새로 불러옴 */
function markDoneStale() { S.doneStale = true; }
