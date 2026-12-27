import { finale } from './public/deck.js';

export function finalView(round, privateHost, teamId) {
  if (!round) return;
  const { phase, entries, index, deadline } = round;
  const mine = entries.find(entry => entry.id === teamId);
  const current = entries[index];
  return {
    phase, category: finale.category, index, deadline, now: Date.now(),
    question: phase === 'wager' ? undefined : finale.question,
    answer: privateHost || phase === 'done' ? finale.answer : undefined,
    mine,
    submitted: entries.filter(entry => phase === 'wager' ? entry.wager != null : entry.response).length,
    current: phase === 'review' ? current : undefined,
  };
}

export function submitFinal(round, team, data) {
  const entry = round?.entries.find(item => item.id === team.id);
  if (!entry) return false;
  if (round.phase === 'wager' && entry.wager == null && Number.isInteger(data.wager)
      && data.wager >= 0 && data.wager <= entry.limit) {
    entry.wager = data.wager;
    return true;
  }
  if (round.phase === 'question' && Date.now() < round.deadline && !entry.response
      && typeof data.response === 'string' && data.response.trim() && data.response.length <= 200) {
    entry.response = data.response.trim();
    return true;
  }
  return false;
}

export function runFinal(room, data, broadcast) {
  const round = room.final;
  if (data.action === 'start-final' && !round && !room.active && room.teams.length) {
    const entries = [...room.teams].sort((a, b) => a.score - b.score)
      .map(team => ({ id: team.id, name: team.name, limit: Math.max(0, team.score) }));
    room.final = { entries, phase: 'wager', index: 0 };
    return true;
  }
  if (!round) return false;
  const current = round.entries[round.index];
  switch (data.action) {
    case 'show-question':
      if (round.phase !== 'wager') return false;
      for (const entry of round.entries) entry.wager ??= 0;
      round.phase = 'question';
      round.deadline = Date.now() + 60000;
      round.timer = setTimeout(() => {
        round.phase = 'locked';
        broadcast(room);
      }, 60000);
      return true;
    case 'review':
      if (round.phase === 'question' && round.entries.every(entry => entry.response)) {
        clearTimeout(round.timer);
      } else if (round.phase !== 'locked') return false;
      round.phase = 'review';
      return true;
    case 'grade':
      if (round.phase !== 'review' || current.id !== data.teamId || current.correct != null
          || typeof data.correct !== 'boolean' || (data.correct && !current.response)) return false;
      current.correct = data.correct;
      room.teams.find(team => team.id === current.id).score += data.correct ? current.wager : -current.wager;
      return true;
    case 'next-result':
      if (round.phase !== 'review' || current.id !== data.teamId || current.correct == null) return false;
      round.index++;
      if (round.index === round.entries.length) round.phase = 'done';
      return true;
    default:
      return false;
  }
}
