'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, ChartNoAxesCombined, Check,
  ChevronDown, ChevronRight, Fingerprint, MousePointerClick, PackageOpen, Search, Wallet,
} from 'lucide-react';
import {
  concerns, prompts, emptyAmounts, surveyTotals, storeLink, itemIsSafe,
  type Amounts, type Field, type Goal, type Stage,
} from '@/lib/quick-survey';
import { clearSurveyHandoff, saveSurveyHandoff, surveyHandoffFields } from '@/lib/quick-survey-handoff';
import { useDraftPreviewStage } from '@/lib/draft-preview-stage';
import { DiagnosisHeader } from './diagnosis-header';
import { QuickSurveyContact } from './quick-survey-contact';
import { QuickSurveyKeyword } from './quick-survey-keyword';
import { useDiagnosisBack } from './use-diagnosis-back';
import picker from './service-choice.module.css';
import styles from './quick-survey.module.css';

const steps = ['판매 상황', '가장 큰 고민', '추가 질문', '결과'];
const stages = [
  ['sell', '이미 판매 중이에요', '운영 중인 상품과 광고', 'player'],
  ['prep', '첫 판매를 준비해요', '상품 기획과 판매 준비', 'starter'],
] as const;
const icons = {
  'chart-no-axes-combined': ChartNoAxesCombined, 'mouse-pointer-click': MousePointerClick,
  wallet: Wallet, fingerprint: Fingerprint, search: Search, 'package-open': PackageOpen, 'badge-korean-won': Wallet,
};
const media = (process.env.NEXT_PUBLIC_BASE_PATH || '') + '/kn-motion/choice-';
const adConnection = process.env.NEXT_PUBLIC_AD_CONNECTION_PAGE_ENABLED === 'true'
  ? '/store/ads/connect/' : '/store/ads/manual-request/';
const won = (n: number) => n.toLocaleString('ko-KR') + '원';
const count = (n: number) => n.toLocaleString('ko-KR') + '건';

function MoneyReport({totals, ads}: {totals: ReturnType<typeof surveyTotals>; ads: boolean}) {
  const {margin, target, net} = totals;
  let title = '판매가와 주문 한 건에 드는 비용부터 확인하세요.';
  let action = '할인한 가격에서 원가, 수수료, 포장비와 배송비를 빼야 광고에 쓸 수 있는 금액을 알 수 있어요. 모르는 금액은 계산하지 않았어요.';
  if (margin !== null) {
    if (margin <= 0) {
      title = margin === 0 ? '광고에 쓸 여유가 없어요.' : '광고비를 쓰기 전부터 한 건에 ' + won(-margin) + '씩 손해예요.';
      action = '판매가에서 할인액을 줄이거나, 포장과 배송 조건을 바꿔 주문당 비용을 낮출 수 있는지 살펴보세요.';
    } else if (target !== null) {
      if (net === null) {
        title = '광고로 발생한 주문이 ' + count(target) + ' 이상이어야 해요.';
        action = '같은 달에 이 상품의 광고로 들어온 주문만 모아 비교해 보세요. 일반 주문은 제외해 주세요.';
      } else {
        title = net < 0 ? '광고비를 회수하려면 ' + count(Math.ceil(-net / margin)) + '이 더 필요해요.'
          : net === 0 ? '광고비를 정확히 회수했어요.' : '광고비를 빼고 ' + won(net) + '이 남았어요.';
        action = net < 0 ? '이 상품의 광고 주문으로는 ' + won(-net) + '이 부족해요. 예산을 늘리기 전에 주문으로 이어지지 않는 검색어부터 확인하세요.'
          : '다음 예산을 정할 때는 주문 한 건당 남길 목표 이익을 먼저 정하고, 그만큼을 광고비 한도에서 빼세요.';
      }
    } else {
      title = '한 주문을 얻는 데 ' + won(margin) + '을 쓰면 본전이에요.';
      action = '한 건에 남기고 싶은 이익을 이 금액에서 빼 보세요. 남은 금액이 주문 한 건에 쓸 수 있는 광고비예요.';
    }
  }
  return <>
    <h1 tabIndex={-1}>{ads ? '이 광고비를 회수하려면?' : '한 건 팔면 얼마나 남을까요?'}</h1>
    {margin !== null && <dl className={styles.metrics}>
      <div><dt>주문당 광고비 차감 전 이익</dt><dd>{won(margin)}</dd></div>
      {target !== null && <div><dt>한 달 광고비 회수에 필요한 주문</dt><dd>{count(target)}</dd></div>}
    </dl>}
    <div className={styles.advice}><strong>{title}</strong><p>{action}</p></div>
    <small className={styles.note}>주문당 상품 1개 기준이며 고정비와 세금은 제외했어요.</small>
  </>;
}

export function QuickSurvey() {
  const router = useRouter();
  const handoffDialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(0);
  const [stage, setStage] = useState<Stage>('sell');
  const [store, setStore] = useState('');
  const [item, setItem] = useState('');
  const [selected, setSelected] = useState<Goal | null>(null);
  const [detail, setDetail] = useState(-1);
  const [amounts, setAmounts] = useState<Amounts>(emptyAmounts);
  const [error, setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const confirmed = useRef({store:'', item:''});
  const preview = useDraftPreviewStage('/tools/survey/');
  const step = preview ? Number(preview.slice(-1)) : current;
  const prep = stage === 'prep';
  const mode = prep ? 'starter' : 'player';
  const goal = selected || (prep ? 'product' : 'buy');
  const concern = concerns[stage].find(row => row[3] === goal)![1];
  const ads = goal === 'ads';
  const follow = goal === 'ads' || goal === 'profit' ? null : prompts[goal];
  const answer = follow?.[1][Math.max(0, detail)];
  const totals = surveyTotals(amounts, ads);
  const link = prep ? '' : storeLink(store) || '';
  const url = link ? new URL(link) : null;
  const storeName = url && (/^(smartstore|brand)\.naver\.com$/.test(url.hostname) && url.pathname.split('/')[1] || url.hostname);
  const label = [storeName, item.trim()].filter(Boolean).join(' · ');
  const diagnosis = prep ? '스타터' : '플레이어';
  const destination = '/tools/' + mode + '/';
  const handoff = step === 3 && !preview ? surveyHandoffFields(mode, item, totals.price) : null;

  function continueDiagnosis(useValues: boolean) {
    if (useValues) {
      if (!handoff || !saveSurveyHandoff(mode, handoff.item, handoff.price ?? null)) {
        setError('이 브라우저에서 입력값을 옮길 수 없어요. 직접 입력하기를 선택해 주세요.');
        return;
      }
    } else if (!preview) {
      clearSurveyHandoff();
    }
    handoffDialog.current?.close();
    router.push(destination);
  }

  function move(next: number) {
    setError('');
    setCurrent(next);
  }
  const back = () => {
    if (handoffDialog.current?.open) return handoffDialog.current.close();
    move(Math.max(0, step-1));
  };
  useDiagnosisBack(step > 0, back, !preview);
  const last = useRef(step);
  useEffect(() => {
    if (last.current === step || preview) return;
    last.current = step;
    window.scrollTo({top: 0, behavior: 'instant'});
    panel.current?.querySelector('h1')?.focus({preventScroll: true});
  }, [step, preview]);
  function invalid(id: string, message: string) {
    setError(message);
    document.getElementById('survey-' + id)?.focus();
  }
  function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const first = e.currentTarget;
    const item = first.querySelector<HTMLInputElement>('#survey-item')!.value.trim();
    const link = storeLink(first.querySelector<HTMLInputElement>('#survey-store')?.value || '');
    if (link === null) return invalid('store', '공개된 스토어 주소를 확인하거나 빈칸으로 두세요.');
    if (!itemIsSafe(item)) return invalid('item', '주소나 연락처는 빼고 상품명이나 업종만 적어 주세요.');
    // Never reuse an earlier product's answers when the visitor edits step one.
    if (confirmed.current.store !== link || confirmed.current.item !== item) {
      setSelected(null);
      setDetail(-1);
      setAmounts(emptyAmounts);
    }
    confirmed.current = {store:link, item};
    setStore(link);
    setItem(item);
    move(1);
  }
  function calculate(e: FormEvent) {
    e.preventDefault();
    if (totals.error) {
      const key = totals.error;
      return invalid(key, key === 'orders' ? '주문 수는 0~999,999건 사이의 정수로 입력해 주세요.'
        : (key === 'cost' ? '0' : '1') + '~999,999,999원 사이의 금액을 숫자로 입력해 주세요.');
    }
    if (ads && amounts.orders.trim() && !amounts.budget.trim()) {
      return invalid('budget', '실제 주문과 비교하려면 같은 달 광고비를 적거나 주문 수를 비워 주세요.');
    }
    move(3);
  }
  function amount(key: Field, name: string, placeholder: string) {
    return <label>{name}<span className={styles.amount}><input id={'survey-' + key} type="text" inputMode="numeric"
      autoComplete="off" placeholder={placeholder} value={amounts[key]} onChange={e => {
        setError('');
        const raw = e.target.value;
        setAmounts({...amounts, [key]: raw});
      }}/><span>{key === 'orders' ? '건' : '원'}</span></span></label>;
  }
  const previous = <button className={styles.quiet} type="button" onClick={back}><ArrowLeft size={17}/>{step === 3 ? '답변 수정' : '이전'}</button>;
  const feedback = error && <p role="alert" className={styles.error}>{error}</p>;
  const tag = step === 0 ? '키츠노드 브랜드 설문' : step === 1 ? (prep ? '첫 판매 준비' : '판매 중인 스토어')
    : step === 2 ? (follow ? '한 가지만 더 여쭤볼게요' : ads ? '광고비 점검' : '판매 조건 점검')
    : follow ? '가장 먼저 확인할 한 가지' : '입력한 금액 기준';
  return <div className={picker.page}>
    <DiagnosisHeader active="survey"/>
    <main className={styles.main}>
      <ol className={styles.progress} aria-label="설문 진행 순서">
        {steps.map((name, i) => <li key={name} aria-current={i === Math.min(3,step) ? 'step' : undefined}
          className={i <= step ? styles.past : undefined}>
          <span>{i < step ? <Check size={15} strokeWidth={3}/> : i+1}</span>{name}
        </li>)}
      </ol>
      <section ref={panel} key={step} className={'kn-glass ' + styles.panel} data-preview-stage={'survey-'+step}
        data-analytics-survey={step < 3 ? '' : undefined}
        data-analytics-step={step === 0 ? 'stage' : step === 2 && !follow ? 'budget' : step < 3 ? 'support' : undefined}>
        {step < 4 && <div className={styles.overline}>{tag}</div>}
        {step === 0 && <form onSubmit={start}>
          <h1 tabIndex={-1}>지금, 어디부터 손보면 좋을까요?</h1>
          <p className={styles.lede}>판매 단계와 고민을 알려주세요. 가장 먼저 확인할 한 가지를 짚어드릴게요.</p>
          <div className={styles.pair} role="group" aria-label="판매 상황">
            {stages.map(([key, title, description, image]) => <button key={key} className={styles.pick} type="button"
              aria-pressed={key === stage} onClick={() => {
                if (stage !== key) { setStage(key); setSelected(null); setDetail(-1); setAmounts(emptyAmounts); setError(''); }
              }}>
              <img alt="" width="80" height="80" src={media+image+'.webp'}/>
              <span><strong>{title}</strong><small>{description}</small></span>
              <i aria-hidden="true">{stage === key && <Check size={14} strokeWidth={3}/>}</i>
            </button>)}
          </div>
          <div className={styles.fields}>
            {!prep && <label>스토어 주소 <em>선택</em>
              <input id="survey-store" type="text" inputMode="url" autoComplete="off" maxLength={500} placeholder="smartstore.naver.com/…"
                value={store} onChange={e=>{setStore(e.target.value);setError('');}}/></label>}
            <label>{prep ? '준비하는 상품' : '대표 상품 또는 업종'} <em>선택</em>
              <input id="survey-item" autoComplete="off" maxLength={60} placeholder="상품명이나 카테고리"
                value={item} onChange={e=>{setItem(e.target.value);setError('');}}/></label>
          </div>
          <small className={styles.note}>{prep ? '아직 상품을 정하지 않아도 돼요.' : '주소는 스토어 구분에만 사용해요. 매출과 광고 실적은 조회하지 않아요.'}</small>
          {feedback}
          <div className={styles.actions}><small><BadgeCheck size={17}/>로그인 없이 확인</small>
            <button className={styles.primary} type="submit">내 고민 선택하기 <ArrowRight size={19}/></button></div>
        </form>}
        {step === 1 && <>
          <h1 tabIndex={-1}>가장 먼저 해결하고 싶은 고민은요?</h1>
          <div className={styles.pair}>{concerns[stage].map(([icon,title,desc,key])=>{
            const Icon = icons[icon];
            return <button type="button" className={styles.pick} key={key} aria-pressed={key===selected}
              onClick={()=>{ if (selected !== key) {setDetail(-1);setAmounts(emptyAmounts);} setSelected(key);move(2); }}>
              <span className={styles.glyph}><Icon size={23}/></span>
              <span><strong>{title}</strong><small>{desc}</small></span>
            </button>;
          })}</div>
          <div className={styles.actions}>{previous}<small>하나를 고르면 다음 질문으로 이동해요.</small></div>
        </>}
        {step === 2 && (follow ? <>
          <h1 tabIndex={-1}>{follow[0]}</h1>
          <div className={styles.stack}>{follow[1].map(([text], index)=>
            <button type="button" key={text} className={styles.pick} aria-pressed={detail === index}
              onClick={()=>{setDetail(index);move(3);}}>{text}<ChevronRight size={20}/></button>)}</div>
          <div className={styles.actions}>{previous}</div>
        </> : <form onSubmit={calculate}>
          <h1 tabIndex={-1}>대표 상품 한 개만 볼게요.</h1>
          <p className={styles.lede}>같은 상품 기준으로 아는 금액만 적어 주세요. 모르는 칸은 비워두셔도 돼요.</p>
          <div className={styles.fields}>{amount('price', prep ? '예상 판매가' : '할인 후 판매가', '한 개 판매 금액')}
            {amount('cost','원가와 판매 비용 합계','광고비 제외')}</div>
          <small className={styles.note}>판매 비용에는 수수료와 판매자가 부담하는 포장·배송비를 포함해요.</small>
          {ads && <div className={styles.fields}>{amount('budget','한 달 광고비','계획 또는 집행액')}{amount('orders','같은 달 광고로 발생한 주문','실제 집행한 경우만')}</div>}
          {feedback}
          <div className={styles.actions}>{previous}<button className={styles.primary} type="submit">결과 보기 <ArrowRight size={18}/></button></div>
        </form>)}
        {step === 3 && <>
          {label && <p className={styles.context}>{label}</p>}
          {answer ? <>
            <h1 tabIndex={-1}>{answer[1]}</h1>
            <dl className={styles.details}><div><dt>선택한 고민</dt><dd>{concern}</dd></div><div><dt>현재 상황</dt><dd>{answer[0]}</dd></div></dl>
            <div className={styles.advice}><strong>먼저 할 일</strong><p>{answer[2]}</p></div>
          </> : <MoneyReport totals={totals} ads={ads}/>}
          <div className={styles.actions}>{previous}
            <button className={styles.primary} type="button" aria-haspopup={handoff ? 'dialog' : undefined}
              onClick={()=>{
                if (!handoff) return continueDiagnosis(false);
                clearSurveyHandoff();
                setError('');
                handoffDialog.current?.showModal();
              }}>{diagnosis}로 이어가기 <ArrowRight size={18}/></button>
            <button type="button" className={styles.secondary} onClick={()=>move(4)}>상담신청하러 가기 <ArrowUpRight size={17}/></button>
          </div>
          {['ads','buy','search','product'].includes(goal) && <QuickSurveyKeyword item={item}/>}
          {ads && <details className={styles.account}><summary>광고 계정으로 더 확인할 수 있는 항목 <ChevronDown size={18}/></summary>
            <p>광고 보고서에서 같은 기간의 지출과 구매 전환 수를 확인하세요. 상품 원가와 수수료는 별도로 확인해야 해요. 설문만으로 계정이 연결되거나 광고 운영이 위임되지는 않아요.</p>
            {process.env.NEXT_PUBLIC_AD_CONNECTION_ENABLED === 'true' && <Link href={adConnection}>광고 계정 연결 안내 <ArrowUpRight size={16}/></Link>}
          </details>}
        </>}
        {step === 4 && <QuickSurveyContact stage={stage} store={link} item={item} concern={concern} answer={answer?.[0] || ''} onBack={back}/>}
      </section>
      {handoff && <dialog ref={handoffDialog} className={styles.handoff}
        aria-labelledby="handoff-title" aria-describedby="handoff-note">
        <div className={styles.handoffTop}>
          <span className={styles.overline}>{diagnosis} · {prep ? '첫 판매 준비' : '사업 성장 진단'}</span>
          <button type="button" className={styles.quiet} onClick={()=>handoffDialog.current?.close()}>취소</button>
        </div>
        <h2 id="handoff-title">설문에 입력한 값을<br/>그대로 사용할까요?</h2>
        <dl className={styles.handoffValues}>
          {handoff.item && <div><dt>{prep ? '상품명' : '대표 상품 또는 업종'}</dt><dd>{handoff.item}</dd></div>}
          {handoff.price !== undefined && <div><dt>예상 판매가</dt><dd>{won(handoff.price)}</dd></div>}
        </dl>
        <p id="handoff-note">새 진단에 위 항목만 미리 채워요. 저장한 진단을 이어가면 기존 답변이 유지돼요.</p>
        {feedback}
        <div className={styles.handoffButtons}>
          <button type="button" className={styles.primary} onClick={()=>continueDiagnosis(true)}>입력값 사용하기 <ArrowRight size={18}/></button>
          <button type="button" className={styles.secondary} onClick={()=>continueDiagnosis(false)}>직접 입력하기</button>
        </div>
      </dialog>}
      {step === 3 && <button className={styles.quiet} type="button" onClick={()=>{
        confirmed.current = {store:'',item:''};
        setStore('');setItem('');setSelected(null);setStage('sell');setDetail(-1);setAmounts(emptyAmounts);move(0);
      }}>처음부터 다시 보기</button>}
    </main>
  </div>;
}
