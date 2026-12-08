const tapSlop = 8;
const minimumSeparation = 8;

export function createTouchGesture() {
  const contacts = new Map();
  let gesturing = false;

  function start({ pointerId, clientX, clientY }) {
    contacts.set(pointerId, { x: clientX, y: clientY, startX: clientX, startY: clientY, moved: false });
    if (contacts.size < 2 || gesturing) return false;
    gesturing = true;
    return true;
  }

  function move({ pointerId, clientX, clientY }) {
    const contact = contacts.get(pointerId);
    if (!contact) return null;
    const dx = clientX - contact.x;
    const dy = clientY - contact.y;
    contact.x = clientX;
    contact.y = clientY;
    contact.moved ||= Math.hypot(clientX - contact.startX, clientY - contact.startY) > tapSlop;
    if (contacts.size !== 2) return null;

    const other = [...contacts.values()].find(finger => finger !== contact);
    const x = clientX - other.x;
    const y = clientY - other.y;
    const fromX = x - dx;
    const fromY = y - dy;
    const before = Math.hypot(fromX, fromY);
    const after = Math.hypot(x, y);
    const separated = Math.min(before, after) >= minimumSeparation;
    return {
      dx: dx / 2, dy: dy / 2,
      zoom: separated ? before / after : 1,
      turn: separated ? Math.atan2(fromX * y - fromY * x, fromX * x + fromY * y) : 0
    };
  }

  function end({ pointerId, clientX, clientY }) {
    const contact = contacts.get(pointerId);
    const tap = contact && !gesturing && !contact.moved
      && Math.hypot(clientX - contact.startX, clientY - contact.startY) <= tapSlop;
    contacts.delete(pointerId);
    if (!contacts.size) gesturing = false;
    return Boolean(tap);
  }

  function clear() {
    const ids = [...contacts.keys()];
    contacts.clear();
    gesturing = false;
    return ids;
  }

  return {
    start, move, end, clear,
    has: id => contacts.has(id),
    get gesturing() { return gesturing; },
    get firstId() { return contacts.keys().next().value; }
  };
}
