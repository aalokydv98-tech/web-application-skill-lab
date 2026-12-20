/**
 * Zero-dependency SVG and CSS chart renderers for the Dashboard.
 */

const CATEGORY_COLORS = {
  Assignment: "#4f46e5",
  Homework: "#0284c7",
  Project: "#7c3aed",
  "Study Schedule": "#059669",
};

const PRIORITY_COLORS = {
  High: "#dc2626",
  Medium: "#d97706",
  Low: "#16a34a",
};

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderStatusDonut(container, byStatus, completionRate) {
  const pending = byStatus["Pending"] || 0;
  const inProgress = byStatus["In Progress"] || 0;
  const completed = byStatus["Completed"] || 0;
  const total = pending + inProgress + completed;

  const size = 156;
  const stroke = 18;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const segments = [
    { label: "Completed", value: completed, color: "#16a34a" },
    { label: "In Progress", value: inProgress, color: "#0284c7" },
    { label: "Pending", value: pending, color: "#94a3b8" },
  ];

  let offset = 0;
  const circles = total === 0
    ? `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--surface-alt)" stroke-width="${stroke}" />`
    : segments
        .filter((s) => s.value > 0)
        .map((s) => {
          const length = (s.value / total) * circumference;
          const dash = `${length} ${circumference - length}`;
          const el = `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none"
            stroke="${s.color}" stroke-width="${stroke}" stroke-dasharray="${dash}"
            stroke-dashoffset="${-offset}" transform="rotate(-90 ${size / 2} ${size / 2})" />`;
          offset += length;
          return el;
        })
        .join("");

  const legend = segments
    .map(
      (s) => `
      <div class="legend-row">
        <div class="legend-left">
          <span class="legend-dot" style="background:${s.color}"></span>
          <span>${s.label}</span>
        </div>
        <strong>${s.value}</strong>
      </div>`
    )
    .join("");

  container.innerHTML = `
    <div class="donut-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Task status distribution">
        <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--surface-alt)" stroke-width="${stroke}" />
        ${circles}
        <text x="50%" y="48%" text-anchor="middle" dominant-baseline="middle" fill="var(--text)" font-size="24" font-weight="800">${completionRate}%</text>
        <text x="50%" y="63%" text-anchor="middle" dominant-baseline="middle" fill="var(--text-muted)" font-size="11" font-weight="600">Complete</text>
      </svg>
      <div class="donut-legend">${legend}</div>
    </div>
  `;
}

export function renderWorkloadChart(container, days) {
  const maxVal = Math.max(1, ...days.map((d) => d.total));
  const width = 420;
  const height = 185;
  const chartBottom = 142;
  const maxBarH = 104;
  const slotW = width / days.length;
  const barW = 28;

  const bars = days
    .map((d, idx) => {
      const x = idx * slotW + (slotW - barW) / 2;
      const totalH = d.total > 0 ? Math.max(10, (d.total / maxVal) * maxBarH) : 0;
      const doneH = d.total > 0 ? (d.completed / d.total) * totalH : 0;
      const activeH = totalH - doneH;
      const yActive = chartBottom - totalH;
      const yDone = chartBottom - doneH;
      const labelColor = idx === 0 ? "var(--primary-text)" : "var(--text-muted)";

      return `
        <g>
          <rect x="${x}" y="${chartBottom - maxBarH}" width="${barW}" height="${maxBarH}" rx="7" fill="var(--surface-alt)" />
          ${activeH > 0 ? `<rect x="${x}" y="${yActive}" width="${barW}" height="${activeH}" rx="7" fill="#4f46e5" />` : ""}
          ${doneH > 0 ? `<rect x="${x}" y="${yDone}" width="${barW}" height="${doneH}" rx="6" fill="#16a34a" />` : ""}
          <text x="${x + barW / 2}" y="${chartBottom - totalH - 8}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--text-secondary)">${d.total || ""}</text>
          <text x="${x + barW / 2}" y="${chartBottom + 18}" text-anchor="middle" font-size="11" font-weight="700" fill="${labelColor}">${escapeHtml(d.label)}</text>
          <text x="${x + barW / 2}" y="${chartBottom + 33}" text-anchor="middle" font-size="10" fill="var(--text-muted)">${escapeHtml(d.day_num)}</text>
        </g>
      `;
    })
    .join("");

  container.innerHTML = `
    <svg width="100%" viewBox="0 0 ${width} ${height}" role="img" aria-label="Next 7 days task workload">
      ${bars}
    </svg>
    <div style="display:flex;gap:14px;justify-content:center;font-size:0.78rem;color:var(--text-muted);margin-top:2px;">
      <span><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:#4f46e5;margin-right:5px;"></span>Active</span>
      <span><span style="display:inline-block;width:9px;height:9px;border-radius:3px;background:#16a34a;margin-right:5px;"></span>Completed</span>
    </div>
  `;
}

export function renderCategoryBars(container, categories) {
  const maxTotal = Math.max(1, ...categories.map((c) => c.total));
  container.innerHTML = `<div class="bar-chart-list">${categories
    .map((c) => {
      const pct = Math.round((c.total / maxTotal) * 100);
      const donePct = c.total > 0 ? Math.round((c.completed / c.total) * 100) : 0;
      const color = CATEGORY_COLORS[c.name] || "#4f46e5";
      return `
        <div>
          <div class="bar-row-head">
            <strong>${escapeHtml(c.name)}</strong>
            <span>${c.completed}/${c.total} done (${donePct}%)</span>
          </div>
          <div class="bar-track" title="${escapeHtml(c.name)}: ${c.total} tasks">
            <div class="bar-fill" style="width:${pct}%;background:${color};"></div>
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
}

export function renderPriorityBars(container, byPriority) {
  const entries = ["High", "Medium", "Low"].map((name) => ({
    name,
    value: byPriority[name] || 0,
  }));
  const total = Math.max(1, entries.reduce((sum, e) => sum + e.value, 0));

  container.innerHTML = `<div class="bar-chart-list">${entries
    .map((e) => {
      const pct = Math.round((e.value / total) * 100);
      return `
        <div>
          <div class="bar-row-head">
            <strong>${e.name} Priority</strong>
            <span>${e.value} task${e.value === 1 ? "" : "s"} (${pct}%)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%;background:${PRIORITY_COLORS[e.name]};"></div>
          </div>
        </div>
      `;
    })
    .join("")}</div>`;
}
