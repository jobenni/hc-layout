// Alerts when a thread finishes, fails or waits: a toast that opens it, a sound, the Dock badge, and a system
// notification while Herdr is in the background. Every copy that follows the list may call watchThreads(); the
// state is this module's, which they share, so each event is told once.

import { exec, notify, playSound, setBadge, setShared, shared, window as appWindow } from "herdr";
import { shownThread } from "../client-navigation.js";
import { THREADS, shownPage } from "./chat-panels.js";
import { preference } from "./settings-preferences.js";
import { AlertWatch, alertText, badgeCount } from "./notifications-model.js";

const CHOICE_KEY = "benni-code.alerts";
export const ALERT_CHOICES = [
  { id: "all", label: "Notification et son", icon: "message-circle" },
  { id: "sound", label: "Son seulement", icon: "play" },
  { id: "off", label: "Aucune alerte", icon: "eye-off" },
];
const LOOKS = { needs: { level: "warning", sound: "blocked", timeout: 7000 }, failed: { level: "error", sound: "blocked", timeout: 7000 }, done: { level: "success", sound: "done", timeout: 5000 } };
const SYSTEM_ALERT = 'on run argv\ndisplay notification (item 2 of argv) with title (item 1 of argv)\nend run';

const STOPPED_WITHIN_MS = 15000;

const watch = new AlertWatch();
let badge = null;
/** Thread → when the person stopped it: its end is no news. */
const stopped = new Map();
export const stoppedByHand = (id) => stopped.set(id, Date.now());

function wasStopped({ thread, kind }) {
  const at = stopped.get(thread.id);
  if (kind !== "done" || at === undefined) return false;
  stopped.delete(thread.id);
  return Date.now() - at < STOPPED_WITHIN_MS;
}

export const alertChoice = () => shared(CHOICE_KEY) ?? "all";
export const chooseAlerts = (id) => setShared(CHOICE_KEY, id);

const isBeingRead = (id) => appWindow()?.active === true && shownPage() === THREADS && shownThread() === id;

function tell(alert, projects) {
  const choice = alertChoice();
  if (alert.kind === "done" && preference("alertsFor") === "needs") return;
  if (wasStopped(alert) || choice === "off" || isBeingRead(alert.thread.id)) return;
  const { level, sound, timeout } = LOOKS[alert.kind];
  playSound(sound);
  if (choice === "sound") return;
  const { title, body } = alertText(alert, projects.find((project) => project.id === alert.thread.project)?.name ?? "sans projet");
  notify({ title, body, level, timeout, action: { name: `benni-code.open-thread-${alert.thread.id}` } });
  if (appWindow()?.active === false) exec("osascript", ["-e", SYSTEM_ALERT, title, body]).catch(() => {});
}

export function watchThreads(engine) {
  const { shell, state } = engine;
  if (!shell) return;
  const now = Date.now();
  for (const alert of watch.observe({ epoch: state.epoch, rev: state.topics.shell.rev, threads: shell.threads, now })) tell(alert, shell.projects);
  showBadge(badgeCount(shell.threads, now));
}

function showBadge(count) {
  const text = count > 0 ? String(count) : null;
  if (text === badge) return;
  badge = text;
  setBadge(text);
}

/** This layout goes: its badge would stay on the Dock. */
export const clearBadge = () => showBadge(0);
