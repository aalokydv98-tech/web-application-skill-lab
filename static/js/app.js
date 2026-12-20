/**
 * Student Task Manager — Main Frontend Application Controller.
 */

import { api, ApiError } from "./api.js";
import {
  renderCategoryBars,
  renderPriorityBars,
  renderStatusDonut,
  renderWorkloadChart,
} from "./charts.js";
import {
  clearAllSnoozes,
  dispatchDesktopNotifications,
  filterVisibleAlerts,
  getActiveSnoozes,
  requestDesktopPermission,
  snoozeTask,
  supportsDesktopNotifications,
} from "./reminders.js";

const THEME_KEY = "stm_theme_v1";
const STATUSES = ["Pending", "In Progress", "Completed"];

const VIEW_META = {
  dashboard: {
    title: "Dashboard",
    subtitle: "Track your assignments, projects, and study progress.",
  },
  tasks: {
    title: "All Tasks",
    subtitle: "Add, edit, search, filter, and organize your coursework.",
  },
  board: {
    title: "Status Board",
    subtitle: "Visualize workflow across Pending, In Progress, and Completed.",
  },
  schedule: {
    title: "Study Schedule",
    subtitle: "Review upcoming deadlines and plan daily study sessions.",
  },
  reminders: {
    title: "Reminders",
    subtitle: "Stay ahead of overdue items and upcoming due dates.",
  },
};

const state = {
  view: "dashboard",
  tasks: [],
  dashboard: null,
  reminders: null,
  courses: [],
  reminderWindow: 48,
  scheduleOffsetDays: 0,
  bannerDismissed: false,
  deletingTaskId: null,
  filters: {
    search: "",
    category: "",
    status: "",
    priority: "",
    course: "",
    due: "",
    sort: "due_date",
  },
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function todayStr(offsetDays = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDueRelative(task) {
  if (task.status === "Completed") return "Completed";
  const mins = task.minutes_until_due;
  if (mins < 0) {
    const abs = Math.abs(mins);
    if (abs < 60) return `${abs}m overdue`;
    if (abs < 1440) return `${Math.floor(abs / 60)}h overdue`;
    const days = Math.floor(abs / 1440);
    return `${days}d overdue`;
  }
  if (mins < 60) return `Due in ${mins}m`;
  if (mins < 1440) {
    const h = Math.floor(mins / 60);
    return task.is_due_today ? `Today · ${h}h left` : `In ${h}h`;
  }
  const days = Math.floor(mins / 1440);
  return days === 1 ? "Tomorrow" : `In ${days} days`;
}

function formatDuration(minutes) {
  const m = Number(minutes) || 0;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

function formatDatePretty(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function statusChipClass(status) {
  if (status === "Completed") return "chip-completed";
  if (status === "In Progress") return "chip-in-progress";
  return "chip-pending";
}

function priorityChipClass(priority) {
  if (priority === "High") return "chip-high";
  if (priority === "Low") return "chip-low";
  return "chip-medium";
}

function toast(message, type = "default") {
  const container = $("#toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s ease";
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

function setGlobalError(msg = "") {
  const banner = $("#globalErrorBanner");
  if (!msg) {
    banner.hidden = true;
    return;
  }
  $("#globalErrorText").textContent = msg;
  banner.hidden = false;
}

/* ==========================================================================
   Theme & Navigation
   ========================================================================== */

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const preferred =
    saved ||
    (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light");
  document.documentElement.setAttribute("data-theme", preferred);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem(THEME_KEY, next);
}

function setMobileSidebar(open) {
  $("#sidebar").classList.toggle("open", open);
  $("#sidebarBackdrop").hidden = !open;
}

function switchView(viewName) {
  if (!VIEW_META[viewName]) return;
  state.view = viewName;
  $$(".nav-item").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.view === viewName)
  );
  $$(".view").forEach((sec) =>
    sec.classList.toggle("active", sec.id === `view-${viewName}`)
  );
  $("#pageTitle").textContent = VIEW_META[viewName].title;
  $("#pageSubtitle").textContent = VIEW_META[viewName].subtitle;
  setMobileSidebar(false);
  renderCurrentView();
}

/* ==========================================================================
   Data Fetching
   ========================================================================== */

async function refreshAll() {
  try {
    setGlobalError("");
    const [dashboard, taskRes, reminders, coursesRes] = await Promise.all([
      api.getDashboard(),
      api.listTasks(state.filters),
      api.getReminders(state.reminderWindow),
      api.getCourses(),
    ]);

    state.dashboard = dashboard;
    state.tasks = taskRes.tasks;
    state.reminders = reminders;
    state.courses = coursesRes.courses;

    syncCourseSelects();
    updateNavBadgesAndBanner();
    renderCurrentView();
    dispatchDesktopNotifications(reminders.triggered || []);
  } catch (err) {
    setGlobalError(err.message || "Failed to load tasks from the server.");
  }
}

async function refreshTasksOnly() {
  try {
    setGlobalError("");
    const res = await api.listTasks(state.filters);
    state.tasks = res.tasks;
    if (state.view === "tasks") renderTasksView();
    else renderCurrentView();
  } catch (err) {
    toast(err.message || "Search failed.", "error");
  }
}

function syncCourseSelects() {
  const filterCourse = $("#filterCourse");
  const current = filterCourse.value;
  filterCourse.innerHTML =
    `<option value="">All Courses</option>` +
    state.courses.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
  if (state.courses.includes(current)) {
    filterCourse.value = current;
  }

  const datalist = $("#courseSuggestions");
  datalist.innerHTML = state.courses.map((c) => `<option value="${esc(c)}"></option>`).join("");
}

function updateNavBadgesAndBanner() {
  const total = state.dashboard?.summary?.total ?? 0;
  $("#navTasksCount").textContent = total;

  const triggered = state.reminders?.triggered || [];
  const visibleAlerts = filterVisibleAlerts(triggered);
  const overdueVisible = visibleAlerts.filter((t) => t.is_overdue);

  const alertBadge = $("#navAlertsCount");
  const bellDot = $("#topbarBellDot");

  if (visibleAlerts.length > 0) {
    alertBadge.hidden = false;
    alertBadge.textContent = visibleAlerts.length;
    bellDot.hidden = false;
  } else {
    alertBadge.hidden = true;
    bellDot.hidden = true;
  }

  const banner = $("#reminderBanner");
  if (visibleAlerts.length === 0 || state.bannerDismissed) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  banner.classList.toggle("is-overdue", overdueVisible.length > 0);
  if (overdueVisible.length > 0) {
    $("#reminderBannerText").textContent =
      `You have ${overdueVisible.length} overdue task${overdueVisible.length === 1 ? "" : "s"} and ${visibleAlerts.length} active deadline alert${visibleAlerts.length === 1 ? "" : "s"}.`;
  } else {
    $("#reminderBannerText").textContent =
      `${visibleAlerts.length} upcoming deadline reminder${visibleAlerts.length === 1 ? "" : "s"} need your attention.`;
  }
}

/* ==========================================================================
   Renderers
   ========================================================================== */

function renderCurrentView() {
  switch (state.view) {
    case "dashboard":
      renderDashboard();
      break;
    case "tasks":
      renderTasksView();
      break;
    case "board":
      renderBoardView();
      break;
    case "schedule":
      renderScheduleView();
      break;
    case "reminders":
      renderRemindersView();
      break;
  }
}

function renderDashboard() {
  if (!state.dashboard) return;
  const s = state.dashboard.summary;

  $("#completionChip").textContent = `${s.completion_rate}% Done`;

  $("#kpiGrid").innerHTML = `
    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Total Tasks</span>
        <div class="kpi-icon indigo">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
        </div>
      </div>
      <div class="kpi-value">${s.total}</div>
      <div class="kpi-meta">${s.pending} pending · ${s.in_progress} in progress</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Completion Rate</span>
        <div class="kpi-icon green">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg>
        </div>
      </div>
      <div class="kpi-value">${s.completion_rate}%</div>
      <div class="progress-track"><div class="progress-fill" style="width:${s.completion_rate}%"></div></div>
    </div>

    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Attention Needed</span>
        <div class="kpi-icon ${s.overdue > 0 ? "red" : "amber"}">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        </div>
      </div>
      <div class="kpi-value">${s.overdue + s.due_today}</div>
      <div class="kpi-meta">${s.overdue} overdue · ${s.due_today} due today</div>
    </div>

    <div class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-label">Study Time Left</span>
        <div class="kpi-icon amber">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
        </div>
      </div>
      <div class="kpi-value">${formatDuration(s.study_minutes_remaining)}</div>
      <div class="kpi-meta">${formatDuration(s.study_minutes_completed)} completed so far</div>
    </div>
  `;

  renderStatusDonut($("#statusChartContainer"), state.dashboard.by_status, s.completion_rate);
  renderWorkloadChart($("#workloadChartContainer"), state.dashboard.next_7_days);
  renderCategoryBars($("#categoryChartContainer"), state.dashboard.by_category);
  renderPriorityBars($("#priorityChartContainer"), state.dashboard.by_priority);

  const upcoming = state.dashboard.upcoming_tasks || [];
  $("#upcomingList").innerHTML = upcoming.length
    ? upcoming
        .map(
          (t) => `
        <div class="compact-item">
          <div class="compact-left">
            <span class="dot dot-${t.category === "Study Schedule" ? "study" : t.category.toLowerCase()}"></span>
            <div style="min-width:0">
              <div class="compact-title">${esc(t.title)}</div>
              <div class="compact-meta">${esc(t.course || t.category)} · ${esc(formatDatePretty(t.due_date))} at ${esc(t.due_time)}</div>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
            <span class="chip ${t.is_overdue ? "chip-overdue" : t.is_due_today ? "chip-today" : "chip-soon"}">${esc(formatDueRelative(t))}</span>
            <button class="icon-btn btn-xs" type="button" data-action="edit" data-id="${t.id}" title="Edit task" aria-label="Edit ${esc(t.title)}">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </button>
          </div>
        </div>`
        )
        .join("")
    : `<div class="empty-state"><h3>All caught up!</h3><p>No pending deadlines right now.</p></div>`;

  const courses = state.dashboard.by_course || [];
  $("#courseProgressList").innerHTML = courses.length
    ? courses
        .map(
          (c) => `
        <div class="course-item">
          <div class="course-head">
            <strong>${esc(c.name)}</strong>
            <span>${c.completed}/${c.total} (${c.rate}%)</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${c.rate}%"></div>
          </div>
        </div>`
        )
        .join("")
    : `<p class="card-subtitle">Add a course/subject to your tasks to see progress here.</p>`;
}

function renderTasksView() {
  const container = $("#taskListContainer");
  $("#tasksResultCount").textContent = `${state.tasks.length} task${state.tasks.length === 1 ? "" : "s"}`;

  if (!state.tasks.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>No matching tasks found</h3>
        <p>Try adjusting your filters or create a new assignment, homework, project, or study session.</p>
        <button class="btn btn-primary" type="button" id="emptyNewTaskBtn">+ Create Task</button>
      </div>
    `;
    $("#emptyNewTaskBtn")?.addEventListener("click", () => openTaskModal());
    return;
  }

  container.innerHTML = state.tasks
    .map((t) => {
      const done = t.status === "Completed";
      const dueBadge = t.is_overdue
        ? `<span class="chip chip-overdue">${esc(formatDueRelative(t))}</span>`
        : t.is_due_today
        ? `<span class="chip chip-today">${esc(formatDueRelative(t))}</span>`
        : "";
      return `
        <article class="task-card ${done ? "is-completed" : ""}" data-category="${esc(t.category)}">
          <div class="task-main">
            <button class="check-btn ${done ? "checked" : ""}" type="button" data-action="toggle-complete" data-id="${t.id}"
              title="${done ? "Mark as Pending" : "Mark as Completed"}" aria-label="${done ? "Mark as Pending" : "Mark as Completed"}">
              ${done ? `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M5 12l4.5 4.5L19 7"/></svg>` : ""}
            </button>
            <div class="task-body">
              <div class="task-title-row">
                <h3 class="task-title">${esc(t.title)}</h3>
                <span class="chip ${priorityChipClass(t.priority)}">${esc(t.priority)}</span>
                ${dueBadge}
              </div>
              ${t.description ? `<p class="task-desc">${esc(t.description)}</p>` : ""}
              <div class="task-meta-row">
                <span class="meta-pill">${esc(t.category)}</span>
                ${t.course ? `<span class="meta-pill">${esc(t.course)}</span>` : ""}
                <span class="meta-pill">Due ${esc(formatDatePretty(t.due_date))} · ${esc(t.due_time)}</span>
                <span class="meta-pill">${formatDuration(t.estimated_minutes)}</span>
                ${t.reminder_enabled && !done ? `<span class="meta-pill">Reminder on</span>` : ""}
              </div>
            </div>
          </div>

          <div class="task-actions">
            <select class="status-select" data-action="change-status" data-id="${t.id}" aria-label="Change status for ${esc(t.title)}">
              ${STATUSES.map(
                (s) => `<option value="${s}" ${t.status === s ? "selected" : ""}>${s}</option>`
              ).join("")}
            </select>
            <button class="icon-btn" type="button" data-action="edit" data-id="${t.id}" title="Edit task" aria-label="Edit ${esc(t.title)}">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            </button>
            <button class="icon-btn" type="button" data-action="delete" data-id="${t.id}" title="Delete task" aria-label="Delete ${esc(t.title)}">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

function renderBoardView() {
  const buckets = { Pending: [], "In Progress": [], Completed: [] };
  state.tasks.forEach((t) => {
    if (buckets[t.status]) buckets[t.status].push(t);
  });

  const renderCards = (items, colStatus) => {
    if (!items.length) {
      return `<div class="day-empty">Drop a task here</div>`;
    }
    return items
      .map((t) => {
        const idx = STATUSES.indexOf(colStatus);
        const prevStatus = idx > 0 ? STATUSES[idx - 1] : null;
        const nextStatus = idx < STATUSES.length - 1 ? STATUSES[idx + 1] : null;
        return `
          <div class="board-card" draggable="true" data-task-id="${t.id}">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
              <span class="board-card-title">${esc(t.title)}</span>
              <span class="chip ${priorityChipClass(t.priority)}">${esc(t.priority)}</span>
            </div>
            <div class="board-card-meta">
              <span>${esc(t.category)}</span>
              ${t.course ? `<span>· ${esc(t.course)}</span>` : ""}
            </div>
            <div class="board-card-meta">
              <span>Due ${esc(formatDatePretty(t.due_date))} ${esc(t.due_time)}</span>
              ${t.is_overdue ? `<span class="chip chip-overdue">Overdue</span>` : ""}
            </div>
            <div class="board-card-footer">
              <div class="board-move-btns">
                ${prevStatus ? `<button class="btn btn-sm btn-ghost" type="button" data-action="move-status" data-id="${t.id}" data-status="${prevStatus}" title="Move to ${prevStatus}">←</button>` : ""}
                ${nextStatus ? `<button class="btn btn-sm btn-ghost" type="button" data-action="move-status" data-id="${t.id}" data-status="${nextStatus}" title="Move to ${nextStatus}">→</button>` : ""}
              </div>
              <div>
                <button class="icon-btn btn-xs" type="button" data-action="edit" data-id="${t.id}" title="Edit task">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                </button>
              </div>
            </div>
          </div>`;
      })
      .join("");
  };

  $("#boardCountPending").textContent = buckets.Pending.length;
  $("#boardCountProgress").textContent = buckets["In Progress"].length;
  $("#boardCountCompleted").textContent = buckets.Completed.length;

  $("#boardPending").innerHTML = renderCards(buckets.Pending, "Pending");
  $("#boardProgress").innerHTML = renderCards(buckets["In Progress"], "In Progress");
  $("#boardCompleted").innerHTML = renderCards(buckets.Completed, "Completed");

  bindBoardDragAndDrop();
}

function bindBoardDragAndDrop() {
  $$(".board-card").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      card.classList.add("dragging");
      e.dataTransfer.setData("text/plain", card.dataset.taskId);
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
  });

  $$(".board-col").forEach((col) => {
    col.ondragover = (e) => {
      e.preventDefault();
      col.classList.add("drag-over");
    };
    col.ondragleave = () => col.classList.remove("drag-over");
    col.ondrop = async (e) => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const id = Number(e.dataTransfer.getData("text/plain"));
      const targetStatus = col.dataset.status;
      const existing = state.tasks.find((t) => t.id === id);
      if (existing && existing.status !== targetStatus) {
        await updateTaskStatus(id, targetStatus);
      }
    };
  });
}

function renderScheduleView() {
  const today = todayStr(0);
  const startLabel = formatDatePretty(todayStr(state.scheduleOffsetDays));
  const endLabel = formatDatePretty(todayStr(state.scheduleOffsetDays + 6));
  $("#scheduleSubtitle").textContent = `Showing ${startLabel} – ${endLabel}`;

  const days = [];
  for (let i = 0; i < 7; i++) {
    const offset = state.scheduleOffsetDays + i;
    const dateKey = todayStr(offset);
    const [y, m, d] = dateKey.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const items = state.tasks
      .filter((t) => t.due_date === dateKey)
      .sort((a, b) => a.due_time.localeCompare(b.due_time));
    const totalMins = items
      .filter((t) => t.status !== "Completed")
      .reduce((sum, t) => sum + Number(t.estimated_minutes || 0), 0);

    days.push(`
      <div class="day-col ${dateKey === today ? "is-today" : ""}">
        <div class="day-header">
          <div>
            <div class="day-name">${dt.toLocaleDateString(undefined, { weekday: "short" })}</div>
            <div class="day-date">${formatDatePretty(dateKey)}</div>
          </div>
          <span class="day-load">${totalMins ? formatDuration(totalMins) : "Free"}</span>
        </div>
        <div class="day-tasks">
          ${
            items.length
              ? items
                  .map(
                    (t) => `
                  <button type="button" class="day-task-pill ${t.status === "Completed" ? "is-done" : ""}"
                    data-category="${esc(t.category)}" data-action="edit" data-id="${t.id}">
                    <span class="day-task-time">${esc(t.due_time)} · ${esc(t.priority)}</span>
                    <span class="day-task-title">${esc(t.title)}</span>
                  </button>`
                  )
                  .join("")
              : `<div class="day-empty">No deadlines</div>`
          }
        </div>
        <button class="btn btn-sm btn-ghost" type="button" data-add-date="${dateKey}">+ Add</button>
      </div>
    `);
  }

  $("#scheduleGrid").innerHTML = days.join("");
  $$("[data-add-date]").forEach((btn) =>
    btn.addEventListener("click", () => openTaskModal(null, btn.dataset.addDate))
  );
}

function renderRemindersView() {
  if (!state.reminders) return;
  const snoozes = getActiveSnoozes();
  const snoozeCount = Object.keys(snoozes).length;
  $("#clearSnoozesBtn").hidden = snoozeCount === 0;

  const notifyBtn = $("#browserNotifyBtn");
  if (!supportsDesktopNotifications()) {
    notifyBtn.textContent = "Desktop Alerts Unavailable";
    notifyBtn.disabled = true;
  } else if (Notification.permission === "granted") {
    notifyBtn.textContent = "Desktop Alerts On";
  } else {
    notifyBtn.textContent = "Enable Desktop Alerts";
  }

  const groups = [
    {
      title: "Overdue",
      badgeClass: "chip-overdue",
      items: filterVisibleAlerts(state.reminders.overdue || []),
      empty: "No overdue tasks. Great job!",
    },
    {
      title: "Due Today",
      badgeClass: "chip-today",
      items: filterVisibleAlerts(state.reminders.due_today || []),
      empty: "Nothing else due today.",
    },
    {
      title: `Due Soon (${state.reminderWindow}h)`,
      badgeClass: "chip-soon",
      items: filterVisibleAlerts(state.reminders.due_soon || []),
      empty: "No deadlines inside this window.",
    },
  ];

  $("#remindersContainer").innerHTML = groups
    .map(
      (g) => `
      <div class="card">
        <div class="reminder-group-header">
          <h3>${esc(g.title)}</h3>
          <span class="chip ${g.items.length ? g.badgeClass : "chip-pending"}">${g.items.length}</span>
        </div>
        ${
          g.items.length
            ? g.items
                .map(
                  (t) => `
                <div class="reminder-card">
                  <div>
                    <div class="reminder-card-title">${esc(t.title)}</div>
                    <div class="reminder-card-meta">${esc(t.course || t.category)} · Due ${esc(formatDatePretty(t.due_date))} at ${esc(t.due_time)} (${esc(formatDueRelative(t))})</div>
                  </div>
                  <div class="reminder-card-actions">
                    <button class="btn btn-sm btn-primary" type="button" data-action="complete-reminder" data-id="${t.id}">Mark Done</button>
                    <button class="btn btn-sm btn-outline" type="button" data-action="snooze" data-id="${t.id}" data-hours="2">Snooze 2h</button>
                    <button class="btn btn-sm btn-ghost" type="button" data-action="edit" data-id="${t.id}">Edit</button>
                  </div>
                </div>`
                )
                .join("")
            : `<p class="card-subtitle">${esc(g.empty)}</p>`
        }
      </div>`
    )
    .join("");
}

/* ==========================================================================
   Task Modal & CRUD Actions
   ========================================================================== */

function clearFormErrors() {
  $$(".field-error").forEach((el) => (el.textContent = ""));
  $$("#taskForm .has-error").forEach((el) => el.classList.remove("has-error"));
}

function showFieldErrors(errors = {}) {
  Object.entries(errors).forEach(([field, message]) => {
    const errEl = document.querySelector(`[data-error-for="${field}"]`);
    if (errEl) errEl.textContent = message;
    const input = document.querySelector(`#taskForm [name="${field}"]`);
    if (input) input.classList.add("has-error");
  });
}

function openTaskModal(task = null, presetDate = null) {
  clearFormErrors();
  const isEdit = Boolean(task);
  $("#taskModalTitle").textContent = isEdit ? "Edit Task" : "New Task";
  $("#saveTaskBtn").textContent = isEdit ? "Update Task" : "Save Task";

  $("#taskIdInput").value = isEdit ? task.id : "";
  $("#taskTitleInput").value = isEdit ? task.title : "";
  $("#taskCategoryInput").value = isEdit
    ? task.category
    : state.filters.category || "Assignment";
  $("#taskCourseInput").value = isEdit ? task.course : "";
  $("#taskPriorityInput").value = isEdit ? task.priority : "Medium";
  $("#taskStatusInput").value = isEdit ? task.status : "Pending";
  $("#taskDueDateInput").value = isEdit ? task.due_date : presetDate || todayStr(1);
  $("#taskDueTimeInput").value = isEdit ? task.due_time : "23:59";
  $("#taskMinutesInput").value = isEdit ? task.estimated_minutes : 60;
  $("#taskDescInput").value = isEdit ? task.description : "";
  $("#taskReminderEnabledInput").checked = isEdit ? Boolean(task.reminder_enabled) : true;
  $("#taskReminderBeforeInput").value = isEdit
    ? String(task.reminder_minutes_before)
    : "1440";
  $("#taskReminderBeforeInput").disabled = !$("#taskReminderEnabledInput").checked;

  $("#taskModalOverlay").hidden = false;
  setTimeout(() => $("#taskTitleInput").focus(), 40);
}

function closeTaskModal() {
  $("#taskModalOverlay").hidden = true;
}

async function handleTaskSubmit(e) {
  e.preventDefault();
  clearFormErrors();

  const payload = {
    title: $("#taskTitleInput").value.trim(),
    category: $("#taskCategoryInput").value,
    course: $("#taskCourseInput").value.trim(),
    priority: $("#taskPriorityInput").value,
    status: $("#taskStatusInput").value,
    due_date: $("#taskDueDateInput").value,
    due_time: $("#taskDueTimeInput").value || "23:59",
    estimated_minutes: Number($("#taskMinutesInput").value) || 60,
    description: $("#taskDescInput").value.trim(),
    reminder_enabled: $("#taskReminderEnabledInput").checked,
    reminder_minutes_before: Number($("#taskReminderBeforeInput").value) || 1440,
  };

  // Lightweight client-side validation before sending
  const localErrors = {};
  if (!payload.title || payload.title.length < 2) {
    localErrors.title = "Please enter a task title (at least 2 characters).";
  }
  if (!payload.due_date) {
    localErrors.due_date = "Please choose a deadline date.";
  }
  if (Object.keys(localErrors).length) {
    showFieldErrors(localErrors);
    return;
  }

  const editId = $("#taskIdInput").value;
  const saveBtn = $("#saveTaskBtn");
  saveBtn.disabled = true;

  try {
    if (editId) {
      await api.updateTask(Number(editId), payload, false);
      toast("Task updated and saved.", "success");
    } else {
      await api.createTask(payload);
      toast("Task added to your schedule.", "success");
    }
    closeTaskModal();
    await refreshAll();
  } catch (err) {
    if (err instanceof ApiError && Object.keys(err.fieldErrors).length) {
      showFieldErrors(err.fieldErrors);
    }
    toast(err.message || "Could not save task.", "error");
  } finally {
    saveBtn.disabled = false;
  }
}

async function updateTaskStatus(taskId, newStatus) {
  try {
    await api.updateTask(taskId, { status: newStatus }, true);
    toast(`Status updated to ${newStatus}.`, "success");
    await refreshAll();
  } catch (err) {
    toast(err.message || "Failed to update status.", "error");
  }
}

function openDeleteModal(task) {
  state.deletingTaskId = task.id;
  $("#deleteTaskName").textContent = `"${task.title}"`;
  $("#deleteModalOverlay").hidden = false;
}

function closeDeleteModal() {
  state.deletingTaskId = null;
  $("#deleteModalOverlay").hidden = true;
}

async function confirmDelete() {
  if (!state.deletingTaskId) return;
  try {
    await api.deleteTask(state.deletingTaskId);
    toast("Task deleted.", "success");
    closeDeleteModal();
    await refreshAll();
  } catch (err) {
    toast(err.message || "Failed to delete task.", "error");
  }
}

function exportCsv() {
  if (!state.tasks.length) {
    toast("No tasks to export.", "warning");
    return;
  }
  const headers = [
    "ID",
    "Title",
    "Category",
    "Course",
    "Priority",
    "Status",
    "Due Date",
    "Due Time",
    "Estimated Minutes",
    "Description",
  ];
  const csvCell = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
  const rows = state.tasks.map((t) =>
    [
      t.id,
      t.title,
      t.category,
      t.course,
      t.priority,
      t.status,
      t.due_date,
      t.due_time,
      t.estimated_minutes,
      t.description,
    ]
      .map(csvCell)
      .join(",")
  );
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `student-tasks-${todayStr(0)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
  toast("Tasks exported as CSV.", "success");
}

function findTaskById(id) {
  return (
    state.tasks.find((t) => t.id === id) ||
    state.dashboard?.upcoming_tasks?.find((t) => t.id === id) ||
    state.reminders?.overdue?.find((t) => t.id === id) ||
    state.reminders?.due_today?.find((t) => t.id === id) ||
    state.reminders?.due_soon?.find((t) => t.id === id) ||
    null
  );
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */

let searchTimer = null;
function scheduleSearch(value) {
  state.filters.search = value;
  $("#globalSearchInput").value = value;
  $("#taskSearchInput").value = value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    refreshTasksOnly();
  }, 220);
}

function bindEvents() {
  // Navigation
  $$(".nav-item").forEach((btn) =>
    btn.addEventListener("click", () => switchView(btn.dataset.view))
  );
  $$("[data-goto]").forEach((btn) =>
    btn.addEventListener("click", () => switchView(btn.dataset.goto))
  );
  $$(".category-link").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.filters.category = btn.dataset.quickCategory;
      $("#filterCategory").value = state.filters.category;
      switchView("tasks");
      refreshTasksOnly();
    })
  );

  // Mobile sidebar
  $("#openSidebarBtn").addEventListener("click", () => setMobileSidebar(true));
  $("#closeSidebarBtn").addEventListener("click", () => setMobileSidebar(false));
  $("#sidebarBackdrop").addEventListener("click", () => setMobileSidebar(false));

  // Header controls
  $("#themeToggleBtn").addEventListener("click", toggleTheme);
  $("#notifyBtn").addEventListener("click", () => switchView("reminders"));
  $("#bannerViewRemindersBtn").addEventListener("click", () => switchView("reminders"));
  $("#bannerDismissBtn").addEventListener("click", () => {
    state.bannerDismissed = true;
    $("#reminderBanner").hidden = true;
  });
  $("#retryBtn").addEventListener("click", refreshAll);

  // New task buttons
  $("#sidebarNewTaskBtn").addEventListener("click", () => openTaskModal());
  $("#topbarNewTaskBtn").addEventListener("click", () => openTaskModal());

  // Global search jumps cleanly to tasks view
  $("#globalSearchInput").addEventListener("input", (e) => {
    if (state.view !== "tasks" && state.view !== "board") {
      switchView("tasks");
    }
    scheduleSearch(e.target.value);
  });

  // Task view filters
  $("#taskSearchInput").addEventListener("input", (e) => scheduleSearch(e.target.value));
  $("#filterCategory").addEventListener("change", (e) => {
    state.filters.category = e.target.value;
    refreshTasksOnly();
  });
  $("#filterStatus").addEventListener("change", (e) => {
    state.filters.status = e.target.value;
    refreshTasksOnly();
  });
  $("#filterPriority").addEventListener("change", (e) => {
    state.filters.priority = e.target.value;
    refreshTasksOnly();
  });
  $("#filterCourse").addEventListener("change", (e) => {
    state.filters.course = e.target.value;
    refreshTasksOnly();
  });
  $("#sortTasks").addEventListener("change", (e) => {
    state.filters.sort = e.target.value;
    refreshTasksOnly();
  });
  $$(".filter-chip").forEach((chip) =>
    chip.addEventListener("click", () => {
      $$(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.filters.due = chip.dataset.due;
      refreshTasksOnly();
    })
  );
  $("#clearFiltersBtn").addEventListener("click", () => {
    state.filters = {
      search: "",
      category: "",
      status: "",
      priority: "",
      course: "",
      due: "",
      sort: "due_date",
    };
    $("#globalSearchInput").value = "";
    $("#taskSearchInput").value = "";
    $("#filterCategory").value = "";
    $("#filterStatus").value = "";
    $("#filterPriority").value = "";
    $("#filterCourse").value = "";
    $("#sortTasks").value = "due_date";
    $$(".filter-chip").forEach((c) => c.classList.toggle("active", c.dataset.due === ""));
    refreshTasksOnly();
  });
  $("#exportCsvBtn").addEventListener("click", exportCsv);

  // Schedule pagination
  $("#schedulePrevBtn").addEventListener("click", () => {
    state.scheduleOffsetDays -= 7;
    renderScheduleView();
  });
  $("#scheduleTodayBtn").addEventListener("click", () => {
    state.scheduleOffsetDays = 0;
    renderScheduleView();
  });
  $("#scheduleNextBtn").addEventListener("click", () => {
    state.scheduleOffsetDays += 7;
    renderScheduleView();
  });

  // Reminder controls
  $("#reminderWindowSelect").addEventListener("change", async (e) => {
    state.reminderWindow = Number(e.target.value) || 48;
    await refreshAll();
  });
  $("#browserNotifyBtn").addEventListener("click", async () => {
    const result = await requestDesktopPermission();
    if (result === "granted") {
      toast("Desktop deadline notifications enabled.", "success");
      dispatchDesktopNotifications(state.reminders?.triggered || []);
    } else if (result === "unsupported") {
      toast("Desktop notifications are not supported in this browser.", "warning");
    } else {
      toast("Notification permission was blocked by the browser.", "warning");
    }
    renderRemindersView();
  });
  $("#clearSnoozesBtn").addEventListener("click", () => {
    clearAllSnoozes();
    updateNavBadgesAndBanner();
    renderRemindersView();
    toast("Snoozed reminders restored.", "success");
  });

  // Task modal
  $("#closeTaskModalBtn").addEventListener("click", closeTaskModal);
  $("#cancelTaskModalBtn").addEventListener("click", closeTaskModal);
  $("#taskModalOverlay").addEventListener("click", (e) => {
    if (e.target === $("#taskModalOverlay")) closeTaskModal();
  });
  $("#taskReminderEnabledInput").addEventListener("change", (e) => {
    $("#taskReminderBeforeInput").disabled = !e.target.checked;
  });
  $("#taskForm").addEventListener("submit", handleTaskSubmit);

  // Delete modal
  $("#closeDeleteModalBtn").addEventListener("click", closeDeleteModal);
  $("#cancelDeleteBtn").addEventListener("click", closeDeleteModal);
  $("#confirmDeleteBtn").addEventListener("click", confirmDelete);
  $("#deleteModalOverlay").addEventListener("click", (e) => {
    if (e.target === $("#deleteModalOverlay")) closeDeleteModal();
  });

  // Event delegation for task actions across all views
  document.addEventListener("click", (e) => {
    const actionBtn = e.target.closest("[data-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.action;
    const id = Number(actionBtn.dataset.id);
    if (!id) return;
    const task = findTaskById(id);

    if (action === "edit" && task) {
      openTaskModal(task);
    } else if (action === "delete" && task) {
      openDeleteModal(task);
    } else if (action === "toggle-complete" && task) {
      const next = task.status === "Completed" ? "Pending" : "Completed";
      updateTaskStatus(id, next);
    } else if (action === "complete-reminder") {
      updateTaskStatus(id, "Completed");
    } else if (action === "move-status") {
      updateTaskStatus(id, actionBtn.dataset.status);
    } else if (action === "snooze") {
      const hrs = Number(actionBtn.dataset.hours) || 2;
      snoozeTask(id, hrs);
      toast(`Reminder snoozed for ${hrs} hours.`, "default");
      updateNavBadgesAndBanner();
      renderRemindersView();
    }
  });

  document.addEventListener("change", (e) => {
    const select = e.target.closest('[data-action="change-status"]');
    if (!select) return;
    updateTaskStatus(Number(select.dataset.id), select.value);
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (e.key === "Escape") {
      closeTaskModal();
      closeDeleteModal();
      setMobileSidebar(false);
      return;
    }
    if (typing) return;
    if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      openTaskModal();
    } else if (e.key === "/") {
      e.preventDefault();
      if (state.view === "tasks") $("#taskSearchInput").focus();
      else {
        switchView("tasks");
        setTimeout(() => $("#taskSearchInput").focus(), 40);
      }
    }
  });
}

// Bootstrap
initTheme();
bindEvents();
refreshAll();

// Periodically refresh deadline urgency & reminders every 60 seconds
setInterval(() => {
  if (document.visibilityState === "visible") {
    refreshAll();
  }
}, 60000);
