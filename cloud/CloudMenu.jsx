import React, {useEffect, useId, useRef, useState} from 'react';
import {Check, CircleUserRound, Copy, Download, Link2, Link2Off, LogOut, RefreshCw, Save, Share2, Trash2, UserRoundX, X} from 'lucide-react';
import {accountKey, cloudRequest, deleteCloud, HANDLE, loadCloud, PROVIDER_NAMES, saveCloud, setHandle, shareProject, SLUG, shareUrl, startSignIn,
  suggestHandle, unlinkIdentity, unshareProject} from './client.js';
import {cn} from '../src/lib/utils';
import {Button} from '../src/components/ui/button';
import {Input} from '../src/components/ui/input';

const LABELS = {github: 'GitHub', google: 'Google'};

export function GitHubMark() {
  return <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>;
}

function GoogleMark() {
  return <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>;
}

const MARKS = {github: GitHubMark, google: GoogleMark};

// Session state lives in the app shell, outside the workspace that remounts on every
// dataset switch, so the status fetch, the sign-in popup and its listeners survive it.
export function useCloudSession({enabled = true} = {}) {
  const [status, setStatus] = useState(null), [projects, setProjects] = useState([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const popup = useRef(null), locked = useRef(false), alive = useRef(false), pending = useRef(false), shown = useRef('');

  async function refresh() {
    const next = await (await cloudRequest('/status')).json();
    if (!alive.current) return;
    // Another account's list must go before the new one is fetched, whether or not that fetch succeeds.
    const key = accountKey(next.account);
    if (key !== shown.current) { shown.current = key; setProjects([]); }
    setStatus(next);
    if (next.account) pending.current = false;
    if (next.account && !next.account.deleting) {
      const data = await (await cloudRequest('/projects')).json();
      if (alive.current) setProjects(data.projects);
    } else setProjects([]);
  }

  async function run(action) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (failure) {
      if (alive.current) {
        // No reflected server text, object paths, names, or provider details.
        setError(failure.status === 401 ? '다시 로그인해 주세요.' :
          failure.status === 409 && failure.code === 'last_identity' ? '마지막 로그인 수단은 해제할 수 없습니다.' :
          failure.status === 409 && failure.code === 'handle_taken' ? '이미 쓰이는 이름입니다. 다른 이름을 골라 주세요.' :
          failure.status === 409 && failure.code === 'slug_taken' ? '이 주소는 다른 프로젝트가 쓰고 있습니다. 다른 주소를 골라 주세요.' :
          failure.status === 409 && failure.code === 'handle_required' ? '먼저 공유 주소에 쓸 이름을 정해 주세요.' :
          failure.status === 400 && (failure.code === 'invalid_handle' || failure.code === 'invalid_slug') ? '영문 소문자, 숫자, 하이픈(-)만 쓸 수 있습니다.' :
          failure.status === 409 ? '저장 공간이 가득 찼거나, 다른 작업이 진행 중이거나, 오늘 저장 한도에 도달했습니다. 잠시 뒤 새로 고침하고 다시 시도해 주세요.' :
          '클라우드 작업을 완료하지 못했습니다. 새로 고침한 뒤 다시 시도해 주세요. 마지막 저장은 이미 끝났을 수 있습니다.');
        if (failure.status === 401) { setStatus(value => value && {...value, account: null}); setProjects([]); }
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  useEffect(() => {
    // Builds with private projects switched off make no cloud request at all.
    if (!enabled) return undefined;
    alive.current = true;
    // A disabled, missing or foreign API leaves the menu hidden; no error is shown.
    void (async () => { try { await refresh(); } catch { /* stays hidden */ } })();
    function signedIn(event) {
      if (event.origin !== window.location.origin || event.source !== popup.current || !popup.current ||
          event.data?.type !== 'netview-cloud-auth') return;
      popup.current.close(); popup.current = null; pending.current = false;
      if (event.data.ok === true) void run(async () => {
        await refresh();
        if (event.data.result === 'linked') setNotice('계정을 연결했습니다. 이제 두 방법 중 어느 쪽으로도 로그인할 수 있습니다.');
      });
      else setError(event.data.result === 'identity_in_use'
        ? '그 계정은 이미 다른 NetView 계정에 연결되어 있어 연결하지 못했습니다.'
        : '로그인하지 못했습니다. 다시 시도해 주세요.');
    }
    // A provider page with opener isolation can sever the popup's opener. Then the
    // popup cannot notify us, so check again when the user comes back to this window.
    function focused() { if (pending.current && !locked.current) void run(refresh); }
    window.addEventListener('message', signedIn);
    window.addEventListener('focus', focused);
    return () => {
      alive.current = false;
      window.removeEventListener('message', signedIn);
      window.removeEventListener('focus', focused);
      popup.current?.close();
    };
  }, [enabled]);

  function signIn(provider, link = false) {
    if (locked.current) return;
    if (popup.current && !popup.current.closed) { popup.current.focus(); return; }
    // Open synchronously in the gesture; no tokens or codes are read here.
    const child = window.open('about:blank', `netview-cloud-${crypto.randomUUID()}`, 'popup,width=520,height=680');
    if (!child) { setError('로그인 창이 차단되었습니다. 팝업을 허용한 뒤 다시 시도해 주세요.'); return; }
    popup.current = child;
    void run(async () => {
      try {
        const url = await startSignIn(provider, {link});
        if (child.closed) throw new Error('Window closed.');
        pending.current = true;
        child.location.replace(url);
      } catch (failure) { child.close(); popup.current = null; throw failure; }
    });
  }

  return {status, projects, setProjects, busy, error, notice, setNotice, refresh, run, signIn};
}

export default function CloudMenu({session, getSnapshot, onRestore}) {
  const {status, projects, setProjects, busy, error, notice, setNotice, refresh, run, signIn} = session;
  const [name, setName] = useState('');
  // Share links: the account's public name, the project whose share panel is open, its slug field.
  const [handleDraft, setHandleDraft] = useState(null), [sharing, setSharing] = useState(null), [slug, setSlug] = useState(''), [copied, setCopied] = useState('');
  const dialog = useRef(null), trigger = useRef(null), restoring = useRef(null);
  const id = useId();

  // Closing the dialog by any route (button, backdrop, Esc) cancels a download in flight,
  // so a late result never replaces what the user did after closing.
  useEffect(() => () => restoring.current?.abort(), []);
  function closed() { restoring.current?.abort(); restoring.current = null; trigger.current?.focus(); }
  function close() { dialog.current?.close(); }
  if (status?.enabled !== true) return null;
  const account = status.account, providers = (status.providers ?? []).filter(provider => Object.hasOwn(LABELS, provider));
  const identities = (account?.identities ?? []).filter(item => Object.hasOwn(LABELS, item.provider));
  const used = projects.reduce((sum, project) => sum + project.bytes, 0) / 1_000_000;
  // The server reports its quota; the fallback only covers a status from an older Worker.
  const limits = {projects: status.limits?.projects ?? 10, bytes: status.limits?.bytes ?? 100_000_000};
  const icon = 'size-9 rounded-full';
  const handle = account?.handle ?? null, editingHandle = handleDraft !== null;
  const origin = window.location.origin;
  async function copy(url) {
    try { await navigator.clipboard.writeText(url); setCopied(url); setTimeout(() => setCopied(value => value === url ? '' : value), 2000); }
    catch { window.prompt('이 주소를 복사하세요.', url); }
  }

  return <div className="cloudMenu flex-none">
    <Button ref={trigger} variant="outline" className="cloudTrigger rounded-full bg-background px-3.5" title="계정과 클라우드 저장" aria-label="계정과 클라우드 저장"
      aria-haspopup="dialog" aria-controls={id} onClick={() => { dialog.current?.showModal(); void run(refresh); }}>
      <CircleUserRound aria-hidden="true"/><span className="buttonLabel">{account ? '계정' : '로그인'}</span>
    </Button>
    <dialog className="m-auto max-h-[calc(100dvh-32px)] w-[400px] max-w-[calc(100%-24px)] overflow-auto rounded-2xl border bg-popover p-5 text-left text-sm text-foreground shadow-xl backdrop:bg-black/40"
      id={id} ref={dialog} aria-labelledby={`${id}-title`} onClose={closed} onClick={event => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
        }
      }}>
      <header className="mb-4 flex items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="text-base font-semibold tracking-tight">클라우드 저장</h2>
        <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label="닫기" title="닫기" onClick={close}><X aria-hidden="true"/></Button>
      </header>
      {account ? <div className="flex items-center gap-2 border-b pb-4">
        <span className="min-w-0 flex-1 break-words">
          <strong className="font-semibold">{account.name || `${LABELS[account.provider] ?? ''} 사용자`}</strong>
          <span className="ml-1.5 text-xs text-muted-foreground">{LABELS[account.provider] ?? ''} 계정</span>
        </span>
        <Button variant="outline" size="icon" className={icon} disabled={busy} aria-label="새로 고침" title="새로 고침" onClick={() => run(refresh)}><RefreshCw aria-hidden="true"/></Button>
        <Button variant="outline" className="rounded-full px-3.5" disabled={busy} onClick={() => run(async () => {
          await cloudRequest('/logout', {method: 'POST'}); setProjects([]); await refresh(); setNotice('로그아웃했습니다.');
        })}><LogOut aria-hidden="true"/>로그아웃</Button>
      </div> : <div className="grid gap-2 border-b pb-4">
        <p className="mb-1 leading-relaxed text-muted-foreground">로그인하면 지금 보는 네트워크를 개인 클라우드에 저장하고 다른 기기에서 다시 열 수 있습니다.</p>
        {providers.map(provider => {
          const Mark = MARKS[provider];
          return <Button key={provider} variant="outline" className="h-10 w-full rounded-full" disabled={busy} onClick={() => signIn(provider)}>
            <Mark/>{LABELS[provider]}로 로그인
          </Button>;
        })}
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">로그인 제공자, 그 제공자의 사용자 ID, 표시 이름만 저장합니다. 이메일 주소는 받지 않습니다.</p>
      </div>}
      {account && !account.deleting && <section className="mt-4 grid gap-2" aria-labelledby={`${id}-methods`}>
        <h3 id={`${id}-methods`} className="text-xs font-medium text-muted-foreground">로그인 수단</h3>
        {PROVIDER_NAMES.filter(provider => providers.includes(provider) || identities.some(item => item.provider === provider)).map(provider => {
          const Mark = MARKS[provider], linked = identities.find(item => item.provider === provider);
          return <div key={provider} className="flex items-center gap-2.5 rounded-xl border px-3 py-2">
            <span className="flex size-4 flex-none [&>svg]:size-4" aria-hidden="true"><Mark/></span>
            <span className="min-w-0 flex-1 truncate">{LABELS[provider]}
              <span className="ml-1.5 text-xs text-muted-foreground">{linked ? linked.name || '연결됨' : '연결 안 됨'}</span></span>
            {linked
              ? <Button variant="ghost" size="sm" className="rounded-full" disabled={busy || identities.length < 2}
                  title={identities.length < 2 ? '마지막 로그인 수단은 해제할 수 없습니다.' : `${LABELS[provider]} 연결 해제`}
                  aria-label={`${LABELS[provider]} 연결 해제`} onClick={() => run(async () => {
                    if (!window.confirm(`${LABELS[provider]} 연결을 해제할까요? 저장한 프로젝트는 그대로 남고, 앞으로 ${LABELS[provider]}로는 이 계정에 로그인할 수 없습니다.`)) return;
                    await unlinkIdentity(provider); await refresh(); setNotice(`${LABELS[provider]} 연결을 해제했습니다.`);
                  })}>연결 해제</Button>
              : <Button variant="outline" size="sm" className="rounded-full" disabled={busy}
                  aria-label={`${LABELS[provider]} 계정 연결`} onClick={() => signIn(provider, true)}>연결</Button>}
          </div>;
        })}
        {identities.length < 2 && <p className="text-xs leading-relaxed text-muted-foreground">다른 로그인 수단을 연결하면 어느 쪽으로 로그인해도 같은 프로젝트가 열립니다.</p>}
      </section>}
      {account && !account.deleting && <section className="mt-4 grid gap-2" aria-labelledby={`${id}-handle`}>
        <h3 id={`${id}-handle`} className="text-xs font-medium text-muted-foreground">공유 주소 이름</h3>
        {handle && !editingHandle ? <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-2.5 py-1.5 font-mono text-xs">{origin.replace(/^https?:\/\//, '')}/{handle}/…</code>
          <Button variant="ghost" size="sm" className="rounded-full" disabled={busy} onClick={() => setHandleDraft(handle)}>바꾸기</Button>
        </div> : <form className="grid gap-1.5" onSubmit={event => { event.preventDefault(); const next = (handleDraft ?? suggestHandle(account.name)).trim();
          if (handle && next !== handle && !window.confirm('이름을 바꾸면 지금까지 공유한 링크가 모두 새 주소로 바뀌고, 옛 주소는 열리지 않습니다. 바꿀까요?')) return;
          void run(async () => { await setHandle(next); await refresh(); setHandleDraft(null); setNotice('공유 주소 이름을 정했습니다.'); }); }}>
          <div className="flex gap-2">
            <Input aria-label="공유 주소 이름" value={handleDraft ?? suggestHandle(account.name)} maxLength={30} disabled={busy} placeholder="예: my-lab"
              onChange={event => setHandleDraft(event.target.value.toLowerCase())}/>
            <Button type="submit" variant="outline" className="rounded-full px-3.5" disabled={busy || !HANDLE.test((handleDraft ?? suggestHandle(account.name)).trim())}>저장</Button>
            {editingHandle && handle && <Button type="button" variant="ghost" className="rounded-full px-3" disabled={busy} onClick={() => setHandleDraft(null)}>취소</Button>}
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">영문 소문자, 숫자, 하이픈으로 3~30자. 공유 링크 {origin.replace(/^https?:\/\//, '')}/<strong>이름</strong>/주소 의 앞부분이 됩니다.</p>
        </form>}
      </section>}
      {account && !account.deleting && <>
        <form className="mt-4" onSubmit={event => { event.preventDefault(); void run(async () => {
          await saveCloud(name.trim(), getSnapshot()); setName(''); await refresh(); setNotice('비공개로 저장했습니다.');
        }); }}>
          <label htmlFor={`${id}-name`} className="mb-1.5 block text-xs font-medium text-muted-foreground">새 프로젝트 이름</label>
          <div className="flex gap-2">
            <Input id={`${id}-name`} value={name} maxLength={100} required disabled={busy} onChange={event => setName(event.target.value)}/>
            <Button type="submit" size="icon" className={icon} disabled={busy || !name.trim() || projects.length >= limits.projects}
              title="새 비공개 프로젝트로 저장" aria-label="새 비공개 프로젝트로 저장"><Save aria-hidden="true"/></Button>
          </div>
        </form>
        <p className="mt-3 text-xs text-muted-foreground">프로젝트 {projects.length}/{limits.projects}개, {used.toFixed(1)}/{limits.bytes / 1_000_000} MB 사용</p>
        <ul className="my-3 grid">{projects.map(project => <li key={project.id} className="flex flex-wrap items-center gap-2 border-b py-3 last:border-b-0">
          <div className="min-w-0 flex-1">
            <strong className="block break-words font-medium">{project.name}</strong>
            <small className="block text-xs text-muted-foreground">{(project.bytes / 1_000_000).toFixed(2)} MB{project.state !== 'ready' ? ', 저장 미완료' : ''}{project.share ? ', 링크 공유 중' : ''}</small>
          </div>
          <Button variant={sharing === project.id ? 'secondary' : 'outline'} size="icon" className={icon} disabled={busy || project.state !== 'ready'}
            title="링크로 공유" aria-label={`${project.name} 링크로 공유`} aria-expanded={sharing === project.id}
            onClick={() => { setSharing(value => value === project.id ? null : project.id); setSlug(project.share ?? ''); }}><Share2 aria-hidden="true"/></Button>
          <Button variant="outline" size="icon" className={icon} disabled={busy || project.state !== 'ready'} title="불러오기" aria-label={`${project.name} 불러오기`}
            onClick={() => run(async () => {
              if (!window.confirm('지금 보는 네트워크를 이 프로젝트로 바꿀까요?')) return;
              const request = new AbortController();
              restoring.current = request;
              let session;
              try { session = await loadCloud(project.id, {signal: request.signal}); }
              catch (failure) { if (request.signal.aborted) return; throw failure; }
              if (request.signal.aborted || restoring.current !== request || !dialog.current?.open) return;
              restoring.current = null;
              await onRestore({graph: session.graph, view: session.view}); close();
            })}><Download aria-hidden="true"/></Button>
          <Button variant="outline" size="icon" className={icon} disabled={busy} title="삭제" aria-label={`${project.name} 삭제`} onClick={() => run(async () => {
            if (!window.confirm('이 비공개 프로젝트를 영구히 삭제할까요?')) return;
            await deleteCloud(project.id); await refresh(); setNotice('프로젝트를 삭제했습니다.');
          })}><Trash2 aria-hidden="true"/></Button>
          {sharing === project.id && <div className="sharePanel grid w-full gap-2 rounded-xl border bg-muted/40 p-3" role="group" aria-label={`${project.name} 공유`}>
            <p className="text-xs leading-relaxed text-ink-2">링크를 아는 사람은 누구나 로그인 없이 이 프로젝트의 데이터와 화면을 볼 수 있습니다. 공유를 멈추면 링크는 바로 열리지 않습니다.</p>
            {project.share && handle && <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg bg-background px-2.5 py-1.5 font-mono text-xs" aria-label="공유 링크">{shareUrl(origin, handle, project.share)}</code>
              <Button variant="outline" size="sm" className="rounded-full" onClick={() => copy(shareUrl(origin, handle, project.share))} aria-label="공유 링크 복사">
                {copied === shareUrl(origin, handle, project.share) ? <Check aria-hidden="true"/> : <Copy aria-hidden="true"/>}{copied === shareUrl(origin, handle, project.share) ? '복사됨' : '복사'}</Button>
            </div>}
            {!handle ? <p className="text-xs text-warn">먼저 위에서 공유 주소 이름을 정해 주세요.</p> :
            <form className="flex gap-2" onSubmit={event => { event.preventDefault(); void run(async () => {
              const made = await shareProject(project.id, slug.trim()); await refresh(); setSlug(made?.share?.slug ?? slug.trim()); setNotice(project.share ? '공유 주소를 바꿨습니다.' : '공유 링크를 만들었습니다.');
            }); }}>
              <Input aria-label="공유 주소" value={slug} maxLength={60} disabled={busy} placeholder="비워 두면 무작위 주소" onChange={event => setSlug(event.target.value.toLowerCase())}/>
              <Button type="submit" className="rounded-full px-3.5" disabled={busy || (slug.trim() !== '' && !SLUG.test(slug.trim())) || (project.share && slug.trim() === project.share)}>
                <Link2 aria-hidden="true"/>{project.share ? '주소 바꾸기' : '링크 만들기'}</Button>
            </form>}
            {project.share && <Button variant="ghost" size="sm" className="justify-self-start rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy}
              onClick={() => run(async () => { await unshareProject(project.id); await refresh(); setSlug(''); setNotice('공유를 멈췄습니다. 링크는 더 이상 열리지 않습니다.'); })}>
              <Link2Off aria-hidden="true"/>공유 중지</Button>}
          </div>}
        </li>)}</ul>
        {!projects.length && <p className="text-xs text-muted-foreground">저장한 프로젝트가 없습니다.</p>}
      </>}
      {account?.deleting && <p role="status" className="mt-4">계정 삭제가 끝나지 않았습니다. 삭제를 다시 시도해 주세요.</p>}
      {account && <footer className="mt-5">
        <Button variant="outline" className="rounded-full border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy}
          onClick={() => run(async () => {
            if (!window.confirm('클라우드 계정과 저장한 모든 프로젝트를 영구히 삭제할까요? 되돌릴 수 없습니다.')) return;
            await cloudRequest('/account', {method: 'DELETE'}); setProjects([]); await refresh(); setNotice('클라우드 계정을 삭제했습니다.');
          })}><UserRoundX aria-hidden="true"/>{account.deleting ? '계정 삭제 다시 시도' : '클라우드 계정 삭제'}</Button>
      </footer>}
      <p className={cn('mt-3 min-h-5 text-xs break-words', error && 'text-destructive')} role={error ? 'alert' : 'status'} aria-live="polite">
        {busy ? '처리 중입니다.' : error || notice}
      </p>
    </dialog>
  </div>;
}
