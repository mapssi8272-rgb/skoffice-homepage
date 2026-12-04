// 네이버 블로그 최근 글을 가져와 홈페이지 "블로그 소식" 칸에 쓸 파일을 만든다.
//
//   node scripts/fetch-blog.mjs
//
// 만드는 것
//   - blog-posts.js        : 최근 글 목록 (제목, 날짜, 글 주소, 사진 경로)
//   - blog-install.js      : "설치후기" 카테고리 글만 최근 10개 — skoffice.kr 첫 화면 「제품이 설치 된 곳들」 칸이 읽는다
//   - images/blog/*.jpg    : 글마다 대표 사진 한 장 (네이버 사진은 다른 사이트에서 바로 띄우면 막히는 일이 있어 내려받아 둔다)
// 목록이 바뀌지 않았으면 파일을 건드리지 않는다.
// Node.js 18 이상이면 따로 설치할 것 없이 돌아간다.

import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BLOG_ID = 'mapssi8274';
const COUNT = 6;
const INSTALL_CATEGORY = '설치후기';
const INSTALL_COUNT = 10;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_JS = path.join(ROOT, 'blog-posts.js');
const OUT_INSTALL = path.join(ROOT, 'blog-install.js');
const IMG_DIR = path.join(ROOT, 'images', 'blog');
const RSS_URL = `https://rss.blog.naver.com/${BLOG_ID}.xml`;
const UA = 'Mozilla/5.0 (compatible; skoffice-homepage-blog-fetch)';

function cdata(s) {
  return (s ?? '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? cdata(m[1]) : '';
}
function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}
function kstDate(pubDate) {
  const d = new Date(pubDate);
  if (Number.isNaN(d.getTime())) return '';
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${k.getUTCFullYear()}.${p(k.getUTCMonth() + 1)}.${p(k.getUTCDate())}`;
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}

async function downloadImage(url, file) {
  // 홈페이지 카드에 맞게 큰 사진(가로 400)으로 받는다
  const big = url.replace(/([?&])type=[^&]*/, '$1type=w400');
  for (const u of [big, url]) {
    try {
      const res = await fetch(u, { headers: { 'User-Agent': UA, Referer: 'https://blog.naver.com/' } });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) continue;
      await writeFile(file, buf);
      return true;
    } catch { /* 다음 주소로 */ }
  }
  return false;
}

async function main() {
  const xml = await fetchText(RSS_URL);
  const blogTitle = decodeEntities(tag(xml.split('<item>')[0], 'title'));
  const all = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
  if (all.length === 0) throw new Error('블로그 글을 하나도 찾지 못했습니다. 블로그가 공개 상태인지 확인하세요.');

  await mkdir(IMG_DIR, { recursive: true });
  const cache = new Map(); // logNo → 글 (사진은 한 번만 받는다)
  async function toPost(it) {
    const guid = tag(it, 'guid') || tag(it, 'link');
    const logNo = (guid.match(/(\d{6,})/) || [])[1];
    if (!logNo) return null;
    if (cache.has(logNo)) return cache.get(logNo);
    const link = `https://blog.naver.com/${BLOG_ID}/${logNo}`;
    const title = decodeEntities(tag(it, 'title')).replace(/\s+/g, ' ');
    const date = kstDate(tag(it, 'pubDate'));
    const imgSrc = (tag(it, 'description').match(/<img[^>]+src="([^"]+)"/) || [])[1];
    let image = null;
    const file = path.join(IMG_DIR, `${logNo}.jpg`);
    if (existsSync(file)) image = `images/blog/${logNo}.jpg`;
    else if (imgSrc && (await downloadImage(decodeEntities(imgSrc), file))) image = `images/blog/${logNo}.jpg`;
    const post = { title, date, link, image };
    cache.set(logNo, post);
    return post;
  }

  // 1) 최근 글 (블로그 소식용)
  const posts = [];
  for (const it of all.slice(0, COUNT)) { const p = await toPost(it); if (p) posts.push(p); }
  // 2) "설치후기" 카테고리 글만 (skoffice.kr 「제품이 설치 된 곳들」용)
  const install = [];
  for (const it of all) {
    if (install.length >= INSTALL_COUNT) break;
    if (decodeEntities(tag(it, 'category')).trim() !== INSTALL_CATEGORY) continue;
    const p = await toPost(it); if (p) install.push(p);
  }

  // 두 목록 어디에도 없는 글의 사진은 지운다
  const keep = new Set([...posts, ...install].filter((p) => p.image).map((p) => path.basename(p.image)));
  for (const f of await readdir(IMG_DIR)) {
    if (!keep.has(f)) await unlink(path.join(IMG_DIR, f));
  }

  const blog = { title: blogTitle, url: `https://blog.naver.com/${BLOG_ID}` };
  const head = '// 이 파일은 scripts/fetch-blog.mjs 가 자동으로 만듭니다. 직접 고치지 마세요.\n';
  const outputs = [
    [OUT_JS, `${head}window.BLOG_POSTS = ${JSON.stringify({ blog, posts }, null, 2)};\n`, `글 ${posts.length}개`],
    [OUT_INSTALL, `${head}window.BLOG_INSTALL = ${JSON.stringify({ blog, category: INSTALL_CATEGORY, posts: install }, null, 2)};\n`, `설치후기 ${install.length}개`],
  ];
  for (const [file, js, what] of outputs) {
    const old = existsSync(file) ? await readFile(file, 'utf8') : '';
    if (old === js) console.log(`${path.basename(file)}: 바뀐 것 없음 (${what})`);
    else { await writeFile(file, js, 'utf8'); console.log(`${path.basename(file)} 를 새로 만들었습니다 (${what})`); }
  }
  for (const p of posts) console.log(`  [최근] ${p.date}  ${p.image ? '사진O' : '사진X'}  ${p.title}`);
  for (const p of install) console.log(`  [설치후기] ${p.date}  ${p.image ? '사진O' : '사진X'}  ${p.title}`);
}

main().catch((e) => {
  console.error('블로그 글을 가져오지 못했습니다:', e.message);
  process.exit(1);
});
