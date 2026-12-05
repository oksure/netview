import React, {useEffect, useId, useRef, useState} from 'react';
import {Cloud, Download, LogIn, LogOut, RefreshCw, Save, Trash2, UserRoundX, X} from 'lucide-react';
import {authorizationUrl, cloudRequest, deleteCloud, loadCloud, saveCloud} from './client.js';
import './cloud.css';

export default function CloudMenu({getSnapshot, onRestore}) {
  const [status, setStatus] = useState(null), [projects, setProjects] = useState([]);
  const [name, setName] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef(null), trigger = useRef(null), popup = useRef(null), locked = useRef(false), alive = useRef(false);
  const id = useId();

  async function refresh() {
    const next = await (await cloudRequest('/status')).json();
    if (!alive.current) return;
    setStatus(next);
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
        setError(failure.status === 401 ? 'Sign in again to continue.' :
          failure.status === 409 ? 'Storage is full, busy, or at its daily write limit. Refresh and try again later.' :
          'Cloud operation failed. Refresh before retrying; the last save may already exist.');
        if (failure.status === 401) { setStatus({enabled: true, account: null}); setProjects([]); }
      }
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  useEffect(() => {
    alive.current = true;
    void run(refresh);
    function signedIn(event) {
      if (event.origin !== window.location.origin || event.source !== popup.current || !popup.current ||
          event.data?.type !== 'netview-cloud-auth') return;
      popup.current.close(); popup.current = null;
      void run(refresh);
    }
    window.addEventListener('message', signedIn);
    return () => {
      alive.current = false;
      window.removeEventListener('message', signedIn);
      popup.current?.close();
    };
  }, []);

  function signIn() {
    if (locked.current) return;
    if (popup.current && !popup.current.closed) { popup.current.focus(); return; }
    // Open synchronously in the gesture; no tokens or codes are read here.
    const child = window.open('about:blank', `netview-cloud-${crypto.randomUUID()}`, 'popup,width=520,height=680');
    if (!child) { setError('The sign-in window was blocked. Allow popups and try again.'); return; }
    popup.current = child;
    void run(async () => {
      try {
        const result = await (await cloudRequest('/oauth/start', {method: 'POST'})).json();
        if (child.closed) throw new Error('Window closed.');
        child.location.replace(authorizationUrl(result.url));
      } catch (failure) { child.close(); popup.current = null; throw failure; }
    });
  }

  function close() { dialog.current?.close(); trigger.current?.focus(); }
  const account = status?.account;
  if (status?.enabled === false) return null;

  return <span className="cloudMenu">
    <button ref={trigger} type="button" aria-label="Private cloud projects" title="Private cloud projects"
      aria-haspopup="dialog" aria-controls={id} onClick={() => { dialog.current?.showModal(); void run(refresh); }}><Cloud size={17}/></button>
    <dialog className="cloudDialog" id={id} ref={dialog} aria-labelledby={`${id}-title`} onClick={event => {
      if (event.target === event.currentTarget) {
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
      }
    }}>
      <header><h2 id={`${id}-title`}>Private projects</h2><button type="button" aria-label="Close" title="Close" onClick={close}><X size={18}/></button></header>
      <div className="cloudAccount"><span>{account ? `@${account.login}` : 'Not signed in'}</span>
        <button type="button" disabled={busy} aria-label="Refresh projects" title="Refresh projects" onClick={() => run(refresh)}><RefreshCw size={16}/></button>
        {account ? <button type="button" disabled={busy} title="Sign out" aria-label="Sign out" onClick={() => run(async () => {
          await cloudRequest('/logout', {method: 'POST'}); setProjects([]); await refresh();
        })}><LogOut size={16}/></button> : <button type="button" disabled={busy} onClick={signIn}><LogIn size={16}/>GitHub sign in</button>}
      </div>
      {account && !account.deleting && <>
        <form onSubmit={event => { event.preventDefault(); void run(async () => {
          await saveCloud(name.trim(), getSnapshot()); setName(''); await refresh(); setNotice('Saved privately.');
        }); }}>
          <label htmlFor={`${id}-name`}>New project name</label>
          <div className="cloudSave"><input id={`${id}-name`} value={name} maxLength={100} required disabled={busy}
            onChange={event => setName(event.target.value)}/><button type="submit" disabled={busy || !name.trim() || projects.length >= 3}
            title="Save new private project" aria-label="Save new private project"><Save size={17}/></button></div>
        </form>
        <div className="cloudQuota">{projects.length}/3 projects &middot; {(projects.reduce((sum, project) => sum + project.bytes, 0) / 1_000_000).toFixed(1)}/50 MB</div>
        <ul className="cloudProjects">{projects.map(project => <li key={project.id}>
          <div><strong>{project.name}</strong><small>{(project.bytes / 1_000_000).toFixed(2)} MB{project.state !== 'ready' ? ' / Incomplete save' : ''}</small></div>
          <button type="button" disabled={busy || project.state !== 'ready'} title="Restore project" aria-label={`Restore ${project.name}`}
            onClick={() => run(async () => {
              if (!window.confirm('Replace the current network view with this project?')) return;
              const session = await loadCloud(project.id);
              await onRestore({graph: session.graph, view: session.view}); close();
            })}><Download size={17}/></button>
          <button type="button" disabled={busy} title="Delete project" aria-label={`Delete ${project.name}`} onClick={() => run(async () => {
            if (!window.confirm('Permanently delete this private project?')) return;
            await deleteCloud(project.id); await refresh(); setNotice('Project deleted.');
          })}><Trash2 size={17}/></button>
        </li>)}</ul>
        {!projects.length && <p className="cloudEmpty">No saved projects.</p>}
      </>}
      {account?.deleting && <p role="status">Account deletion is incomplete. Retry deletion to finish.</p>}
      {account && <footer><button type="button" className="cloudDanger" disabled={busy} onClick={() => run(async () => {
        if (!window.confirm('Permanently delete your cloud account and every saved project? This cannot be undone.')) return;
        await cloudRequest('/account', {method: 'DELETE'}); setProjects([]); await refresh(); setNotice('Cloud account deleted.');
      })}><UserRoundX size={16}/>{account.deleting ? 'Retry account deletion' : 'Delete cloud account'}</button></footer>}
      <p className="cloudStatus" role={error ? 'alert' : 'status'} aria-live="polite">{busy ? 'Working...' : error || notice}</p>
    </dialog>
  </span>;
}
