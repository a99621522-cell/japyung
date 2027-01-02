/**
 * worker/index.mjs — 간명 서버를 Cloudflare 안에서 돌리는 껍데기 (2027-01-02, Render 삭제 뒤)
 *
 *   모든 요청이 여기로 먼저 온다(wrangler.jsonc run_worker_first). 화면(app/)과 /api/* 를 내준다. 검색에 안 걸리게 noindex 를 붙인다.
 *
 * 기본은 열려 있다 — 주소를 아는 사람이면 바로 쓴다(2027-01-02, 사용자 「그냥 자치법규 정비처럼 할 수 없어?」).
 * 나중에 잠그고 싶으면: Cloudflare Secret INVITE_KEY(열 글자 이상)를 넣는 것만으로 초대 링크 방식이 켜진다.
 *   https://…workers.dev/?invite=<INVITE_KEY> 로 한 번 들어오면 그 기기에 쿠키를 심고 주소에서 열쇠를 지운다.
 *   넣었는데 열 글자보다 짧으면 아무도 못 들어온다. 바꾸면 전에 들어온 기기도 모두 풀린다.
 *   저장소가 공개라 열쇠를 코드에 적지 말 것.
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

const 쿠키이름 = 'ganmyeong_invite';
const 열린것 = new Set(['/manifest.json', '/icon-192.png', '/icon-512.png', '/icon-512-maskable.png', '/privacy.html', '/privacy']);
async function 표(열쇠) {   // 쿠키에는 열쇠가 아니라 그 해시를 둔다
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ganmyeong:' + 열쇠));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
const 쿠키 = 값 => `${쿠키이름}=${값}; Path=/; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax`;
const 잠긴화면 = `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>간명</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#F4EEE2;color:#3a3226;font-family:system-ui,sans-serif"><main style="padding:24px;text-align:center;line-height:1.7"><h1 style="font-size:24px">간명</h1><p>초대받은 분만 볼 수 있습니다.<br>카카오톡으로 받으신 링크를 다시 눌러 주세요.</p></main></body></html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const 열쇠 = String(env.INVITE_KEY || '').trim();
    const 맞는표 = 열쇠.length >= 10 ? await 표(열쇠) : null;
    const 받은열쇠 = url.searchParams.get('invite');
    if (맞는표 && 받은열쇠 && await 표(받은열쇠.trim()) === 맞는표)
      return new Response(null, { status: 302, headers: { Location: '/', 'Set-Cookie': 쿠키(맞는표), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    const 잠금 = 열쇠 !== '';
    const 초대됨 = !잠금 || 맞는표 && (request.headers.get('cookie') || '').split(';').some(c => c.trim() === `${쿠키이름}=${맞는표}`);
    const api = url.pathname.startsWith('/api/');
    if (!초대됨 && !열린것.has(url.pathname)) {
      if (api) return Response.json({ 성공: false, 오류: '초대 링크로 다시 들어와 주세요', 사유: '초대 링크로 다시 들어와 주세요', 본문: null }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
      return new Response(잠긴화면, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    if (!api) {
      const 답 = await env.ASSETS.fetch(request);
      if (url.pathname !== '/') return 답;
      const 새 = new Response(답.body, 답);
      새.headers.set('X-Robots-Tag', 'noindex, nofollow');
      if (맞는표 && 초대됨) 새.headers.append('Set-Cookie', 쿠키(맞는표));   // 들어올 때마다 기한을 늘린다
      return 새;
    }
    url.pathname = url.pathname.slice('/api'.length);
    const 안 = new Request(url, request);
    // 시간당 한도는 실제 접속 주소로 센다 — 보낸 쪽이 적어 온 x-forwarded-for 는 믿지 않는다
    안.headers.set('x-forwarded-for', request.headers.get('cf-connecting-ip') || 'unknown');
    return env.RELAY.get(env.RELAY.idFromName(방이름), { locationHint: 'wnam' }).fetch(안);
  },
};
