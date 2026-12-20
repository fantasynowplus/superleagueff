const fs = require('fs');
const path = require('path');

const SEEDS_PATH = path.join(__dirname, '..', 'data', 'playoff-seeds.json');
const OUT_PATH = path.join(__dirname, '..', 'data', 'playoff-scores.json');

const USER_AGENT = process.env.MFL_USER_AGENT || 'superleagueff';
const MFL_USERNAME = process.env.MFL_USERNAME || '';
const MFL_PASSWORD = process.env.MFL_PASSWORD || '';

async function getJson(url, headers = {}) {
  const res = await fetch(url, { redirect: 'follow', headers });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function mflLogin(year) {
  const res = await fetch(`https://api.myfantasyleague.com/${year}/login`, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ USERNAME: MFL_USERNAME, PASSWORD: MFL_PASSWORD, XML: '1' }).toString()
  });
  const text = await res.text();
  const match = text.match(/MFL_USER_ID="([^"]+)"/);
  if (!match) throw new Error(`MFL login failed: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
  return match[1];
}

async function sleeperWeek(leagueId, week) {
  const rows = await getJson(`https://api.sleeper.app/v1/league/${leagueId}/matchups/${week}`);
  const scores = {};
  for (const r of rows || []) {
    if (r && r.roster_id != null) {
      const pts = r.custom_points != null ? r.custom_points : r.points;
      scores[String(r.roster_id)] = Number(pts) || 0;
    }
  }
  return scores;
}

function collectMflScores(node, out) {
  if (Array.isArray(node)) {
    node.forEach(n => collectMflScores(n, out));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'franchise') {
      const list = Array.isArray(value) ? value : [value];
      for (const f of list) {
        if (f && f.id != null && f.score != null) out[String(f.id)] = Number(f.score) || 0;
      }
    } else if (key !== 'players' && key !== 'player') {
      collectMflScores(value, out);
    }
  }
}

async function mflWeek(host, year, leagueId, week, cookie) {
  const headers = { 'User-Agent': USER_AGENT };
  if (cookie) headers['Cookie'] = `MFL_USER_ID=${cookie}`;
  const base = host || 'https://api.myfantasyleague.com';
  const scores = {};
  for (const type of ['liveScoring', 'weeklyResults']) {
    try {
      const body = await getJson(`${base}/${year}/export?TYPE=${type}&L=${leagueId}&W=${week}&JSON=1`, headers);
      if (body.error) continue;
      collectMflScores(body, scores);
      if (Object.keys(scores).length) break;
    } catch (err) {
      console.error(`MFL ${type} ${leagueId} W${week}: ${err.message}`);
    }
  }
  return scores;
}

async function main() {
  const seeds = JSON.parse(fs.readFileSync(SEEDS_PATH, 'utf8'));
  const year = seeds.season;
  const prior = fs.existsSync(OUT_PATH) ? JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')) : { weeks: {} };

  let nflWeek = null;
  try {
    const state = await getJson('https://api.sleeper.app/v1/state/nfl');
    nflWeek = Number(state.week) || null;
  } catch (err) {
    console.error(`Could not read NFL state: ${err.message}`);
  }

  const needsMfl = seeds.teams.some(t => t.platform === 'mfl');
  let cookie = null;
  if (needsMfl && MFL_USERNAME && MFL_PASSWORD) {
    try {
      cookie = await mflLogin(year);
    } catch (err) {
      console.error(err.message);
    }
  }

  const leagues = new Map();
  for (const t of seeds.teams) {
    const key = `${t.platform}:${t.leagueId}`;
    if (!leagues.has(key)) leagues.set(key, { platform: t.platform, leagueId: t.leagueId, host: t.host });
  }

  const weeks = {};
  for (const round of seeds.rounds) {
    const w = round.week;
    const priorWeek = (prior.weeks && prior.weeks[w]) || { scores: {} };

    if (priorWeek.status === 'final' || (nflWeek && w > nflWeek)) {
      weeks[w] = nflWeek && w > nflWeek ? { status: 'upcoming', scores: {} } : priorWeek;
      continue;
    }

    const scores = { ...priorWeek.scores };
    for (const lg of leagues.values()) {
      try {
        const map = lg.platform === 'sleeper'
          ? await sleeperWeek(lg.leagueId, w)
          : await mflWeek(lg.host, year, lg.leagueId, w, cookie);
        for (const t of seeds.teams) {
          if (t.platform === lg.platform && t.leagueId === lg.leagueId && map[t.rosterId] != null) {
            scores[t.id] = Math.round(map[t.rosterId] * 100) / 100;
          }
        }
      } catch (err) {
        console.error(`${lg.platform} ${lg.leagueId} W${w}: ${err.message}`);
      }
    }

    const anyPoints = Object.values(scores).some(v => v > 0);
    let status = 'upcoming';
    if (nflWeek && w < nflWeek) status = 'final';
    else if (anyPoints) status = 'live';

    if (seeds.finalWeeks && seeds.finalWeeks.includes(w)) status = 'final';

    weeks[w] = { status, scores };
    console.log(`Week ${w}: ${status}, ${Object.keys(scores).length} team scores`);
  }

  const next = { nflWeek, weeks };
  const changed = JSON.stringify(next) !== JSON.stringify({ nflWeek: prior.nflWeek, weeks: prior.weeks });
  if (changed) {
    fs.writeFileSync(OUT_PATH, JSON.stringify({ updated: new Date().toISOString(), ...next }, null, 1));
    console.log('playoff-scores.json updated');
  } else {
    console.log('No score changes');
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
