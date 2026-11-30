export const GARRISON_SIZE = 8;
export const MAX_POSTED = 3;
export const REINFORCEMENT_TIME = 4;
export const CHARGE_ADVANCE = 6;
export const CHARGE_DURATION = 14;
export const chargeAdvance = sector => sector.company === "engines" || sector.company === "breaching" ? 8 : CHARGE_ADVANCE;
export const CHARGE_SPEED = .4;
export const BATTLE_SPEED = .7;

export function startingGarrison(sections, companies = GARRISON_SIZE) {
  const posts = sections.map(() => 0);
  const count = Math.min(Math.ceil(companies / 2), sections.length);
  for (let i = 0; i < count; i++) posts[Math.floor((i + .5) * sections.length / count)] = 1;
  return posts;
}

export function garrisonState(sections, starting, orders, companies = GARRISON_SIZE) {
  const posts = sections.map((_, id) => Math.min(MAX_POSTED, Math.max(0, Math.floor(starting[id] || 0))));
  let reserve = companies;
  for (const [id, count] of posts.entries()) {
    posts[id] = Math.min(count, reserve);
    reserve -= posts[id];
  }
  let moving = [];
  const byTime = new Map();
  for (const order of orders) {
    if (!byTime.has(order.time)) byTime.set(order.time, []);
    byTime.get(order.time).push(order);
  }

  return function advance(time) {
    for (const order of moving) {
      if (order.arrivesAt !== time) continue;
      if (order.delta > 0) posts[order.id]++;
      else reserve++;
    }
    moving = moving.filter(order => order.arrivesAt > time);
    for (const { id, delta } of byTime.get(time) ?? []) {
      if (posts[id] === undefined) continue;
      if (delta === 1 && reserve > 0 && posts[id] + moving.filter(order => order.delta > 0 && order.id === id).length < MAX_POSTED) {
        reserve--;
      } else if (delta === -1 && posts[id] > 0) {
        posts[id]--;
      } else continue;
      moving.push({ id, delta, arrivesAt: time + REINFORCEMENT_TIME });
    }
    return { posts: posts.slice(), reserve, moving: moving.slice() };
  };
}

export function isCharging(frame, sector) {
  return Boolean(frame.charge?.sectors.includes(sector.id));
}


export function advanceBattleClock(frames, time, seconds) {
  while (seconds > 0 && time < frames.length - 1) {
    const index = Math.floor(time);
    const speed = frames[index].charge || frames[index].storm ? CHARGE_SPEED : 1;
    const untilNext = (index + 1 - time) / speed;
    if (seconds < untilNext) return time + seconds * speed;
    time = index + 1;
    seconds -= untilNext;
  }
  return time;
}
