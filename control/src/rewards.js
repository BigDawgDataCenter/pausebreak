// The redemption menu. One list for the website, the bot (!rewards, !redeem) and the overlay.
// cost = points, cooldown = seconds before anyone can fire it again.
// choices: a fixed list the viewer picks from (no free text ever reaches the screen).
export const REWARDS = [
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

export const BY_ID = Object.fromEntries(REWARDS.map((r) => [r.id, r]));

// How points are earned. The bot reports activity; the Worker decides.
export const EARN = {
  chat: 5,            // a chat message, at most once a minute per viewer
  chatEveryS: 60,
  present: 10,        // being in chat while live, counted every 5 minutes
  presentEveryS: 290,
  welcome: 100,       // first time we ever see you
};

export function publicRewards() {
  return REWARDS.map(({ id, title, blurb, cost, cooldown, choices }) => ({
    id, title, blurb, cost, cooldown, choices: choices || null,
  }));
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
