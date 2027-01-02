/**
 * worker/index.mjs — 간명 서버를 Cloudflare 안에서 돌리는 껍데기 (2027-01-02, Render 삭제 뒤)
 *
 *   화면(app/)은 정적 자산으로 그대로 나가고, /api/* 만 여기로 온다(wrangler.jsonc run_worker_first).
 *   판정·검사·Gemini 호출은 server/server.js 를 고치지 않고 그대로 쓴다.
 *
 * 왜 Durable Object 안에서 돌리나
 *   ① 무료 Worker 의 계산 한도는 요청당 10ms 인데 답 하나에 40~120ms 가 든다. Durable Object 는 30초다.
 *   ② 한국 접속이 홍콩을 거치면 Gemini 가 「User location is not supported」로 거절하는 일이 있다.
 *      locationHint 로 미국 서부에 두어 줄인다(보장은 아님 — 처음 만들 때만 듣는 힌트다. 옮기려면 방이름을 바꾼다).
 *   ③ 한도·캐시·통계가 한 곳의 메모리에 모인다(잠들면 비는 것은 Render 때와 같다). 저장소에는 아무것도 적지 않는다.
 */
import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';

const 포트 = 10000;
const 방이름 = 'relay-wnam-1';
let 켜짐 = null;
// 서버는 첫 요청 안에서 불러온다 — Cloudflare 는 요청 밖(모듈 첫머리)에서 시계가 1970년에 멈춰 있어, 불러올 때 오늘 날짜를 읽는 코드가 틀린다
const 켜기 = () => (켜짐 ||= import('../server/server.js').then(m => { (m.default || m).서버.listen(포트); }));

export class Relay extends DurableObject {
  async fetch(request) { await 켜기(); return handleAsNodeRequest(포트, request); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    url.pathname = url.pathname.slice('/api'.length);
    const 안 = new Request(url, request);
    // 시간당 한도는 실제 접속 주소로 센다 — 보낸 쪽이 적어 온 x-forwarded-for 는 믿지 않는다
    안.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') || 'unknown');
    return env.RELAY.get(env.RELAY.idFromName(방이름), { locationHint: 'wnam' }).fetch(안);
  },
};
