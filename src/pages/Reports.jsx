// Report library — every Tableau view this customer may open, with thumbnails and Tableau favorites.
// The list comes from Tableau (REST, as the signed-in user) and is limited to entitled workbooks.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useSession } from '../context/SessionContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import Crumbs from '../components/Crumbs.jsx';
import Icon from '../components/Icon.jsx';
import InfoTip from '../components/InfoTip.jsx';

export default function Reports() {
  const { me } = useSession();
  const [state, setState] = useState({ loading: true });
  const [onlyFavs, setOnlyFavs] = useState(false);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set()); // workbook ids ticked for deletion
  const [deleting, setDeleting] = useState(false);
  const toast = useToast();

  useEffect(() => {
    api('/api/library')
      .then((d) => setState({ views: d.views }))
      .catch((e) => setState({ error: e.message }));
  }, []);

  const toggleFav = async (v) => {
    const on = !v.favorite;
    setState((s) => ({ ...s, views: s.views.map((x) => (x.id === v.id ? { ...x, favorite: on } : x)) }));
    try {
      await api(`/api/library/${v.id}/favorite`, { method: on ? 'PUT' : 'DELETE' });
    } catch (e) {
      setState((s) => ({ ...s, views: s.views.map((x) => (x.id === v.id ? { ...x, favorite: !on } : x)), flash: e.message }));
    }
  };

  // Each My reports card is one workbook; Tableau deletes whole workbooks (REST DELETE /workbooks/{id}).
  // Only offered on the user's own reports.
  const togglePick = (workbookId) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(workbookId) ? n.delete(workbookId) : n.add(workbookId);
      return n;
    });
  const removePicked = async () => {
    const names = [...new Set((state.views || []).filter((v) => picked.has(v.workbookId)).map((v) => v.workbook))];
    if (!names.length) return;
    if (!window.confirm(`Delete ${names.length === 1 ? 'this workbook' : `these ${names.length} workbooks`} from Tableau?\n\n${names.map((n) => `• ${n}`).join('\n')}\n\nEvery view in them is removed, and this can't be undone.`)) return;
    setDeleting(true);
    try {
      const { results } = await api('/api/library/workbooks/delete', { method: 'POST', body: { ids: [...picked] } });
      const gone = new Set(results.filter((r) => r.ok).map((r) => r.id));
      const failed = results.filter((r) => !r.ok);
      setState((s) => ({ ...s, views: s.views.filter((x) => !gone.has(x.workbookId)), flash: failed.length ? `Couldn't delete ${failed.map((r) => r.name || r.id).join(', ')}: ${failed[0].error}` : undefined }));
      setPicked(new Set(failed.map((r) => r.id)));
      if (gone.size) toast(`Deleted ${gone.size} ${gone.size === 1 ? 'workbook' : 'workbooks'}`);
    } catch (e) {
      setState((s) => ({ ...s, flash: e.message }));
    } finally {
      setDeleting(false);
    }
  };

  const groups = useMemo(() => {
    const list = (state.views || []).filter((v) => (!onlyFavs || v.favorite) && (!q || `${v.name} ${v.workbook}`.toLowerCase().includes(q.toLowerCase())));
    const by = new Map();
    // Reports the user published themselves come first, in one "My reports" section (newest first).
    // One card per published workbook, since Tableau deletes whole workbooks. A single-view report shows as
    // that view; a multi-view workbook opens on its default view and lists every view on the card.
    const byWb = new Map();
    // Grouped from ALL the user's views (not the search/favorites-filtered list), so a card never looks like a
    // single view when deleting it would remove a whole multi-view workbook; the filter then picks whole cards.
    for (const v of (state.views || []).filter((x) => x.mine)) {
      const cur = byWb.get(v.workbookId);
      const views = [...(cur?.views || []), v].sort((a, b) => Number(b.defaultView) - Number(a.defaultView));
      byWb.set(v.workbookId, { ...views[0], views });
    }
    const shown = new Set(list.filter((x) => x.mine).map((x) => x.workbookId));
    const mine = [...byWb.values()].filter((w) => shown.has(w.workbookId)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (mine.length) by.set('My reports', mine);
    for (const v of list.filter((x) => !x.mine).sort((a, b) => Number(b.favorite) - Number(a.favorite))) by.set(v.workbook, [...(by.get(v.workbook) || []), v]);
    return [...by.entries()];
  }, [state.views, onlyFavs, q]);

  return (
    <div className="container">
      <Crumbs items={[{ label: 'Home', to: '/' }, { label: 'Reports' }]} />
      <div className="page-head">
        <div>
          <div className="title-row">
            <h1>Reports</h1>
            <InfoTip kind="reports" label="About Reports" />
          </div>
          <p className="lead">Every report available to {me.tenant.shortName}. Star the ones you use most.</p>
        </div>
        {me.features?.authoring && (
          <Link className="btn btn-dark" to="/reports/new">
            <Icon name="chart" />
            Build your own report
          </Link>
        )}
      </div>

      <div className="lib-tools">
        <div className="lib-search">
          <Icon name="search" />
          <input className="input" placeholder="Search reports" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search reports" />
        </div>
        <div className="seg" role="radiogroup" aria-label="Show" style={{ marginBottom: 0 }}>
          <button role="radio" aria-checked={!onlyFavs} onClick={() => setOnlyFavs(false)}>
            All
          </button>
          <button role="radio" aria-checked={onlyFavs} onClick={() => setOnlyFavs(true)}>
            Favorites
          </button>
        </div>
      </div>

      {state.loading && <p className="muted">Loading your reports from Tableau…</p>}
      {state.error && <div className="error-msg">{state.error}</div>}
      {state.flash && <div className="error-msg">{state.flash}</div>}
      {state.views && groups.length === 0 && <p className="muted">{onlyFavs ? 'No favorites yet — star a report to pin it here.' : 'No reports match.'}</p>}

      {groups.map(([workbook, views]) => (
        <section className="section" key={workbook} style={{ paddingTop: 12 }}>
          <h2 className="section-title" style={{ fontSize: 20, marginBottom: 14 }}>
            {workbook}
          </h2>
          {workbook === 'My reports' && (
            <div className="my-reports-bar">
              {picked.size > 0 && (
                <div className="my-reports-actions">
                  <span>
                    {picked.size} {picked.size === 1 ? 'workbook' : 'workbooks'} selected
                  </span>
                  <button className="btn btn-ghost btn-sm" disabled={deleting} onClick={() => setPicked(new Set())}>
                    Clear
                  </button>
                  <button className="btn btn-dark btn-sm" disabled={deleting} onClick={removePicked}>
                    {deleting ? 'Deleting…' : 'Delete selected'}
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="lib-grid">
            {views.map((v) => (
              <article className={`lib-card${v.mine && picked.has(v.workbookId) ? ' is-picked' : ''}`} key={v.id}>
                {/* Tableau doesn't render preview images for row-level-secured ("user specific") views, so cards use a tile. */}
                {v.mine && (
                  <input type="checkbox" className="lib-pick" checked={picked.has(v.workbookId)} disabled={deleting} onChange={() => togglePick(v.workbookId)} aria-label={`Select ${v.workbook} for deletion`} />
                )}
                <Link to={`/reports/${v.id}`} className="lib-thumb" aria-hidden="true" tabIndex={-1}>
                  <Icon name={/dashboard/i.test(v.name) ? 'dashboard' : 'chart'} />
                </Link>
                <div className="lib-meta">
                  <Link to={`/reports/${v.id}`}>
                    <b>{v.mine ? v.workbook : v.name}</b>
                  </Link>
                  <button className={`icon-btn lib-star${v.favorite ? ' is-on' : ''}`} aria-pressed={v.favorite} aria-label={v.favorite ? `Remove ${v.name} from favorites` : `Add ${v.name} to favorites`} onClick={() => toggleFav(v)}>
                    <Icon name="star" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
