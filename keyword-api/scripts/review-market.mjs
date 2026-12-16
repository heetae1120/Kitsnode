import {readFileSync, writeFileSync, realpathSync} from 'node:fs';
import {dirname, resolve, basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {previewCatalog, approveCatalog} from '../src/reviewed-catalog.mjs';
import {template} from '../src/market-template.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
function save(path, content) {
  if (!path) throw Error('저장할 비공개 경로를 지정하세요.');
  const destination = resolve(realpathSync(dirname(path)), basename(path));
  if (destination.startsWith(root)) throw Error('파일은 저장소 밖의 비공개 경로를 지정하세요.');
  writeFileSync(destination, content, {flag: 'wx', mode: 0o600});
}
function run() {
  if (process.argv[2] === '--template') {
    save(process.argv[3], JSON.stringify(template, null, 2) + '\n');
    return;
  }

  const [file, confirmation, output] = process.argv.slice(2);
  if (!file) throw Error('원본 JSON 경로를 입력하세요.');
  const path = realpathSync(file);
  if (path.startsWith(root)) throw Error('원본은 저장소 밖의 비공개 경로에 보관하세요.');
  const raw = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  const records = Array.isArray(raw) ? raw : [raw];
  const sources = JSON.parse(process.env.STARTER_MARKET_SOURCES || '[]');
  const now = Date.now();
  if (!confirmation) {
    const checked = previewCatalog(records, sources, now);
    for (const {summary: s, preview} of checked.entries) {
      console.log(s.keyword, s.spec, s.source, s.observedAt, s.device, preview);
      if (s.ads) console.log('검수 광고 가격', s.ads);
      if (s.rivals.length) {
        console.log('노출 상품 수 기준 대표 상품');
        console.table(s.rivals.map(({brand, title, price, hits}) => ({brand, title, price, hits})));
      }
      if (s.reviewLeaders.length) console.log('브랜드별 누적 리뷰 최다 상품');
      console.table(s.reviewLeaders.map(({brand, title, price, total}) => ({brand, title, price, total})));
    }
    console.log('검수 확인값', checked.confirmation);
  } else {
    const data = approveCatalog(records, sources, now, confirmation);
    save(output, 'STARTER_MARKET_CATALOG=' + data + '\n');
    console.log('승인 파일 생성 완료. 요약을 담은 서버 전용 파일입니다.');
  }
}
try {
  run();
} catch (error) {
  console.error(error instanceof SyntaxError ? 'JSON 형식을 확인하세요.' : error.message);
  process.exitCode = 1;
}
