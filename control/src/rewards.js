// The redemption menu. One list for the website, the bot (!rewards, !redeem) and the overlay.
// cost = points, cooldown = seconds before anyone can fire it again.
// choices: a fixed list the viewer picks from (no free text ever reaches the screen).
// season: only on the menu between those two moments. Outside them nobody can redeem it and nothing lists it, so
//   it goes away by itself; the owner's test fire still plays it.
// inside: somebody pops out, and the station picks who (nobody twice in a row). lines = how many things they can say;
//   the words, voices and pictures are the overlay's (src/assets/js/overlay-xmas.js, a test keeps the two in step).
export const CHRISTMAS = {
  id: 'christmas',
  from: Date.parse('2026-12-23T16:00:00-05:00'),
  until: Date.parse('2027-01-02T00:00:00-05:00'),
};
export const REWARDS = [
  {
    id: 'present', title: 'Present drop', blurb: 'A present lands on the show. Somebody from the Mug Network is in it.', cost: 75, cooldown: 25,
    season: CHRISTMAS,
    inside: [
      { id: 'barb', name: 'Barb', lines: 3 }, { id: 'clyde', name: 'Clyde', lines: 3 }, { id: 'kernel', name: 'Kernel', lines: 3 },
      { id: 'strawman', name: 'Strawman', lines: 3 }, { id: 'walt', name: 'Walt', lines: 3 }, { id: 'zib', name: 'Zib', lines: 3 },
    ],
  },
  { id: 'bells', title: 'Sleigh bells', blurb: 'Strawman flies by in a shopping cart. He brings the cart back.', cost: 50, cooldown: 30, season: CHRISTMAS },
  { id: 'snow', title: 'Make it snow', blurb: 'A minute and a half of snow, on everybody.', cost: 25, cooldown: 90, season: CHRISTMAS },
  { id: 'rimshot', title: 'Rimshot', blurb: 'Ba dum tss. For the jokes that need help.', cost: 50, cooldown: 10 },
  { id: 'applause', title: 'Applause sign', blurb: 'The studio sign lights up and the crowd goes mild.', cost: 50, cooldown: 15 },
  { id: 'key', title: 'Press Pause/Break', blurb: 'The giant clay key drops in and gets smashed.', cost: 100, cooldown: 30 },
  { id: 'confetti', title: 'Confetti cannon', blurb: 'Network colors, all over the screen.', cost: 150, cooldown: 20 },
  { id: 'tea', title: 'Tea time', blurb: 'The host has to take a sip. No arguments.', cost: 200, cooldown: 120 },
  {
    id: 'lights', title: 'Your name in lights', blurb: 'A marquee with your name and a line you pick.', cost: 250, cooldown: 45,
    choices: [
      'says hi from the couch',
      'is here for the cartoons',
      'brought snacks for everyone',
      'pressed Pause/Break',
      'leads with love',
      'is working the night shift',
    ],
  },
  { id: 'static', title: 'Signal loss', blurb: 'Static, color bars, PLEASE STAND BY.', cost: 300, cooldown: 60 },
  { id: 'pausebreak', title: 'Pause Break!', blurb: 'Freezes the whole broadcast for a break. The big one.', cost: 500, cooldown: 180 },
];

// no prototype: a reward called "constructor" is no reward
export const BY_ID = Object.assign(Object.create(null), Object.fromEntries(REWARDS.map((r) => [r.id, r])));

// How points are earned. The bot reports activity; the Worker decides.
export const EARN = {
  chat: 5,            // a chat message, at most once a minute per viewer
  chatEveryS: 60,
  present: 10,        // being in chat while live, counted every 5 minutes
  presentEveryS: 290,
  welcome: 100,       // first time we ever see you
};

// The Christmas stocking: points on top, once per viewer, the first time they chat or come to the desk in the season.
export const STOCKING = { points: 250, season: CHRISTMAS };

export function inSeason(thing, t) {
  return !thing.season || (t >= thing.season.from && t < thing.season.until);
}

export function publicRewards(t = Date.now()) {
  return REWARDS.filter((r) => inSeason(r, t)).map(({ id, title, blurb, cost, cooldown, choices, season }) => ({
    id, title, blurb, cost, cooldown, choices: choices || null, season: season ? season.id : null, until: season ? season.until : null,
  }));
}

// What the tape and the chat say after a viewer's name: the line they picked, or who was in their present.
export function lineOf(reward, choice) {
  if (!reward || choice === null || choice === undefined) return null;
  if (reward.choices) return reward.choices[choice] ?? null;
  if (reward.inside) return reward.inside[choice] ? `unwrapped ${reward.inside[choice].name}` : null;
  return null;
}

// What goober says to people who just found their stocking: one line for all of them.
export function stockingLine(names) {
  const some = names.slice(0, 5);
  if (names.length > some.length) some.push(`${names.length - some.length} more`);
  const who = some.length > 1 ? `${some.slice(0, -1).join(', ')} and ${some[some.length - 1]}` : some[0];
  return `Merry Christmas, ${who}! There were ${STOCKING.points} points in your stocking${names.length > 1 ? 's' : ''}. Try !redeem present`;
}

// Turn what a viewer typed or picked into a choice index, or null if it isn't one.
export function pickChoice(reward, input) {
  if (!reward.choices) return 0;
  if (input === undefined || input === null || input === '') return null;
  const s = String(input).trim().toLowerCase();
  const n = Number(s);
  if (Number.isInteger(n) && n >= 1 && n <= reward.choices.length) return n - 1;
  const i = reward.choices.findIndex((c) => c.toLowerCase() === s);
  return i >= 0 ? i : null;
}
