const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const isPlayer = location.pathname === '/join';
const isDisplay = location.pathname === '/display';
const isController = location.pathname === '/host';
let pairing;
const params = new URLSearchParams(location.search);
const requestedCode = (params.get('code') || '').toUpperCase();
const storageKey = isController ? 'buzzroom-controller' : isPlayer ? 'buzzroom-player' : 'buzzroom-host';
let session;
let stream;
let state;
let receivedAt;
let connected = false;
let pending = false;
let showInvite = false;
let toastTimer;
let connectionTimer;

const paths = {
  basketball: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2v20M5 5q7 7 0 14M19 5q-7 7 0 14"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l1.7-4.2A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 11h8m-8 4h5"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
  flask: '<path d="M9 3h6m-5 0v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 15h10"/>',
  food: '<path d="M4 3v6a3 3 0 0 0 6 0V3M7 3v18m13 0V3a5 5 0 0 0-5 5v5h5"/>',
  book: '<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>',
  spark: '<path d="M12 2c0 6-4 10-10 10 6 0 10 4 10 10 0-6 4-10 10-10-6 0-10-4-10-10Z"/>',
  link: '<path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m3 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2"/>',
  teams: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4M16 3a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  external: '<path d="M7 17 17 7M7 7h10v10"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.4-3 4m.1 3h.01"/>',
  trophy: '<path d="M8 3h8v6a4 4 0 1 1-8 0V3ZM8 5H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 2v6m-4 2h8"/>',
};

function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function saveSession(value) {
  session = value;
  if (value) sessionStorage.setItem(storageKey, JSON.stringify(value));
  else sessionStorage.removeItem(storageKey);
}

function sessionURL() {
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const url = new URL(isLoopback && session.joinURL ? session.joinURL : '/join', location.origin);
  url.searchParams.set('code', session.code);
  return url;
}

let teamQR;
function teamCode(join) {
  if (!window.qrcode) return '';
  if (teamQR?.link !== join.href) {
    const qr = window.qrcode(0, 'M');
    qr.addData(join.href);
    qr.make();
    teamQR = { link: join.href, image: qr.createDataURL(10, 40) };
  }
  return `<img class="pair-qr" src="${teamQR.image}" alt="Scan to join room ${session.code} as a team">`;
}

async function post(path, data, token) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(data),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'The request failed.');
  return result;
}

function announce(message) {
  toast.textContent = message;
  toast.hidden = false;
  if (typeof toast.showPopover === 'function') toast.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (typeof toast.hidePopover === 'function') toast.hidePopover();
    toast.hidden = true;
  }, 3000);
}

function connect() {
  disconnect();
  const endpoint = isDisplay ? 'display' : `events?token=${encodeURIComponent(session.token)}`;
  const current = new EventSource(`/api/rooms/${session.code}/${endpoint}`);
  stream = current;
  current.onmessage = event => {
    if (stream !== current) return;
    clearTimeout(connectionTimer);
    connected = true;
    const oldPhase = state?.final?.phase;
    state = JSON.parse(event.data);
    receivedAt = performance.now();
    if (state.final && ['invite', 'final-confirm'].includes(showInvite)) showInvite = false;
    // Keep the keyboard and draft intact when another team submits.
    if (isPlayer && oldPhase && oldPhase === state.final?.phase && document.querySelector('#final-form')) {
      const mine = state.final.mine;
      if (oldPhase === 'wager' ? mine.wager == null : !mine.response) return;
    }
    if (state.joinURL) session.joinURL = state.joinURL;
    render();
  };
  current.onerror = () => {
    if (stream !== current) return;
    connected = false;
    if (current.readyState === EventSource.CLOSED) {
      disconnect();
      if (!isDisplay) saveSession(null);
      state = null;
      if (isController || isDisplay) return render('Session ended. Reconnect from Host setup.');
      if (!isPlayer) createGame();
      else render('Your room session ended. Enter a room code to join again.');
    } else render();
  };
  connectionTimer = setTimeout(() => {
    if (stream === current && !state) render('The connection is taking longer than expected.');
  }, 4500);
}

function disconnect() {
  clearTimeout(connectionTimer);
  stream?.close();
  stream = null;
  connected = false;
}

async function createGame() {
  disconnect();
  state = null;
  showInvite = false;
  render();
  try {
    saveSession(await post('/api/rooms', {}));
    connect();
  } catch (error) {
    render(error.message);
  }
}

function logo() {
  return `<a class="brand" href="${isPlayer ? '/join' : '/'}"><span class="wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>Buzzroom</a>`;
}

function header() {
  if (isDisplay) return `<header class="shell header-inner">
    <div class="identity"><span class="brand">Buzzroom</span>${connectedDot()}</div>
    ${state ? `<strong class="display-code">${escapeText(sessionURL().host)}/join · ${state.code}</strong>` : ''}
  </header>`;
  return `<header class="header"><div class="shell header-inner">
    <div class="identity">${logo()}${state && !isPlayer ? connectedDot() : ''}</div>
    ${state && !isPlayer ? `<button class="pin" data-action="copy-code" title="Copy room code"><span>Room code</span> ${state.code} ${icon('copy', 15)}</button>` : ''}
    ${isPlayer ? '<span class="header-label">Team buzzer</span>' :
      `<div class="header-actions">${isController ? '<strong class="private-label">Private host</strong>' : state && 'joinURL' in state ? '<button class="text-button setup-btn" data-action="setup">Host setup</button>' : ''}
      <button class="help-btn" data-action="help" aria-label="How to play" title="How to play">${icon('help', 22)}</button>
      ${state && !state.final ? `<button class="button dark" data-action="invite">${icon('teams', 17)} Invite teams</button>` : ''}</div>`}
  </div></header>`;
}

function teamLink() {
  return `
      <a class="button outline header-join" href="/join${session?.code ? `?code=${session.code}` : ''}" target="_blank" rel="noopener">Join as team ${icon('external', 15)}</a>`;
}

const points = value => new Intl.NumberFormat('en-US').format(value);
const ranking = teams => [...teams].sort((a, b) => b.score - a.score);
const connectedDot = () => `<span class="status ${connected ? 'is-connected' : ''}"><i></i>${connected ? 'Room live' : 'Reconnecting'}</span>`;

let countdown;

function updateClock() {
  const clock = document.querySelector('#final-clock');
  if (!clock) return;
  const seconds = Math.max(0, Math.ceil((state.final.deadline - state.final.now - (performance.now() - receivedAt)) / 1000));
  clock.textContent = seconds ? `${seconds}s` : 'Time’s up';
  if (!seconds) {
    const submit = document.querySelector('#final-form button');
    if (submit) submit.disabled = true;
  }
}

function finalForm(round) {
  const { mine, phase } = round;
  const wagering = phase === 'wager';
  if (wagering && mine.wager != null) return `<p>Wager locked · ${points(mine.wager)} points</p>`;
  if (!wagering && mine.response) return `<p>Answer locked · ${escapeText(mine.response)}</p>`;
  return `<form id="final-form">
    ${wagering ? `<label for="final-input">Your wager · 0 to ${points(mine.limit)} points</label>
      <input id="final-input" name="wager" type="number" inputmode="numeric" min="0" max="${mine.limit}" required placeholder="0">`
    : `<label for="final-input">Your answer · ${points(mine.wager)} points at stake</label>
      <input id="final-input" name="response" maxlength="200" required autocomplete="off" placeholder="Enter both names">`}
    <button class="button dark" type="submit">${wagering ? 'Lock wager' : 'Lock answer'}</button>
  </form>`;
}

function finalPanel() {
  const round = state.final;
  const { phase, current, submitted } = round;
  const host = !isDisplay && !isPlayer;
  const total = state.teams.length;
  const button = (action, label) => host ? `<button class="button dark" data-action="${action}" ${pending || !connected ? 'disabled' : ''}>${label}</button>` : '';
  let content = '';
  if (phase === 'wager') {
    content = isPlayer ? finalForm(round) : `<p>${submitted} of ${total} wagers locked</p>
      ${host && submitted < total ? '<p>Unsubmitted wagers will be set to zero.</p>' : ''}
      ${button('show-question', 'Show question · Start 60s')}`;
  } else if (phase === 'question' || phase === 'locked') {
    content = phase === 'question' ? '<strong id="final-clock"></strong>' : '<p>Answers locked</p>';
    if (isPlayer && phase === 'question') content += finalForm(round);
    if (!isPlayer) content += `<p>${submitted} of ${total} answers locked</p>`;
    if (submitted === total || phase === 'locked') content += button('review', 'Reveal first team');
  } else if (phase === 'review') {
    const last = round.index + 1 === total;
    content = `<div class="final-entry"><p>${escapeText(current.name)} · Wagered ${points(current.wager)}</p>
      <h2>${escapeText(current.response || 'No answer submitted')}</h2></div>`;
    if (current.correct == null) {
      if (current.response) content += button('final-correct', 'Correct');
      content += button('final-incorrect', 'Incorrect');
    } else {
      content += `<p>${current.correct ? 'Correct · +' : 'Incorrect · −'}${points(current.wager)} points</p>`;
      content += button('next-result', last ? 'Reveal answer & winners' : 'Reveal next team');
    }
  } else {
    const sorted = ranking(state.teams);
    const best = sorted.filter(team => team.score === sorted[0].score);
    content = `<h2>${best.map(team => escapeText(team.name)).join(', ')} ${best.length > 1 ? 'tie for first' : 'wins'}!</h2>
      <p>${points(best[0].score)} points</p>`;
  }
  return `<section class="final-panel">
    <div class="clue-kicker">${icon('trophy')} Final wager · ${escapeText(round.category)}</div>
    <h1>${escapeText(round.question || 'Place your wagers')}</h1>
    ${round.answer ? `<div class="answer"><span>${phase === 'done' ? 'ANSWER' : 'PRIVATE ANSWER'}</span><strong>${escapeText(round.answer)}</strong></div>` : ''}
    ${content}
  </section>`;
}

function hostView() {
  const { categories, teams, used, total } = state;
  const join = sessionURL();
  const finished = used.length === total;
  return `<main class="shell host-main">
    ${!isDisplay && !state.final ? `<div class="round-controls">
      <span>${used.length} / ${total} clues played</span>
      <button class="button outline" data-action="final-confirm">${icon('trophy', 17)} Final wager</button>
    </div>` : ''}
    ${state.final ? finalPanel() : `<section aria-label="Game board" class="${isDisplay && !state.active && window.qrcode ? 'projected-board' : ''}">
        ${isDisplay && !state.active && window.qrcode ? `<aside class="scan-panel">
          ${teamCode(join)}<strong>Scan to join</strong><span>${state.code}</span>
        </aside>` : ''}
        ${finished ? '<div class="game-over">Board complete · Final wager up next</div>' : ''}
        ${isDisplay && state.active ? audienceClue(state.active) : `<div class="board-scroll">
          <div class="board-grid">${categories.map((category, col) => `
            <div class="category">
              <div class="category-title">${icon(category.icon, 21)}<span>${escapeText(category.name)}</span></div>
              ${Array.from({ length: 5 }, (_, row) => {
                const played = used.includes(`${col}-${row}`);
                return `<button class="clue ${played ? 'played' : ''}" data-clue="${col}-${row}"
                  aria-label="${escapeText(category.name)}, ${(row + 1) * 100} points${played ? ', played' : ''}" ${isDisplay || played || !connected || pending ? 'disabled' : ''}>
                  ${played ? icon('check', 23) : (row + 1) * 100}</button>`;
              }).join('')}
            </div>`).join('')}</div>
        </div>`}
      </section>`}
    <section class="scores" aria-label="Scoreboard">
      <div class="scores-heading"><h2>${icon('trophy', 20)} Scoreboard</h2>
        ${isDisplay && !state.final ? `<span>${used.length} / ${total} clues played</span>` : ''}</div>
          ${teams.length ? `<ol class="team-list">${ranking(teams).map((team, index) => `<li>
            <span class="rank">${index + 1}</span><span class="team-name">${escapeText(team.name)}<small>${team.online ? 'Connected' : 'Offline'}</small></span><strong>${points(team.score)}</strong>
          </li>`).join('')}</ol>` : `<div class="team-empty">${icon('teams', 20)} Waiting for teams</div>`}
    </section>
    ${isDisplay ? '' : `<footer class="host-footer">
      ${state.final ? '' : `<button class="text-button" data-action="copy-link" title="Copy invite link">${icon('link', 16)} ${escapeText(join.host)}/join</button>`}
      ${state.final ? '' : teamLink()}
      ${isController ? '' : `<button class="text-button" data-action="new">New game ${icon('arrow', 15)}</button>`}
    </footer>`}
  </main>`;
}

function audienceClue(clue) {
  const category = state.categories[Number(clue.id.split('-')[0])];
  const team = state.teams.find(team => team.id === clue.winner);
  let status = clue.open ? 'Buzzers open' : 'Get ready';
  if (team) status = clue.challenge ? `${team.name} wins!` : `${team.name} is answering`;
  else if (clue.solved) status = 'Correct!';
  else if (clue.revealed) status = 'Answer revealed';
  return `<article class="projection">
    <div class="clue-kicker">${icon(category.icon)} ${escapeText(clue.challenge || category.name)} · ${clue.value} points</div>
    <h1>${escapeText(clue.question)}</h1>
    ${clue.revealed ? `<h2>${escapeText(clue.answer)}</h2>` : ''}
    <p>${escapeText(status)}</p>${finishList(clue)}
  </article>`;
}

async function setupHost() {
  showInvite = 'setup';
  pairing = null;
  render();
  try {
    pairing = await post(`/api/rooms/${session.code}/pair`, { origin: sessionURL().origin }, session.token);
  } catch (error) {
    pairing = { error: error.message };
  }
  render();
}

function setupDialog() {
  const display = new URL('/display', location.origin);
  display.searchParams.set('code', state.code);
  return `<div class="dialog-top"><h2>Host setup</h2>
    <button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
    <p class="dialog-copy">Scan privately on the same Wi-Fi before projecting. This single-use code expires in two minutes. Pairing replaces the previous controller.</p>
    ${pairing?.image ? `<img class="pair-qr" alt="Pair private host controller" src="${pairing.image}">
      <a class="button outline" target="_blank" rel="noopener" href="${escapeText(pairing.link.replace(sessionURL().origin, location.origin))}">Open private controller here</a>`
      : `<p>${escapeText(pairing?.error || 'Creating QR code…')}</p>`}
    <button class="text-button refresh-code" data-action="setup">Generate new code</button>
    <a class="button dark" target="_blank" rel="noopener" data-projector href="${display}">Open projector view ${icon('external', 16)}</a>`;
}

function playerView(error) {
  if (!session || !state) {
    return `<main class="player-main"><section class="player-card">
      <h1>Join the game</h1>
      <p>Enter the room code shown on the host’s board.</p>
      <form id="join-form">
        <label for="code">Room code</label><input id="code" name="code" value="${escapeText(requestedCode)}" placeholder="6-character code" maxlength="6" autocapitalize="characters" autocomplete="off" required>
        <label for="name">Team name</label><input id="name" name="name" placeholder="Your team name" maxlength="24" autocomplete="nickname" required>
        <p class="form-error" role="alert" ${error ? '' : 'hidden'}>${error ? escapeText(error) : ''}</p>
        <button type="submit" class="button dark join-submit" ${session ? 'disabled' : ''}>${session ? 'Connecting…' : 'Join game'} ${icon('arrow', 18)}</button>
      </form>
    </section></main>`;
  }
  if (state.final) {
    const team = state.teams.find(team => team.id === session.id);
    return `<main class="player-main"><div class="player-meta">${connectedDot()}<strong>${escapeText(team.name)} · ${points(team.score)} pts</strong></div>${finalPanel()}</main>`;
  }
  const { active, code, used, total } = state;
  const team = state.teams.find(team => team.id === session.id);
  const winner = state.teams.find(team => team.id === active?.winner);
  const mine = winner?.id === team?.id && Boolean(winner);
  const tried = active?.tried.includes(session.id);
  const place = active?.finishOrder?.indexOf(session.id) ?? -1;
  const canBuzz = connected && active?.open && !tried && place < 0 && !pending;
  let title = 'Waiting for a clue';
  let message = 'The host will pick a clue to start the round.';
  if (used.length === total) {
    title = 'Board complete';
    message = 'Waiting for the final wager.';
  } else if (active?.challenge) {
    title = winner ? `${winner.name} wins!` : 'All teams play';
    message = winner ? `+${active.value} points` : 'Wait for the host to start the challenge.';
    if (active.open && place < 0) {
      title = 'Go!';
      message = 'Buzz as soon as your team finishes.';
    } else if (active.open) {
      title = `You buzzed #${place + 1}`;
      message = place < active.skipped ? 'Your finish was skipped.' :
        place === active.skipped ? 'Your team has priority. Show the host your finish.' : 'Waiting for the host to verify the results.';
    }
  } else if (active?.revealed) {
    title = 'Answer revealed';
    message = active.answer;
  } else if (active?.solved) {
    title = 'Correct answer';
    message = 'The host can now reveal the answer.';
  } else if (mine) {
    title = 'Your turn!';
    message = 'Give your answer to the host.';
  } else if (tried) {
    title = 'Answer submitted';
    message = 'Other teams can buzz for this clue.';
  } else if (winner) {
    title = `${winner.name} is answering`;
    message = place >= 0 ? `You buzzed #${place + 1}. Wait for your turn.` : 'Buzz to join the queue.';
  } else if (active?.open) {
    title = 'Buzzers are open';
    message = 'Tap the buzzer when you know the answer.';
  } else if (active) {
    title = 'Get ready';
    message = 'Wait for the host to open the buzzers.';
  }
  return `<main class="player-main"><section class="player-card buzzer-card">
    <div class="player-meta">${connectedDot()}<span>ROOM <strong>${code}</strong></span></div>
    <div class="player-team"><h1>${escapeText(team?.name || 'Team')}</h1><strong>${points(team?.score || 0)} <small>pts</small></strong></div>
    <div class="phone-clue" aria-live="polite">
      ${active ? `<div class="eyebrow">${active.value} POINTS ${active.challenge ? `· ${escapeText(active.challenge)}` : ''}</div><p>${escapeText(active.question)}</p>` : `<div class="eyebrow">TEAM BUZZER</div>`}
      <h2>${escapeText(title)}</h2><p class="buzzer-message">${escapeText(message)}</p>
    </div>
    ${place >= 0 || (active?.challenge && !active.open) ? '' : `<button class="buzzer ${mine ? 'winner' : ''}" data-action="buzz" ${canBuzz ? '' : 'disabled'} aria-label="Buzz in">${icon(mine ? 'check' : 'bolt', 48)}<span>${mine ? 'FIRST IN' : 'BUZZ IN'}</span></button>`}
    ${active?.finishOrder ? finishList(active) : ''}
    <button class="text-button leave" data-action="leave">Leave room</button>
  </section></main>`;
}

function finishList(clue) {
  if (!clue.finishOrder?.length) return '';
  const entries = clue.finishOrder.map((id, index) => {
    const team = state.teams.find(team => team.id === id);
    let label = '';
    if (clue.challenge) {
      if (index < clue.skipped) label = 'Skipped';
      else if (index === clue.skipped) label = clue.winner ? 'Winner' : 'Priority';
    } else if (id === clue.winner) {
      label = 'Answering';
    } else if (clue.tried.includes(id)) {
      label = clue.solved && id === clue.tried.at(-1) ? 'Correct' : 'Incorrect';
    } else if (clue.open) {
      label = index === clue.tried.length + 1 ? 'Up next' : 'Waiting';
    }
    return `<li><span class="rank">${index + 1}</span><strong>${escapeText(team.name)}</strong><small>${label}</small></li>`;
  });
  return `<section class="finishes" aria-live="polite"><h3>Buzz order</h3><ol>${entries.join('')}</ol></section>`;
}

function challengeDialog(clue, winner) {
  if (!clue.finishOrder) return legacyChallengeDialog(clue, winner);
  const first = state.teams.find(team => team.id === clue.finishOrder[clue.skipped]);
  let controls = '';
  if (winner) {
    controls = '<button class="button dark" data-action="finish">Back to board</button>';
  } else if (!clue.unlocked) {
    controls = '<button class="button dark" data-action="open">Start challenge</button>';
  } else if (first) {
    controls = `<button class="button dark" data-action="award" data-team="${first.id}">Award ${clue.value} to ${escapeText(first.name)}</button>
      <button class="button outline" data-action="skip" data-team="${first.id}">Skip team</button>`;
  }
  return `<div class="dialog-top">
    <div class="clue-kicker">${icon('spark')} Game On · ${clue.value} points</div>
    <button class="icon-btn" data-action="${winner ? 'finish' : 'cancel'}" aria-label="${winner ? 'Back to board' : 'Cancel challenge'}">${icon('close')}</button>
    </div>
    <h2 class="question">${escapeText(clue.challenge)}</h2>
    <p class="rules">${escapeText(clue.question)}</p>
    ${winner ? `<div class="answer" role="status"><strong>${escapeText(winner.name)} wins +${clue.value} points!</strong></div>` :
      `<p class="dialog-copy">${clue.open ? (first ? 'Verify the finish before awarding points.' : 'Waiting for teams to buzz…') : 'Teams buzz when they finish. The first buzz gets priority.'}</p>`}
    ${finishList(clue)}
    <div class="dialog-actions awards">
      ${controls}
      ${winner ? '' : '<button class="text-button" data-action="finish">Finish without points</button>'}
    </div>`;
}

function legacyChallengeDialog(clue, winner) {
  const teams = state.teams.map(team => `
    <button class="button outline" data-action="award" data-team="${team.id}">${escapeText(team.name)}</button>`).join('');
  return `<div class="dialog-top">
    <div class="clue-kicker">${icon('spark')} Game On · ${clue.value} points</div>
    <button class="icon-btn" data-action="${winner ? 'finish' : 'cancel'}" aria-label="${winner ? 'Back to board' : 'Cancel challenge'}">${icon('close')}</button>
    </div>
    <h2 class="question">${escapeText(clue.challenge)}</h2>
    <p class="rules">${escapeText(clue.question)}</p>
    ${winner ? `<div class="answer" role="status"><strong>${escapeText(winner.name)} wins +${clue.value} points!</strong></div>`
      : `<p class="dialog-copy">${teams ? 'Award points to the winning team' : 'Waiting for teams to join…'}</p>`}
    <div class="dialog-actions awards">
      ${winner ? '' : teams}
      <button class="button dark" data-action="finish">${winner ? 'Back to board' : 'Finish without points'}</button>
    </div>`;
}

function dialogContent() {
  if (isDisplay || !state) return '';
  if (showInvite === 'final-confirm' && !state.teams.length) return `<div class="dialog-top"><h2>Final wager</h2>
    <button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
    <p class="dialog-copy">At least one team needs to join before you can start the final round.</p>
    <button class="button dark" data-action="invite">Invite teams</button>`;
  if (showInvite === 'final-confirm') return `<div class="dialog-top"><h2>Start final wager?</h2>
    <button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
    <p class="dialog-copy">This closes the board and team registration. Teams wager up to their score, then have 60 seconds to answer. Missing answers lose the wager. Reveal teams from last place to first.</p>
    <button class="button dark" data-action="start-final">Start final wager</button>`;
  if (showInvite === 'setup') return setupDialog();
  if (showInvite === 'help') return `<div class="dialog-top"><h2>How to play</h2><button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
    <ol class="guide"><li>Open Invite teams to share the team QR code, link or room code.</li><li>Pick a clue, read it aloud, and open the buzzers.</li><li>Teams can buzz once per clue. Everyone sees the order. A correct answer earns points and closes the queue. An incorrect answer costs points and passes the turn to the next team while the answer is hidden.</li><li>Select Reveal answer to show the answer, then return to the board.</li><li>For Game On, all teams compete together. Select Start challenge. Teams buzz when finished. Verify the first finish and award points, or skip an early buzz to review the next team.</li></ol>`;
  if (showInvite === 'new') return `<div class="dialog-top"><h2>Start a new game?</h2><button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
    <p class="dialog-copy">A new game gets a fresh room code, an empty scoreboard, and a full board.</p><button class="button dark" data-action="create">Start new game ${icon('arrow', 17)}</button>`;
  if (showInvite === 'invite') {
    const join = sessionURL();
    return `<div class="dialog-top"><h2>Invite teams</h2><button class="icon-btn" data-action="close" aria-label="Close">${icon('close')}</button></div>
      ${teamCode(join)}
      <p class="dialog-copy">${window.qrcode ? 'Scan to join on the same Wi-Fi, then enter your team name.' : 'Share the invite link or room code with teams.'}</p>
      <label class="invite-label" for="join-url">Invite link</label><input id="join-url" readonly value="${escapeText(join.href)}">
      <div class="room-code-label invite-label">ROOM CODE</div><div class="room-code invite-code"><span>${session.code}</span><button class="icon-btn" data-action="copy-code" aria-label="Copy room code">${icon('copy', 18)}</button></div>
      <button class="button dark" data-action="copy-link">${icon('link', 17)} Copy invite link</button>`;
  }
  const clue = state?.active;
  if (!clue || isPlayer) return '';
  const category = state.categories[Number(clue.id.split('-')[0])];
  const winner = state.teams.find(team => team.id === clue.winner);
  if (clue.challenge) return challengeDialog(clue, winner);
  const canCancel = !clue.revealed && !clue.tried.length;
  const status = winner ? `${winner.name} is answering` : clue.revealed ? 'Answer revealed' :
    clue.solved ? 'Correct answer' : clue.open ? 'Buzzers open' : 'Buzzers locked';
  return `<div class="dialog-top"><div class="clue-kicker">${icon(category.icon, 19)} ${escapeText(category.name)} <span>·</span> ${clue.value} points</div>
    <button class="icon-btn" data-action="${canCancel ? 'cancel' : 'finish'}" aria-label="${canCancel ? 'Cancel clue' : 'Finish clue'}" ${!connected || pending ? 'disabled' : ''}>${icon('close')}</button></div>
    <div class="eyebrow clue-status" aria-live="polite">${escapeText(status)}</div>
    <h2 class="question">${escapeText(clue.question)}</h2>
    ${clue.revealed || isController ? `<div class="answer"><span>${clue.revealed ? 'ANSWER REVEALED' : 'PRIVATE ANSWER'}</span><strong>${escapeText(clue.answer)}</strong></div>` : ''}
    <div class="dialog-actions">
      ${winner ? `<button class="button dark" data-action="correct">${icon('check', 18)} Correct</button><button class="button outline" data-action="incorrect">${icon('close', 17)} Incorrect</button>` : ''}
      ${!clue.unlocked ? `<button class="button dark" data-action="open">${icon('bolt', 17)} Open buzzers</button>` : ''}
      ${clue.unlocked && !clue.revealed ? '<button class="button outline" data-action="reveal">Reveal answer</button>' : ''}
      ${clue.revealed && !winner ? `<button class="button dark" data-action="finish">Back to board ${icon('arrow', 17)}</button>` : ''}
    </div>
    ${finishList(clue)}`;
}

function render(error) {
  const focus = document.activeElement;
  const focusAction = focus?.dataset.action;
  const focusClue = focus?.dataset.clue;
  // Keep a join form in progress while the player is selecting a room.
  if (!isPlayer || state || !document.querySelector('#join-form') || error) {
    app.innerHTML = header() + (isPlayer ? playerView(error) : state ? hostView() :
      `<main class="shell loading"><h1>Game board</h1><p>${error ? escapeText(error) : 'Opening your room…'}</p>
      ${error && !isController && !isDisplay ? '<button class="button dark" data-action="create">Try again</button>' : ''}</main>`);
  }
  clearInterval(countdown);
  if (state?.final?.phase === 'question') {
    updateClock();
    countdown = setInterval(updateClock, 250);
  }
  const content = dialogContent();
  if (content) {
    const next = `<div class="dialog-inner">${content}</div>`;
    if (dialog.innerHTML !== next) dialog.innerHTML = next;
    dialog.classList.toggle('clue-dialog', Boolean(state?.active && !showInvite));
    if (!dialog.open) dialog.showModal();
    for (const button of dialog.querySelectorAll('.dialog-actions button')) {
      button.disabled = !connected || pending;
    }
  } else if (dialog.open) dialog.close();

  if (focusAction || focusClue) {
    const buttons = (dialog.open ? dialog : app).querySelectorAll('button');
    const replacement = [...buttons].find(button => !button.disabled &&
      (focusAction ? button.dataset.action === focusAction : button.dataset.clue === focusClue));
    if (replacement && replacement !== document.activeElement) replacement.focus({ preventScroll: true });
  }
}

async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const field = document.createElement('textarea');
    field.value = value;
    field.className = 'copy-field';
    (dialog.open ? dialog : document.body).append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) {
      showInvite = 'invite';
      render();
      document.querySelector('#join-url')?.select();
      announce('Select and copy the invite link.');
      return;
    }
  }
  announce('Copied to clipboard');
}

async function gameAction(action, details = {}) {
  if (pending || !connected) return;
  pending = true;
  render();
  try {
    await post(`/api/rooms/${session.code}/action`, { action, clueId: state.active?.id, ...details }, session.token);
  } catch (error) {
    announce(error.message);
  } finally {
    pending = false;
    render();
  }
}

async function buzz() {
  if (pending || !connected || !state?.active?.open) return;
  pending = true;
  const round = state.active.round;
  render();
  try {
    await post(`/api/rooms/${session.code}/buzz`, { round }, session.token);
  } catch (error) {
    if (error.message !== 'The buzzer is locked.') announce(error.message);
  } finally {
    pending = false;
    render();
  }
}

document.addEventListener('click', event => {
  if (event.target.closest('[data-projector]')) {
    showInvite = false;
    pairing = null;
    dialog.close();
    return;
  }
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  if (button.dataset.clue) {
    const [category, row] = button.dataset.clue.split('-').map(Number);
    return gameAction('select', { category, row });
  }
  const action = button.dataset.action;
  switch (action) {
    case 'setup': return setupHost();
    case 'start-final':
      showInvite = false;
      return gameAction(action);
    case 'show-question': case 'review':
      return gameAction(action);
    case 'next-result':
      return gameAction(action, { teamId: state.final.current.id });
    case 'final-correct': case 'final-incorrect':
      return gameAction('grade', { teamId: state.final.current.id, correct: action === 'final-correct' });
    case 'final-confirm': case 'invite': case 'help': case 'new':
      showInvite = action;
      return render();
    case 'close':
      showInvite = false;
      return render();
    case 'create': return createGame();
    case 'copy-code': return copy(session.code);
    case 'copy-link': return copy(sessionURL().href);
    case 'buzz': return buzz();
    case 'skip': case 'award':
      return gameAction(action, { teamId: button.dataset.team, clueId: state.active.id, round: state.active.round });
    case 'leave':
      disconnect();
      saveSession(null);
      state = null;
      return render();
    case 'correct': case 'incorrect':
      return gameAction(action, { teamId: state.active.winner, round: state.active.round });
    case 'open': case 'reveal': case 'finish': case 'cancel':
      return gameAction(action);
  }
});

dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (showInvite) {
    showInvite = false;
    render();
  } else if (state?.active?.challenge && state.active.winner) {
    gameAction('finish');
  } else if (state?.active && !state.active.revealed && !state.active.tried.length) {
    gameAction('cancel');
  }
});

document.addEventListener('submit', async event => {
  if (event.target.id === 'final-form') {
    event.preventDefault();
    const input = event.target.querySelector('input');
    const submit = event.target.querySelector('button');
    if (!input.value.trim() || submit.disabled) return;
    submit.disabled = true;
    try {
      await post(`/api/rooms/${session.code}/final`, {
        [input.name]: input.name === 'wager' ? input.valueAsNumber : input.value.trim(),
      }, session.token);
    } catch (error) {
      announce(error.message);
      submit.disabled = false;
    }
    return;
  }
  if (event.target.id !== 'join-form') return;
  event.preventDefault();
  const form = event.target;
  const button = form.querySelector('button');
  const errorField = form.querySelector('.form-error');
  const fields = new FormData(form);
  const code = String(fields.get('code')).trim().toUpperCase();
  if (!/^[A-Z2-9]{6}$/.test(code)) {
    errorField.textContent = 'Enter the six-character room code from the host’s board.';
    errorField.hidden = false;
    return;
  }
  button.disabled = true;
  errorField.hidden = true;
  try {
    saveSession(await post(`/api/rooms/${code}/join`, { name: fields.get('name') }));
    button.textContent = 'Connecting…';
    connect();
  } catch (error) {
    errorField.textContent = error.message;
    errorField.hidden = false;
    button.disabled = false;
  }
});

try {
  session = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
} catch {
  session = null;
}
if (isDisplay) {
  session = { code: requestedCode };
  if (/^[A-Z2-9]{6}$/.test(requestedCode)) connect();
  else render('Open the projector from Host setup.');
} else if (isController) {
  const key = location.hash.slice(1);
  if (key) {
    history.replaceState(null, '', location.pathname + location.search);
    try {
      saveSession(await post(`/api/rooms/${requestedCode}/claim`, { key }));
      connect();
    } catch (error) {
      render(error.message);
    }
  } else if (session?.code === requestedCode) connect();
  else render('Pair this device from Host setup.');
} else if (session && (!isPlayer || !requestedCode || requestedCode === session.code)) {
  render();
  connect();
} else if (!isPlayer) createGame();
else {
  session = null;
  render();
}
