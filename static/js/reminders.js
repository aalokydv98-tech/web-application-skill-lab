/**
 * Client-side deadline reminder manager: snoozing, banner dismiss, and optional desktop alerts.
 */

const SNOOZE_KEY = "stm_snoozed_reminders_v1";
const NOTIFIED_KEY = "stm_notified_ids_v1";

function readMap(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeMap(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts
  }
}

export function getActiveSnoozes() {
  const now = Date.now();
  const map = readMap(SNOOZE_KEY);
  let changed = false;
  Object.keys(map).forEach((id) => {
    if (map[id] <= now) {
      delete map[id];
      changed = true;
    }
  });
  if (changed) writeMap(SNOOZE_KEY, map);
  return map;
}

export function snoozeTask(taskId, hours = 1) {
  const map = getActiveSnoozes();
  map[String(taskId)] = Date.now() + hours * 60 * 60 * 1000;
  writeMap(SNOOZE_KEY, map);
}

export function clearAllSnoozes() {
  writeMap(SNOOZE_KEY, {});
}

export function isSnoozed(taskId, snoozeMap = null) {
  const map = snoozeMap || getActiveSnoozes();
  return Boolean(map[String(taskId)] && map[String(taskId)] > Date.now());
}

export function filterVisibleAlerts(tasks) {
  const snoozes = getActiveSnoozes();
  return tasks.filter((t) => !isSnoozed(t.id, snoozes));
}

export function supportsDesktopNotifications() {
  return typeof window !== "undefined" && "Notification" in window;
}

export async function requestDesktopPermission() {
  if (!supportsDesktopNotifications()) return "unsupported";
  if (Notification.permission === "granted") return "granted";
  try {
    return await Notification.requestPermission();
  } catch {
    return "denied";
  }
}

export function dispatchDesktopNotifications(triggeredTasks) {
  if (!supportsDesktopNotifications() || Notification.permission !== "granted") {
    return;
  }
  const notified = readMap(NOTIFIED_KEY);
  const visible = filterVisibleAlerts(triggeredTasks);
  let changed = false;

  visible.slice(0, 3).forEach((task) => {
    const signature = `${task.id}:${task.due_date}:${task.due_time}`;
    if (notified[signature]) return;
    notified[signature] = Date.now();
    changed = true;
    const prefix = task.is_overdue ? "Overdue Task" : "Upcoming Deadline";
    try {
      new Notification(`${prefix}: ${task.title}`, {
        body: `${task.course || task.category} • Due ${task.due_date} at ${task.due_time}`,
        tag: signature,
      });
    } catch {
      // Ignore notification construction errors on restricted browsers
    }
  });

  if (changed) writeMap(NOTIFIED_KEY, notified);
}
