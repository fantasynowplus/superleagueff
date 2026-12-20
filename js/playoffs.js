(function () {
  const SEEDS_URL = 'data/playoff-seeds.json';
  const SCORES_URL = 'data/playoff-scores.json';
  const REFRESH_MS = 120000;

  const state = { seeds: null, scores: { weeks: {} }, tab: null, search: '', division: '' };

  const $ = id => document.getElementById(id);

  function esc(text) {
    const d = document.createElement('div');
    d.textContent = text == null ? '' : String(text);
    return d.innerHTML;
  }

  function fmt(n) {
    return n == null ? '—' : Number(n).toFixed(2);
  }

  async function getJson(url) {
    const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Could not load ${url}`);
    return res.json();
  }

  function weekInfo(week) {
    const w = (state.scores.weeks || {})[week] || {};
    return { status: w.status || 'upcoming', scores: w.scores || {} };
  }

  function scoreOf(team, week) {
    const v = weekInfo(week).scores[team.id];
    return v == null ? null : Number(v);
  }

  function rankRound(field, week) {
    return [...field].sort((a, b) => {
      const sa = scoreOf(a, week) || 0;
      const sb = scoreOf(b, week) || 0;
      if (sb !== sa) return sb - sa;
      return a.seed - b.seed;
    });
  }

  function buildBracket() {
    const rounds = state.seeds.rounds;
    const out = [];
    let field = [...state.seeds.teams];
    let fieldKnown = true;
    let fieldProjected = false;

    rounds.forEach((round, i) => {
      const info = weekInfo(round.week);
      const ranked = fieldKnown ? rankRound(field, round.week) : [];
      out.push({ ...round, index: i, status: info.status, field, ranked, fieldKnown, fieldProjected });

      if (info.status === 'upcoming') {
        fieldKnown = false;
      } else {
        fieldProjected = fieldProjected || info.status === 'live';
        field = ranked.slice(0, round.advance);
      }
    });
    return out;
  }

  function teamFate(bracket) {
    const fate = {};
    state.seeds.teams.forEach(t => { fate[t.id] = { alive: true, label: 'Alive' }; });
    bracket.forEach(r => {
      if (!r.fieldKnown || r.status === 'upcoming') return;
      r.ranked.forEach((t, i) => {
        const through = i < r.advance;
        const last = r.index === bracket.length - 1;
        if (r.status === 'final') {
          if (!through) fate[t.id] = { alive: false, label: `Out Wk ${r.week}`, cls: 'out' };
          else if (last) fate[t.id] = { alive: true, label: 'Champion', cls: 'champ' };
          else fate[t.id] = { alive: true, label: 'Alive', cls: 'in' };
        } else {
          fate[t.id] = through
            ? { alive: true, label: last ? 'Leading' : 'Above cut', cls: 'in' }
            : { alive: true, label: 'Below cut', cls: 'warn' };
        }
      });
    });
    return fate;
  }

  function defaultTab(bracket) {
    let pick = 0;
    bracket.forEach((r, i) => { if (r.status !== 'upcoming' && r.fieldKnown) pick = i; });
    return pick;
  }

  function statusLabel(status) {
    return { live: 'Live', final: 'Final', upcoming: 'Upcoming' }[status] || status;
  }

  function renderTabs(bracket) {
    const tabs = bracket.map((r, i) => `
      <button class="po-tab${state.tab === i ? ' active' : ''}" data-tab="${i}" role="tab">
        <span class="po-tab-week">Week ${r.week}</span>
        <span class="po-tab-name">${esc(r.name)}</span>
        <span class="po-tab-status po-st-${r.status}">${statusLabel(r.status)}</span>
      </button>`);
    tabs.push(`
      <button class="po-tab${state.tab === 'all' ? ' active' : ''}" data-tab="all" role="tab">
        <span class="po-tab-week">All ${state.seeds.teams.length}</span>
        <span class="po-tab-name">Full Field</span>
        <span class="po-tab-status po-st-final">Overview</span>
      </button>`);
    $('po-tabs').innerHTML = tabs.join('');
  }

  function cell(value, label) {
    return `<div class="po-cell"><div class="po-cell-value">${value}</div><div class="po-cell-label">${label}</div></div>`;
  }

  function filtered(list) {
    const q = state.search.trim().toLowerCase();
    return list.filter(({ team }) =>
      (!state.division || team.division === state.division) &&
      (!q || team.team.toLowerCase().includes(q))
    );
  }

  function teamCell(t) {
    return `<td class="po-team"><a href="${esc(t.link)}" target="_blank" rel="noopener">${esc(t.team)}</a></td>`;
  }

  function renderRound(bracket) {
    const r = bracket[state.tab];
    const last = r.index === bracket.length - 1;
    const eliminated = r.field.length - r.advance;

    $('po-round-title').textContent = `Week ${r.week} · ${r.name}`;
    $('po-round-sub').textContent = last
      ? `${r.field.length} teams compete. Highest points wins the Super League.`
      : `${r.field.length} teams compete. Top ${r.advance} advance, bottom ${eliminated} eliminated.`;
    $('po-round-status').className = `po-status po-st-${r.status}`;
    $('po-round-status').textContent = statusLabel(r.status);

    const notice = $('po-notice');
    if (!r.fieldKnown) {
      notice.hidden = false;
      notice.textContent = `The Week ${r.week} field is set once Week ${bracket[r.index - 1].week} scoring begins.`;
    } else if (r.fieldProjected) {
      notice.hidden = false;
      notice.textContent = `Projected field: Week ${bracket[r.index - 1].week} is still in progress, so this list can change.`;
    } else {
      notice.hidden = true;
    }

    const hasScores = r.status !== 'upcoming';
    const cut = hasScores && r.ranked[r.advance - 1] ? scoreOf(r.ranked[r.advance - 1], r.week) : null;
    const top = hasScores ? r.ranked[0] : null;
    $('po-summary').innerHTML = [
      cell(r.fieldKnown ? r.field.length : '—', 'Teams Competing'),
      cell(last ? (top && r.status === 'final' ? esc(top.team) : '—') : r.advance, last ? 'Champion' : 'Advance'),
      cell(last ? fmt(top ? scoreOf(top, r.week) : null) : fmt(cut), last ? 'Top Score' : 'Cut Line'),
      cell(top ? `${fmt(scoreOf(top, r.week))}` : '—', top ? `High: ${esc(top.team)}` : 'High Score')
    ].join('');

    $('po-thead').innerHTML = `<tr>
      <th class="po-c">Rank</th><th class="po-c">Seed</th><th>Team</th><th class="po-sm-hide">Division</th>
      <th class="po-r">Wk ${r.week}</th><th class="po-r po-sm-hide">Season PF</th><th class="po-c">Status</th></tr>`;

    if (!r.fieldKnown) {
      $('po-tbody').innerHTML = `<tr><td class="po-empty" colspan="7">Field not set yet.</td></tr>`;
      return;
    }

    const list = hasScores ? r.ranked : [...r.field].sort((a, b) => a.seed - b.seed);
    const rows = filtered(list.map((team, i) => ({ team, rank: i + 1 })));
    const showCut = hasScores && !last && !state.search && !state.division;

    const html = [];
    rows.forEach(({ team, rank }) => {
      const through = rank <= r.advance;
      let status = { label: `Seed ${team.seed}`, cls: 'seed' };
      if (r.status === 'final') {
        status = through ? { label: last ? 'Champion' : 'Advanced', cls: last ? 'champ' : 'in' } : { label: 'Eliminated', cls: 'out' };
      } else if (r.status === 'live') {
        status = through ? { label: last ? 'Leading' : 'Above cut', cls: 'in' } : { label: 'Below cut', cls: 'warn' };
      }
      const rowCls = hasScores ? (through ? 'po-row-in' : 'po-row-out') : '';
      html.push(`<tr class="${rowCls}">
        <td class="po-c po-rank">${hasScores ? rank : '—'}</td>
        <td class="po-c po-seed">${team.seed}</td>
        ${teamCell(team)}
        <td class="po-sm-hide"><span class="po-div">${esc(team.division)}</span></td>
        <td class="po-r po-pts">${fmt(scoreOf(team, r.week))}</td>
        <td class="po-r po-pf po-sm-hide">${fmt(team.pointsFor)}</td>
        <td class="po-c"><span class="po-badge po-b-${status.cls}">${status.label}</span></td>
      </tr>`);
      if (showCut && rank === r.advance) {
        html.push(`<tr class="po-cutline"><td colspan="7"><span>Cut line · Top ${r.advance} advance · ${fmt(cut)}</span></td></tr>`);
      }
    });

    $('po-tbody').innerHTML = html.join('') || `<tr><td class="po-empty" colspan="7">No teams match.</td></tr>`;
  }

  function renderAll(bracket) {
    const fate = teamFate(bracket);
    const alive = Object.values(fate).filter(f => f.alive).length;

    $('po-round-title').textContent = 'Full Playoff Field';
    $('po-round-sub').textContent = `All ${state.seeds.teams.length} playoff teams by seed, with weekly scores.`;
    $('po-round-status').className = 'po-status po-st-final';
    $('po-round-status').textContent = `${alive} alive`;
    $('po-notice').hidden = true;

    const champ = state.seeds.teams.find(t => fate[t.id].cls === 'champ');
    $('po-summary').innerHTML = [
      cell(state.seeds.teams.length, 'Playoff Teams'),
      cell(alive, 'Still Alive'),
      cell(state.seeds.teams.length - alive, 'Eliminated'),
      cell(champ ? esc(champ.team) : '—', 'Champion')
    ].join('');

    const weeks = state.seeds.rounds.map(r => r.week);
    $('po-thead').innerHTML = `<tr><th class="po-c">Seed</th><th>Team</th><th class="po-sm-hide">Division</th>
      ${weeks.map(w => `<th class="po-r">Wk ${w}</th>`).join('')}<th class="po-c">Status</th></tr>`;

    const rows = filtered(state.seeds.teams.map(team => ({ team })));
    $('po-tbody').innerHTML = rows.map(({ team }) => {
      const f = fate[team.id];
      return `<tr class="${f.alive ? '' : 'po-row-out'}">
        <td class="po-c po-seed">${team.seed}</td>
        ${teamCell(team)}
        <td class="po-sm-hide"><span class="po-div">${esc(team.division)}</span></td>
        ${weeks.map(w => `<td class="po-r po-pts">${fmt(scoreOf(team, w))}</td>`).join('')}
        <td class="po-c"><span class="po-badge po-b-${f.cls || 'seed'}">${f.label}</span></td>
      </tr>`;
    }).join('') || `<tr><td class="po-empty" colspan="${weeks.length + 4}">No teams match.</td></tr>`;
  }

  function render() {
    const bracket = buildBracket();
    if (state.tab == null) state.tab = defaultTab(bracket);
    renderTabs(bracket);
    if (state.tab === 'all') renderAll(bracket);
    else renderRound(bracket);
  }

  function populateDivisions() {
    const divisions = [...new Set(state.seeds.teams.map(t => t.division))].sort();
    $('po-division').innerHTML = '<option value="">All Divisions</option>' +
      divisions.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
  }

  async function loadScores() {
    try {
      state.scores = await getJson(SCORES_URL);
    } catch (err) {
      state.scores = state.scores || { weeks: {} };
    }
  }

  async function init() {
    try {
      state.seeds = await getJson(SEEDS_URL);
    } catch (err) {
      $('po-error').hidden = false;
      $('po-error').textContent = 'Unable to load playoff standings right now.';
      $('po-tbody').innerHTML = '';
      return;
    }
    await loadScores();
    populateDivisions();
    render();

    $('po-tabs').addEventListener('click', e => {
      const btn = e.target.closest('.po-tab');
      if (!btn) return;
      state.tab = btn.dataset.tab === 'all' ? 'all' : Number(btn.dataset.tab);
      render();
    });
    $('po-search').addEventListener('input', e => { state.search = e.target.value; render(); });
    $('po-division').addEventListener('change', e => { state.division = e.target.value; render(); });

    setInterval(async () => {
      const live = Object.values(state.scores.weeks || {}).some(w => w.status === 'live');
      if (!live || document.hidden) return;
      await loadScores();
      render();
    }, REFRESH_MS);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
