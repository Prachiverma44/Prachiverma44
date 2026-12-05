'use strict';
// DSA Arena: grades visitor answers (GitHub Issues) and rotates the daily problem.
// No dependencies. Needs Node 18+ (global fetch).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const README = path.join(ROOT, 'README.md');
const STATE_PATH = path.join(__dirname, 'state.json');
const PROBLEMS = JSON.parse(fs.readFileSync(path.join(__dirname, 'problems.json'), 'utf8'));
const state = JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));

const repo = process.env.GITHUB_REPOSITORY || 'Prachiverma44/Prachiverma44';
const token = process.env.GITHUB_TOKEN;
const today = new Date().toISOString().slice(0, 10);

function save() {
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
}

async function api(method, url, body) {
  if (!token) {
    console.log('[no token] would call', method, url);
    return null;
  }
  const res = await fetch('https://api.github.com' + url, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'dsa-arena',
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    console.error(method, url, res.status, await res.text());
    return null;
  }
  return res.json();
}

function normalize(s) {
  return String(s)
    .toLowerCase()
    .replace(/[`"'*_]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*,\s*/g, ',')
    .trim()
    .replace(/[.!]+$/, '');
}

function extractAnswer(body) {
  const text = String(body || '').replace(/\r/g, '');
  const m = text.match(/answer\s*:\s*(.+)/i);
  if (m) return m[1];
  const first = text.split('\n').map((l) => l.trim()).find(Boolean);
  return first || '';
}

function rotate() {
  if (state.date !== today) {
    state.yesterdayIndex = state.currentIndex;
    state.currentIndex = (state.currentIndex + 1) % PROBLEMS.length;
    state.date = today;
    state.todaySolvers = [];
  }
}

async function grade() {
  const ev = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const issue = ev.issue;
  if (!issue) return;
  const user = issue.user.login;
  const m = String(issue.title).match(/^arena:\s*(p\d+)/i);
  if (!m) return;
  const num = issue.number;
  const prob = PROBLEMS.find((p) => p.id === m[1].toLowerCase());
  const base = '/repos/' + repo + '/issues/' + num;

  if (!prob) {
    await api('POST', base + '/comments', { body: 'Hmm, I could not find that problem. Please use the Submit button on the profile.' });
    await api('PATCH', base, { state: 'closed', state_reason: 'not_planned' });
    return;
  }

  const given = normalize(extractAnswer(issue.body));
  const ok = prob.answers.map(normalize).includes(given);

  if (ok) {
    const rec = state.solvers[user] || (state.solvers[user] = { solved: [], first: today });
    const isNew = !rec.solved.includes(prob.id);
    if (isNew) rec.solved.push(prob.id);
    if (prob.id === PROBLEMS[state.currentIndex].id && !state.todaySolvers.includes(user)) {
      state.todaySolvers.push(user);
    }
    const lines = [
      '✅ **Correct, @' + user + '!**',
      '',
      '**Why:** ' + prob.explanation,
      '',
      isNew
        ? '🏆 You have now solved **' + rec.solved.length + '** problem(s) and you are on the Hall of Fame. Come back tomorrow for a new one!'
        : 'You had already solved this one. Try the next challenge tomorrow!'
    ];
    await api('POST', base + '/comments', { body: lines.join('\n') });
    await api('PATCH', base, { state: 'closed', state_reason: 'completed' });
  } else {
    await api('POST', base + '/comments', {
      body: '❌ Not quite, @' + user + '. Open the hints on the profile and give it another try. You can submit again as many times as you like!'
    });
    await api('PATCH', base, { state: 'closed', state_reason: 'not_planned' });
  }
}

function quote(text) {
  return String(text).split('\n').map((l) => '> ' + l).join('\n');
}

function avatar(u) {
  return '<a href="https://github.com/' + u + '"><img src="https://github.com/' + u + '.png?size=60" width="44" height="44" alt="' + u + '" title="' + u + '" /></a>';
}

function buildSection() {
  const p = PROBLEMS[state.currentIndex];
  const url = 'https://github.com/' + repo + '/issues/new?title=' + encodeURIComponent('arena: ' + p.id) + '&body=' + encodeURIComponent('Answer: ');
  const out = [];
  out.push('<!--ARENA:START-->');
  out.push('### 🧩 Today\'s challenge: ' + p.title + ' (' + (state.currentIndex + 1) + '/' + PROBLEMS.length + ')');
  out.push('');
  out.push(quote(p.question));
  out.push('');
  p.hints.forEach((h, i) => {
    out.push('<details><summary>💡 Hint ' + (i + 1) + '</summary>');
    out.push('');
    out.push(h);
    out.push('');
    out.push('</details>');
    out.push('');
  });
  out.push('<p align="center"><a href="' + url + '"><img src="https://img.shields.io/badge/Submit_your_answer-Open_an_issue_and_hit_Submit-00b8a9?style=for-the-badge&logo=github&logoColor=white" alt="Submit your answer" /></a></p>');
  out.push('');
  out.push('<p align="center"><i>A bot checks your answer within a minute. Keep the text <code>Answer:</code> and type your answer after it.</i></p>');
  out.push('');

  out.push('#### ✅ Solved today');
  out.push('');
  if (state.todaySolvers.length) {
    out.push('<p>' + state.todaySolvers.map(avatar).join(' ') + '</p>');
  } else {
    out.push('Nobody yet. Be the first! 🚀');
  }
  out.push('');

  out.push('#### 🏆 Hall of Fame');
  out.push('');
  const rows = Object.entries(state.solvers)
    .map(([u, d]) => ({ u, n: d.solved.length, first: d.first }))
    .sort((a, b) => b.n - a.n || a.first.localeCompare(b.first))
    .slice(0, 5);
  if (rows.length) {
    const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
    out.push('<table>');
    rows.forEach((r, i) => {
      out.push('  <tr><td>' + medals[i] + '</td><td>' + avatar(r.u) + '</td><td><a href="https://github.com/' + r.u + '">@' + r.u + '</a></td><td><b>' + r.n + '</b> solved</td></tr>');
    });
    out.push('</table>');
  } else {
    out.push('The board is empty. Your name could be here! 👑');
  }
  out.push('');

  if (state.yesterdayIndex !== null && state.yesterdayIndex !== undefined) {
    const y = PROBLEMS[state.yesterdayIndex];
    out.push('<details><summary>📖 Yesterday\'s solution: ' + y.title + '</summary>');
    out.push('');
    out.push('**Answer: ' + y.answers[0] + '**. ' + y.explanation);
    out.push('');
    out.push('</details>');
    out.push('');
  }
  out.push('<!--ARENA:END-->');
  return out.join('\n');
}

function updateReadme() {
  const s = fs.readFileSync(README, 'utf8');
  const re = /<!--ARENA:START-->[\s\S]*<!--ARENA:END-->/;
  if (!re.test(s)) {
    console.error('ARENA markers not found in README.md');
    process.exit(1);
  }
  fs.writeFileSync(README, s.replace(re, () => buildSection()));
}

(async () => {
  const mode = process.argv[2] || (process.env.GITHUB_EVENT_NAME === 'issues' ? 'grade' : 'rotate');
  if (mode === 'grade') await grade();
  else if (mode === 'rotate') rotate();
  save();
  updateReadme();
})();
