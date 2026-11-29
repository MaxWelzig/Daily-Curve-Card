/**
 * Daily Curve Card
 * A modern, Bubble-Card-friendly 24-hour curve editor for Home Assistant.
 * Supports multiple weekday schedules, each stored as a 24-number JSON array
 * (hours 00-23) in its own input_text helper.
 */

const CARD_VERSION = "1.0.0";
const DEFAULT_CHART_HEIGHT = 220;
const PREVIEW_EVENT = "daily-curve-card-preview-day";
const DEFAULT_CURVE_VALUES = [
  17.5, 17.5, 17.5, 17.5, 18.5, 23,
  25, 25, 21.5, 18.5, 17.5, 17.5,
  17.5, 17.5, 18.5, 20.5, 23.5, 25,
  25.5, 25.5, 24.5, 20.5, 17.5, 17.5,
];

const WEEKDAYS = [
  { key: "mon", short: "Mon", full: "Monday" },
  { key: "tue", short: "Tue", full: "Tuesday" },
  { key: "wed", short: "Wed", full: "Wednesday" },
  { key: "thu", short: "Thu", full: "Thursday" },
  { key: "fri", short: "Fri", full: "Friday" },
  { key: "sat", short: "Sat", full: "Saturday" },
  { key: "sun", short: "Sun", full: "Sunday" },
];

const WEEKDAY_KEYS = WEEKDAYS.map((d) => d.key);
const WEEKDAY_SET = new Set(WEEKDAY_KEYS);
const WEEKDAY_BY_KEY = Object.fromEntries(WEEKDAYS.map((d) => [d.key, d]));
const JS_DAY_TO_KEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const DEFAULT_OPTIONS = {
  title: "",
  min: 15,
  max: 30,
  step: 0.5,
  unit: "°C",
  accent_color: "",
  show_gradient: true,
  highlight_current_hour: true,
  show_current_value: true,
  show_y_axis: true,
};

// Ephemeral bridge between the card editor and HA's right-side preview card
const activeEditorPreview = {
  editorId: null,
  day: null,
  schedulesKey: null,
};

const HA_COLOR_NAMES = new Set([
  "primary",
  "accent",
  "red",
  "pink",
  "purple",
  "deep-purple",
  "indigo",
  "blue",
  "light-blue",
  "cyan",
  "teal",
  "green",
  "light-green",
  "lime",
  "yellow",
  "amber",
  "orange",
  "deep-orange",
  "brown",
  "grey",
  "blue-grey",
]);

const TITLE_FORM_SCHEMA = [{ name: "title", selector: { text: {} } }];

const SCHEDULE_ENTITY_SCHEMA = [
  { name: "entity", selector: { entity: { domain: "input_text" } } },
];

const SETTINGS_FORM_SCHEMA = [
  {
    type: "grid",
    name: "",
    schema: [
      {
        name: "min",
        selector: { number: { min: 0, max: 99, step: 0.5, mode: "box" } },
      },
      {
        name: "max",
        selector: { number: { min: 1, max: 99.9, step: 0.5, mode: "box" } },
      },
      {
        name: "step",
        selector: { number: { min: 0.1, max: 10, step: 0.1, mode: "box" } },
      },
      { name: "unit", selector: { text: {} } },
    ],
  },
  { name: "accent_color", selector: { text: {} } },
  { name: "show_gradient", selector: { boolean: {} } },
  { name: "highlight_current_hour", selector: { boolean: {} } },
  { name: "show_current_value", selector: { boolean: {} } },
  { name: "show_y_axis", selector: { boolean: {} } },
];

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function shallowEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  if (keysA.length !== Object.keys(b).length) return false;
  return keysA.every((k) => a[k] === b[k]);
}

function sortWeekdays(days) {
  return days.sort((a, b) => WEEKDAY_KEYS.indexOf(a) - WEEKDAY_KEYS.indexOf(b));
}

function getStepDecimals(step) {
  const s = String(step);
  return s.includes(".") ? Math.min(3, s.split(".")[1].length) : 0;
}

function resolveColor(color) {
  if (!color || typeof color !== "string") return "";
  const trimmed = color.trim();
  if (!trimmed) return "";
  return HA_COLOR_NAMES.has(trimmed.toLowerCase())
    ? `var(--${trimmed.toLowerCase()}-color)`
    : trimmed;
}

function isInsidePreview(el) {
  let node = el;
  while (node) {
    const tag = node.tagName?.toUpperCase();
    if (tag === "HUI-CARD-PREVIEW" || tag === "HUI-DIALOG-EDIT-CARD") {
      return true;
    }
    node = node.parentNode || node.host || null;
  }
  return false;
}

function getHaClock(hass, cache) {
  const now = new Date();
  const tz = hass?.config?.time_zone || null;

  if (tz) {
    try {
      if (tz !== cache.tz || !cache.formatter) {
        cache.formatter = new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          hour: "numeric",
          hourCycle: "h23",
          weekday: "short",
        });
        cache.tz = tz;
      }
      const parts = cache.formatter.formatToParts(now);
      const hourPart = parts.find((p) => p.type === "hour");
      const dayPart = parts.find((p) => p.type === "weekday");

      const parsedHour = hourPart ? Number.parseInt(hourPart.value, 10) : NaN;
      const parsedDay = dayPart ? dayPart.value.toLowerCase().slice(0, 3) : "";

      return {
        hour: Number.isFinite(parsedHour) ? parsedHour % 24 : now.getHours(),
        day: WEEKDAY_SET.has(parsedDay)
          ? parsedDay
          : JS_DAY_TO_KEY[now.getDay()],
      };
    } catch (_err) {
      cache.formatter = null;
      cache.tz = tz;
    }
  } else {
    cache.tz = null;
    cache.formatter = null;
  }

  return {
    hour: now.getHours(),
    day: JS_DAY_TO_KEY[now.getDay()],
  };
}

function normalizeSchedules(rawSchedules) {
  if (!Array.isArray(rawSchedules) || rawSchedules.length === 0) {
    return [{ entity: "", days: [...WEEKDAY_KEYS] }];
  }

  const claimedDays = new Set();
  return rawSchedules.map((entry) => {
    const entity =
      entry && typeof entry.entity === "string" ? entry.entity.trim() : "";
    const days = [];
    if (Array.isArray(entry?.days)) {
      for (const rawDay of entry.days) {
        const key = String(rawDay || "").toLowerCase().slice(0, 3);
        if (WEEKDAY_SET.has(key) && !claimedDays.has(key)) {
          claimedDays.add(key);
          days.push(key);
        }
      }
    }
    return { entity, days: sortWeekdays(days) };
  });
}

function formatDaysSummary(days) {
  if (!days || days.length === 0) return "No days assigned";
  if (days.length === 7) return "Every day";

  const idxs = days
    .map((k) => WEEKDAY_KEYS.indexOf(k))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b);

  // Group contiguous runs (e.g. Mon-Fri, Sat-Sun)
  const runs = [];
  let start = idxs[0];
  let end = idxs[0];
  for (let i = 1; i < idxs.length; i++) {
    if (idxs[i] === end + 1) {
      end = idxs[i];
    } else {
      runs.push([start, end]);
      start = idxs[i];
      end = idxs[i];
    }
  }
  runs.push([start, end]);

  return runs
    .map(([s, e]) => {
      if (s === e) return WEEKDAYS[s].short;
      if (e - s === 1) return `${WEEKDAYS[s].short}, ${WEEKDAYS[e].short}`;
      return `${WEEKDAYS[s].short}–${WEEKDAYS[e].short}`;
    })
    .join(", ");
}

/**
 * Fritsch-Carlson Monotone Cubic Hermite Spline.
 * Produces smooth curves without overshooting or dipping on flat plateaus.
 */
function buildMonotoneSplinePath(points) {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;

  const dx = new Array(n - 1);
  const slopes = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1].x - points[i].x;
    slopes[i] = (points[i + 1].y - points[i].y) / dx[i];
  }

  const tangents = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    tangents[i] =
      slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slopes[i]) < 1e-9) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const normSq = a * a + b * b;
      if (normSq > 9) {
        const scale = 3 / Math.sqrt(normSq);
        tangents[i] = scale * a * slopes[i];
        tangents[i + 1] = scale * b * slopes[i];
      }
    }
  }

  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    const cp1x = points[i].x + h;
    const cp1y = points[i].y + tangents[i] * h;
    const cp2x = points[i + 1].x - h;
    const cp2y = points[i + 1].y - tangents[i + 1] * h;
    path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${points[i + 1].x.toFixed(2)} ${points[i + 1].y.toFixed(2)}`;
  }

  return path;
}

/* ========================================================================== */
/* Visual Card Editor (Custom Element)                                        */
/* ========================================================================== */

class DailyCurveCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._editorId = Math.random().toString(36).slice(2, 10);
    this._hass = null;
    this._config = null;
    this._domBuilt = false;
    this._scheduleRows = [];
    this._previewDayButtons = {};
    this._previewDay = null;
    this._lastTodayKey = null;
    this._clockCache = { tz: undefined, formatter: null };
  }

  connectedCallback() {
    this._broadcastPreviewDay();
  }

  disconnectedCallback() {
    if (activeEditorPreview.editorId === this._editorId) {
      activeEditorPreview.editorId = null;
      activeEditorPreview.day = null;
      activeEditorPreview.schedulesKey = null;
      window.dispatchEvent(new CustomEvent(PREVIEW_EVENT));
    }
  }

  setConfig(config) {
    this._config = {
      type: config?.type || "custom:daily-curve-card",
      schedules: normalizeSchedules(config?.schedules),
      title: config?.title ?? DEFAULT_OPTIONS.title,
      min: config?.min !== undefined ? config.min : DEFAULT_OPTIONS.min,
      max: config?.max !== undefined ? config.max : DEFAULT_OPTIONS.max,
      step: config?.step !== undefined ? config.step : DEFAULT_OPTIONS.step,
      unit:
        config?.unit !== undefined ? String(config.unit) : DEFAULT_OPTIONS.unit,
      accent_color: config?.accent_color ?? DEFAULT_OPTIONS.accent_color,
      show_gradient: config?.show_gradient !== false,
      highlight_current_hour: config?.highlight_current_hour !== false,
      show_current_value: config?.show_current_value !== false,
      show_y_axis: config?.show_y_axis !== false,
    };

    if (!this._domBuilt) {
      this._buildDom();
    }
    this._syncUI();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._domBuilt) return;

    this._titleForm.hass = hass;
    this._settingsForm.hass = hass;
    for (const row of this._scheduleRows) {
      row.form.hass = hass;
    }

    if (this._config) {
      const todayKey = getHaClock(hass, this._clockCache).day;
      if (todayKey !== this._lastTodayKey) {
        this._syncPreview();
      }
    }
  }

  _emitConfig(nextConfig) {
    this._config = nextConfig;
    this._syncUI();
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: nextConfig },
        bubbles: true,
        composed: true,
      })
    );
  }

  _broadcastPreviewDay() {
    if (!this._config) return;
    activeEditorPreview.editorId = this._editorId;
    activeEditorPreview.day = this._previewDay;
    activeEditorPreview.schedulesKey = JSON.stringify(this._config.schedules);
    window.dispatchEvent(new CustomEvent(PREVIEW_EVENT));
  }

  _buildDom() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          color: var(--primary-text-color);
          font-family: var(--paper-font-body1_-_font-family, inherit);
        }

        .editor {
          display: flex;
          flex-direction: column;
          gap: 18px;
        }

        .section {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .section-title {
          font-size: 14px;
          font-weight: 600;
          color: var(--primary-text-color);
        }

        .section-helper {
          font-size: 12px;
          line-height: 1.4;
          color: var(--secondary-text-color);
          margin: -4px 0 2px 0;
        }

        .schedules-list {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .schedule-item {
          border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
          border-radius: 12px;
          padding: 12px;
          background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .schedule-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }

        .schedule-label {
          font-size: 13px;
          font-weight: 600;
          color: var(--primary-text-color);
        }

        .schedule-summary {
          font-size: 12px;
          font-weight: 500;
          color: var(--secondary-text-color);
          margin-left: 6px;
        }

        .remove-btn {
          appearance: none;
          border: none;
          background: transparent;
          color: var(--secondary-text-color);
          cursor: pointer;
          font-size: 18px;
          line-height: 1;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          transition: background 120ms ease, color 120ms ease;
        }

        .remove-btn:hover:not(:disabled) {
          background: color-mix(in srgb, var(--error-color, #db4437) 16%, transparent);
          color: var(--error-color, #db4437);
        }

        .remove-btn:disabled {
          opacity: 0.3;
          cursor: not-allowed;
        }

        .days-grid {
          display: grid;
          grid-template-columns: repeat(7, minmax(0, 1fr));
          gap: 5px;
        }

        .day-pill {
          position: relative;
          appearance: none;
          border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
          background: transparent;
          color: var(--primary-text-color);
          border-radius: 999px;
          padding: 6px 2px;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          text-align: center;
          transition: background 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
        }

        .day-pill:hover:not(:disabled) {
          border-color: var(--primary-color, #03a9f4);
        }

        .day-pill.active {
          background: var(--primary-color, #03a9f4);
          border-color: var(--primary-color, #03a9f4);
          color: var(--text-primary-color, #ffffff);
          font-weight: 600;
        }

        .day-pill.elsewhere {
          border-style: dashed;
          color: var(--secondary-text-color);
          opacity: 0.65;
        }

        .day-pill.today::after {
          content: "";
          position: absolute;
          bottom: 2px;
          left: 50%;
          transform: translateX(-50%);
          width: 4px;
          height: 4px;
          border-radius: 50%;
          background: var(--primary-color, #03a9f4);
        }

        .day-pill.today.active::after {
          background: var(--text-primary-color, #ffffff);
        }

        .day-pill:disabled {
          opacity: 0.32;
          cursor: not-allowed;
          background: color-mix(in srgb, var(--secondary-text-color, #888) 10%, transparent);
          border-color: transparent;
          color: var(--secondary-text-color);
        }

        .add-btn {
          appearance: none;
          align-self: flex-start;
          border: 1px dashed var(--primary-color, #03a9f4);
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
          color: var(--primary-color, #03a9f4);
          border-radius: 999px;
          padding: 7px 14px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: background 120ms ease;
        }

        .add-btn:hover {
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
        }

        .divider {
          height: 1px;
          background: var(--divider-color, rgba(127, 127, 127, 0.2));
          margin: 2px 0;
        }
      </style>

      <div class="editor">
        <div class="section">
          <ha-form class="title-form"></ha-form>
        </div>

        <div class="divider"></div>

        <div class="section">
          <div class="section-title">Schedules</div>
          <div class="section-helper">
            Create different schedules for different weekdays.
          </div>
          <div class="schedules-list"></div>
          <button type="button" class="add-btn">+ Add Schedule</button>
        </div>

        <div class="divider"></div>

        <div class="section">
          <div class="section-title">Preview</div>
          <div class="section-helper">
            Select a weekday to view or edit its curve in the preview card.
          </div>
          <div class="days-grid preview-days-grid"></div>
        </div>

        <div class="divider"></div>

        <div class="section">
          <ha-form class="settings-form"></ha-form>
        </div>
      </div>
    `;

    this._titleForm = this.shadowRoot.querySelector(".title-form");
    this._schedulesListEl = this.shadowRoot.querySelector(".schedules-list");
    this._addBtn = this.shadowRoot.querySelector(".add-btn");
    this._previewDaysGrid = this.shadowRoot.querySelector(".preview-days-grid");
    this._settingsForm = this.shadowRoot.querySelector(".settings-form");

    // 1. Title form
    this._titleForm.schema = TITLE_FORM_SCHEMA;
    this._titleForm.computeLabel = () => "Title";
    this._titleForm.addEventListener("value-changed", (ev) => {
      ev.stopPropagation();
      const nextTitle = ev.detail?.value?.title ?? "";
      if (!this._config || this._config.title === nextTitle) return;
      this._emitConfig({ ...this._config, title: nextTitle });
    });

    // 2. Schedules add button
    this._addBtn.addEventListener("click", () => {
      const schedules = [...this._config.schedules, { entity: "", days: [] }];
      this._emitConfig({ ...this._config, schedules });
    });

    // 3. Preview day buttons (controls HA's right-side preview card)
    for (const day of WEEKDAYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day-pill";
      btn.textContent = day.short;
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const todayKey = getHaClock(this._hass, this._clockCache).day;
        this._previewDay =
          day.key === todayKey || this._previewDay === day.key ? null : day.key;
        this._syncPreview();
      });
      this._previewDaysGrid.appendChild(btn);
      this._previewDayButtons[day.key] = btn;
    }

    // 4. Settings form (scale, accent_color, 4 toggles)
    this._settingsForm.schema = SETTINGS_FORM_SCHEMA;
    this._settingsForm.computeLabel = (schema) => {
      const labels = {
        min: "Minimum Value",
        max: "Maximum Value",
        step: "Step Size",
        unit: "Unit Suffix",
        accent_color: "Accent Color (optional)",
        show_gradient: "Gradient Fill Under Curve",
        highlight_current_hour: "Highlight Current Hour",
        show_current_value: "Show Current Target Badge",
        show_y_axis: "Show Right Y-Axis Scale",
      };
      return labels[schema.name] || undefined;
    };
    this._settingsForm.computeHelper = (schema) => {
      const helpers = {
        accent_color:
          "Hex (#ff9800), HA color name (amber), or leave blank for theme default.",
        show_gradient:
          "Adds a soft color gradient fading down beneath the curve line.",
        highlight_current_hour: "Indicates the current hour on the chart.",
        show_current_value:
          "Displays a top-right badge showing the target value for the current hour.",
      };
      return helpers[schema.name] || undefined;
    };
    this._settingsForm.addEventListener("value-changed", (ev) => {
      ev.stopPropagation();
      const val = ev.detail?.value;
      if (!val || !this._config) return;

      const next = {
        ...this._config,
        min: val.min,
        max: val.max,
        step: val.step,
        unit: val.unit !== undefined ? String(val.unit) : "",
        accent_color: val.accent_color ?? "",
        show_gradient: val.show_gradient !== false,
        highlight_current_hour: val.highlight_current_hour !== false,
        show_current_value: val.show_current_value !== false,
        show_y_axis: val.show_y_axis !== false,
      };
      if (shallowEqual(next, this._config)) return;
      this._emitConfig(next);
    });

    this._domBuilt = true;
  }

  _createScheduleRow(index) {
    const el = document.createElement("div");
    el.className = "schedule-item";
    el.dataset.index = String(index);

    el.innerHTML = `
      <div class="schedule-top">
        <div>
          <span class="schedule-label"></span>
          <span class="schedule-summary"></span>
        </div>
        <button type="button" class="remove-btn" title="Remove schedule" aria-label="Remove schedule">&times;</button>
      </div>
      <ha-form class="entity-form"></ha-form>
      <div class="days-grid"></div>
    `;

    const labelEl = el.querySelector(".schedule-label");
    const summaryEl = el.querySelector(".schedule-summary");
    const removeBtn = el.querySelector(".remove-btn");
    const form = el.querySelector(".entity-form");
    const daysGrid = el.querySelector(".days-grid");

    form.schema = SCHEDULE_ENTITY_SCHEMA;
    form.computeLabel = () => "Input Text Helper";
    form.computeHelper = () =>
      "Select an input text helper. Make sure its maximum length is set to 255";

    form.addEventListener("value-changed", (ev) => {
      ev.stopPropagation();
      const idx = Number(el.dataset.index);
      const nextEntity = ev.detail?.value?.entity || "";
      if (!this._config?.schedules[idx]) return;
      if (this._config.schedules[idx].entity === nextEntity) return;

      const schedules = this._config.schedules.map((s, i) =>
        i === idx ? { ...s, entity: nextEntity } : s
      );
      this._emitConfig({ ...this._config, schedules });
    });

    removeBtn.addEventListener("click", () => {
      const idx = Number(el.dataset.index);
      if (this._config.schedules.length <= 1) return;

      const schedules = this._config.schedules.filter((_, i) => i !== idx);
      this._emitConfig({ ...this._config, schedules });
    });

    const dayBtns = {};
    for (const day of WEEKDAYS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "day-pill";
      btn.textContent = day.short;

      btn.addEventListener("click", () => {
        const idx = Number(el.dataset.index);
        const currentSchedule = this._config.schedules[idx];
        if (!currentSchedule) return;

        const hasDay = currentSchedule.days.includes(day.key);
        const schedules = this._config.schedules.map((s, i) => {
          if (i === idx) {
            const nextDays = hasDay
              ? s.days.filter((d) => d !== day.key)
              : sortWeekdays([...s.days, day.key]);
            return { ...s, days: nextDays };
          }
          // Unassign from other schedules when moving the day here
          return hasDay ? s : { ...s, days: s.days.filter((d) => d !== day.key) };
        });

        this._emitConfig({ ...this._config, schedules });
      });

      daysGrid.appendChild(btn);
      dayBtns[day.key] = btn;
    }

    return { el, labelEl, summaryEl, removeBtn, form, dayBtns };
  }

  _getDayOwnerMap() {
    const dayOwner = {};
    (this._config?.schedules || []).forEach((sched, idx) => {
      for (const d of sched.days) {
        dayOwner[d] = idx;
      }
    });
    return dayOwner;
  }

  _syncPreview() {
    if (!this._domBuilt || !this._config) return;

    const dayOwner = this._getDayOwnerMap();
    const todayKey = getHaClock(this._hass, this._clockCache).day;
    this._lastTodayKey = todayKey;

    if (this._previewDay && dayOwner[this._previewDay] === undefined) {
      this._previewDay = null;
    }

    const activeDay = this._previewDay || todayKey;

    for (const day of WEEKDAYS) {
      const btn = this._previewDayButtons[day.key];
      const assigned = dayOwner[day.key] !== undefined;
      btn.disabled = !assigned;
      btn.classList.toggle("today", day.key === todayKey);
      btn.classList.toggle("active", assigned && activeDay === day.key);
      btn.title = assigned
        ? `Preview ${day.full}'s schedule`
        : `${day.full} is not assigned to any schedule`;
    }

    this._broadcastPreviewDay();
  }

  _syncUI() {
    if (!this._domBuilt || !this._config) return;

    const schedules = this._config.schedules;
    const dayOwner = this._getDayOwnerMap();

    // 1. Title form
    if (this._hass) this._titleForm.hass = this._hass;
    const titleData = { title: this._config.title };
    if (!shallowEqual(this._titleForm.data, titleData)) {
      this._titleForm.data = titleData;
    }

    // 2. Reconcile schedule row count without destroying existing ha-form nodes
    while (this._scheduleRows.length < schedules.length) {
      const row = this._createScheduleRow(this._scheduleRows.length);
      this._scheduleRows.push(row);
      this._schedulesListEl.appendChild(row.el);
    }
    while (this._scheduleRows.length > schedules.length) {
      this._scheduleRows.pop().el.remove();
    }

    schedules.forEach((sched, idx) => {
      const row = this._scheduleRows[idx];
      row.el.dataset.index = String(idx);
      row.labelEl.textContent = `Schedule ${idx + 1}`;
      row.summaryEl.textContent = `· ${formatDaysSummary(sched.days)}`;
      row.removeBtn.disabled = schedules.length <= 1;

      if (this._hass) row.form.hass = this._hass;
      const entityData = { entity: sched.entity || "" };
      if (!shallowEqual(row.form.data, entityData)) {
        row.form.data = entityData;
      }

      for (const day of WEEKDAYS) {
        const btn = row.dayBtns[day.key];
        const owner = dayOwner[day.key];
        const isMine = owner === idx;
        const isOther = owner !== undefined && owner !== idx;

        btn.classList.toggle("active", isMine);
        btn.classList.toggle("elsewhere", isOther);
        btn.title = isOther
          ? `Assigned to Schedule ${owner + 1} — click to move here`
          : day.full;
      }
    });

    // 3. Preview pills (controls HA's right-side card preview)
    this._syncPreview();

    // 4. Settings form
    if (this._hass) this._settingsForm.hass = this._hass;
    const settingsData = {
      min: this._config.min,
      max: this._config.max,
      step: this._config.step,
      unit: this._config.unit,
      accent_color: this._config.accent_color,
      show_gradient: this._config.show_gradient,
      highlight_current_hour: this._config.highlight_current_hour,
      show_current_value: this._config.show_current_value,
      show_y_axis: this._config.show_y_axis,
    };
    if (!shallowEqual(this._settingsForm.data, settingsData)) {
      this._settingsForm.data = settingsData;
    }
  }
}

/* ========================================================================== */
/* Daily Curve Card (Main Dashboard Element)                                  */
/* ========================================================================== */

class DailyCurveCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._uid = Math.random().toString(36).slice(2, 9);
    this._config = null;
    this._schedulesKey = "";
    this._hass = null;
    this._isPreview = false;

    this._values = null;
    this._isDefaultUnsaved = false;
    this._lastEntityId = undefined;
    this._lastRawState = undefined;
    this._lastSavedEntityId = null;
    this._lastSavedJson = null;
    this._lastSaveTime = 0;

    this._draggingHour = null;
    this._hoverHour = null;
    this._width = 420;
    this._measuredHeight = null;

    this._clockCache = { tz: undefined, formatter: null };
    this._lastClockCheck = 0;
    const initialClock = getHaClock(null, this._clockCache);
    this._currentHour = initialClock.hour;
    this._currentDay = initialClock.day;

    this._domBuilt = false;
    this._resizeObserver = null;
    this._clockTimer = null;

    this._onPreviewChange = () => {
      if (!this._isPreview && this.isConnected) {
        this._isPreview = isInsidePreview(this);
      }
      if (!this._isPreview || !this._config) return;
      this._syncFromHass();
      this._render();
    };
  }

  /* -------------------------------------------------------------------------- */
  /* Home Assistant Lovelace Card API                                           */
  /* -------------------------------------------------------------------------- */

  static getConfigElement() {
    return document.createElement("daily-curve-card-editor");
  }

  static getStubConfig() {
    return {
      schedules: [{ entity: "", days: [...WEEKDAY_KEYS] }],
      ...DEFAULT_OPTIONS,
    };
  }

  setConfig(config) {
    if (!config) {
      throw new Error("Invalid configuration for Daily Curve Card.");
    }

    const rawMin = Number(config.min ?? DEFAULT_OPTIONS.min);
    const rawMax = Number(config.max ?? DEFAULT_OPTIONS.max);
    const min = Number.isFinite(rawMin)
      ? Math.max(0, Math.min(99, rawMin))
      : DEFAULT_OPTIONS.min;
    const max =
      Number.isFinite(rawMax) && rawMax > min
        ? Math.min(99.9, rawMax)
        : Math.min(99.9, min + 1);

    const rawStep = Number(config.step ?? DEFAULT_OPTIONS.step);
    const step =
      Number.isFinite(rawStep) && rawStep > 0 ? rawStep : DEFAULT_OPTIONS.step;
    const schedules = normalizeSchedules(config.schedules);

    this._config = {
      schedules,
      title: config.title ?? DEFAULT_OPTIONS.title,
      min,
      max,
      step,
      decimals: getStepDecimals(step),
      unit:
        config.unit !== undefined ? String(config.unit) : DEFAULT_OPTIONS.unit,
      accent_color: resolveColor(config.accent_color),
      show_gradient: config.show_gradient !== false,
      highlight_current_hour: config.highlight_current_hour !== false,
      show_current_value: config.show_current_value !== false,
      show_y_axis: config.show_y_axis !== false,
    };
    this._schedulesKey = JSON.stringify(schedules);

    this._lastEntityId = undefined;
    this._lastRawState = undefined;

    if (!this._domBuilt) {
      this._buildDom();
    }
    this._applyThemeOverrides();
    this._syncFromHass();
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    if (!this._domBuilt) {
      this._buildDom();
    }

    const tz = hass?.config?.time_zone || null;
    const nowMs = Date.now();
    const clockChanged =
      tz !== this._clockCache.tz || nowMs - this._lastClockCheck >= 15000
        ? ((this._lastClockCheck = nowMs), this._refreshClock())
        : false;

    if (this._syncFromHass() || clockChanged) {
      this._render();
    }
  }

  getCardSize() {
    return Math.max(4, Math.ceil((DEFAULT_CHART_HEIGHT + 64) / 50));
  }

  getGridOptions() {
    const active = this._getActiveContext();
    const hasHeader =
      Boolean(this._config?.title) ||
      this._config?.show_current_value !== false ||
      active.isViewingOtherDay ||
      !active.schedule ||
      !active.entityId;
    const estimatedHeight = DEFAULT_CHART_HEIGHT + 30 + (hasHeader ? 34 : 0);
    const rows = Math.max(4, Math.ceil((estimatedHeight + 8) / 64));

    return {
      columns: 12,
      min_columns: 6,
      rows,
      min_rows: 3,
    };
  }

  connectedCallback() {
    this._isPreview = isInsidePreview(this);
    window.addEventListener(PREVIEW_EVENT, this._onPreviewChange);
    this._setupResizeObserver();

    if (!this._clockTimer) {
      this._clockTimer = window.setInterval(() => {
        if (this._refreshClock()) {
          this._syncFromHass();
          this._render();
        }
      }, 30000);
    }

    if (this._isPreview && this._config) {
      this._syncFromHass();
      this._render();
    }
  }

  disconnectedCallback() {
    window.removeEventListener(PREVIEW_EVENT, this._onPreviewChange);
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    if (this._clockTimer) {
      window.clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Clock, Schedule Resolution & Persistence                                   */
  /* -------------------------------------------------------------------------- */

  _refreshClock() {
    const { hour, day } = getHaClock(this._hass, this._clockCache);
    if (hour === this._currentHour && day === this._currentDay) {
      return false;
    }
    this._currentHour = hour;
    this._currentDay = day;
    return true;
  }

  _getActiveContext() {
    if (!this._isPreview && this.isConnected) {
      this._isPreview = isInsidePreview(this);
    }

    const todayKey = this._currentDay;
    const previewDay =
      this._isPreview &&
      activeEditorPreview.day &&
      activeEditorPreview.schedulesKey === this._schedulesKey
        ? activeEditorPreview.day
        : null;

    const selectedDay = previewDay || todayKey;
    const isViewingOtherDay = Boolean(previewDay && selectedDay !== todayKey);

    const schedule =
      (this._config?.schedules || []).find((s) =>
        s.days.includes(selectedDay)
      ) || null;

    return {
      todayKey,
      selectedDay,
      isViewingOtherDay,
      schedule,
      entityId: schedule?.entity || "",
    };
  }

  _snapValue(val) {
    const { min, max, step, decimals } = this._config;
    const clamped = Math.min(max, Math.max(min, val));
    const snapped = min + Math.round((clamped - min) / step) * step;
    const finalVal = Math.min(max, Math.max(min, snapped));
    return Number(finalVal.toFixed(decimals));
  }

  _buildDefaultCurve() {
    const { min, max } = this._config;
    if (min <= 17.5 && max >= 25.5) {
      return DEFAULT_CURVE_VALUES.map((val) => this._snapValue(val));
    }
    return DEFAULT_CURVE_VALUES.map((val) =>
      this._snapValue(min + ((val - 15) / 15) * (max - min))
    );
  }

  _syncFromHass() {
    if (!this._config || this._draggingHour !== null) return false;

    const { schedule, entityId } = this._getActiveContext();

    if (!schedule) {
      const changed =
        this._lastEntityId !== "__unassigned__" || !this._values;
      this._lastEntityId = "__unassigned__";
      this._lastRawState = "__unassigned__";
      this._values = this._buildDefaultCurve();
      this._isDefaultUnsaved = true;
      return changed;
    }

    if (!this._hass) {
      if (!this._values) {
        this._values = this._buildDefaultCurve();
        this._isDefaultUnsaved = true;
        return true;
      }
      return false;
    }

    const stateObj = entityId ? this._hass.states[entityId] : null;
    const rawState = !entityId
      ? "__unselected__"
      : stateObj
        ? stateObj.state
        : "__missing__";

    // Avoid snap-back during the brief round-trip right after saving the same helper
    const withinSaveGrace =
      Date.now() - this._lastSaveTime < 1500 &&
      entityId === this._lastSavedEntityId;
    if (
      withinSaveGrace &&
      this._lastSavedJson &&
      rawState !== this._lastSavedJson
    ) {
      return false;
    }

    if (
      entityId === this._lastEntityId &&
      rawState === this._lastRawState &&
      this._values
    ) {
      return false;
    }

    this._lastEntityId = entityId;
    this._lastRawState = rawState;

    if (
      rawState &&
      rawState !== "__unselected__" &&
      rawState !== "__missing__" &&
      rawState !== "unknown" &&
      rawState !== "unavailable" &&
      rawState.trim().startsWith("[")
    ) {
      try {
        const parsed = JSON.parse(rawState);
        if (
          Array.isArray(parsed) &&
          parsed.length === 24 &&
          parsed.every((v) => typeof v === "number" && Number.isFinite(v))
        ) {
          this._values = parsed.slice();
          this._isDefaultUnsaved = false;
          return true;
        }
      } catch (_err) {
        // Fall through to default preview curve
      }
    }

    this._values = this._buildDefaultCurve();
    this._isDefaultUnsaved = true;
    return true;
  }

  _saveValues() {
    const { entityId } = this._getActiveContext();
    if (!this._hass || !entityId || !this._values) return;

    const payload = JSON.stringify(this._values);
    this._lastSavedEntityId = entityId;
    this._lastSavedJson = payload;
    this._lastSaveTime = Date.now();
    this._isDefaultUnsaved = false;

    this._hass.callService("input_text", "set_value", {
      entity_id: entityId,
      value: payload,
    });
  }

  /* -------------------------------------------------------------------------- */
  /* DOM Construction & Event Handling                                          */
  /* -------------------------------------------------------------------------- */

  _buildDom() {
    this.shadowRoot.innerHTML = `
      <style>
        :host {
          display: block;
          height: 100%;
          --dcc-bg: var(
            --bubble-main-background-color,
            var(--ha-card-background, var(--card-background-color, #1c1c1e))
          );
          --dcc-radius: var(--bubble-border-radius, var(--ha-card-border-radius, 28px));
          --dcc-accent: var(--bubble-accent-color, var(--primary-color, #03a9f4));
          --dcc-text: var(--primary-text-color, #e1e1e1);
          --dcc-muted: var(--secondary-text-color, #9b9b9b);
          --dcc-border: var(
            --ha-card-border-color,
            color-mix(in srgb, var(--dcc-text) 10%, transparent)
          );
          font-family: var(--paper-font-body1_-_font-family, inherit);
        }

        ha-card {
          display: block;
          height: 100%;
          background: var(--dcc-bg);
          border-radius: var(--dcc-radius);
          border: var(--ha-card-border-width, 1px) solid var(--dcc-border);
          box-shadow: var(--bubble-box-shadow, var(--ha-card-box-shadow, none));
          overflow: visible;
          position: relative;
          box-sizing: border-box;
          user-select: none;
          -webkit-user-select: none;
        }

        .card-inner {
          display: flex;
          flex-direction: column;
          height: 100%;
          padding: 14px 12px 10px 12px;
          box-sizing: border-box;
        }

        .header {
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          min-height: 24px;
          padding: 0 4px 10px 4px;
        }

        .header.hidden {
          display: none;
        }

        .title {
          font-size: 15px;
          font-weight: 600;
          color: var(--dcc-text);
          letter-spacing: -0.01em;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .badges {
          display: flex;
          align-items: center;
          gap: 6px;
          margin-left: auto;
          flex-wrap: wrap;
          justify-content: flex-end;
        }

        .pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          height: 24px;
          padding: 0 10px;
          box-sizing: border-box;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          line-height: 1;
          font-variant-numeric: tabular-nums;
          color: var(--dcc-text);
          background: color-mix(in srgb, var(--dcc-accent) 16%, transparent);
          white-space: nowrap;
        }

        .pill-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--dcc-accent);
        }

        .pill.unsaved {
          color: var(--dcc-muted);
          background: color-mix(in srgb, var(--dcc-text) 8%, transparent);
          font-weight: 500;
        }

        .chart-wrap {
          position: relative;
          width: 100%;
          flex: 1 1 auto;
          height: ${DEFAULT_CHART_HEIGHT}px;
          min-height: 0;
        }

        .chart-svg {
          display: block;
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          touch-action: none;
          cursor: pointer;
          overflow: visible;
        }

        .chart-svg.disabled {
          cursor: default;
          opacity: 0.72;
        }

        .chart-svg.unassigned {
          cursor: default;
          opacity: 0.42;
          filter: grayscale(1);
        }

        .tooltip {
          position: absolute;
          top: 0;
          left: 0;
          transform: translate(-50%, -100%);
          pointer-events: none;
          padding: 5px 11px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          color: var(--dcc-text);
          background: var(--dcc-bg);
          border: 1px solid color-mix(in srgb, var(--dcc-accent) 55%, transparent);
          box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
          opacity: 0;
          transition: opacity 100ms ease;
          z-index: 5;
        }

        .tooltip.visible {
          opacity: 1;
        }

        .error-slot {
          flex: 0 0 auto;
        }

        .error-slot:empty {
          display: none;
        }

        .error-box {
          padding: 16px;
          border-radius: 16px;
          font-size: 13px;
          line-height: 1.45;
          color: var(--dcc-text);
          background: color-mix(in srgb, var(--error-color, #db4437) 14%, transparent);
          border: 1px solid color-mix(in srgb, var(--error-color, #db4437) 35%, transparent);
        }

        .error-box code {
          font-family: monospace;
          font-size: 12px;
        }
      </style>

      <ha-card>
        <div class="card-inner">
          <div class="header">
            <div class="title"></div>
            <div class="badges"></div>
          </div>
          <div class="chart-wrap">
            <div class="tooltip"></div>
            <svg class="chart-svg" role="application" aria-label="24-hour daily curve editor">
              <defs>
                <linearGradient id="dcc-grad-${this._uid}" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="var(--dcc-accent)" stop-opacity="0.30" />
                  <stop offset="100%" stop-color="var(--dcc-accent)" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <g class="chart-content"></g>
            </svg>
          </div>
          <div class="error-slot"></div>
        </div>
      </ha-card>
    `;

    this._headerEl = this.shadowRoot.querySelector(".header");
    this._titleEl = this.shadowRoot.querySelector(".title");
    this._badgesEl = this.shadowRoot.querySelector(".badges");
    this._chartWrap = this.shadowRoot.querySelector(".chart-wrap");
    this._tooltipEl = this.shadowRoot.querySelector(".tooltip");
    this._svg = this.shadowRoot.querySelector(".chart-svg");
    this._svgContent = this.shadowRoot.querySelector(".chart-content");
    this._errorSlot = this.shadowRoot.querySelector(".error-slot");

    this._bindPointerEvents();
    this._setupResizeObserver();
    this._domBuilt = true;
  }

  _applyThemeOverrides() {
    if (!this._config) return;
    if (this._config.accent_color) {
      this.style.setProperty("--dcc-accent", this._config.accent_color);
    } else {
      this.style.removeProperty("--dcc-accent");
    }
  }

  _setupResizeObserver() {
    if (
      !this._chartWrap ||
      this._resizeObserver ||
      typeof ResizeObserver === "undefined"
    ) {
      return;
    }
    this._resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        const widthChanged = w > 60 && w !== this._width;
        const heightChanged = h > 80 && h !== this._measuredHeight;
        if (widthChanged || heightChanged) {
          if (w > 60) this._width = w;
          if (h > 80) this._measuredHeight = h;
          this._render();
        }
      }
    });
    this._resizeObserver.observe(this._chartWrap);
  }

  _getMetrics() {
    const width = this._width || 420;
    const height = this._measuredHeight || DEFAULT_CHART_HEIGHT;
    const padTop = 18;
    const padBottom = 24;
    const padLeft = 12;
    const padRight = this._config?.show_y_axis !== false ? 44 : 12;

    const plotWidth = Math.max(100, width - padLeft - padRight);
    const plotHeight = Math.max(60, height - padTop - padBottom);
    const colWidth = plotWidth / 23;

    return {
      width,
      height,
      padTop,
      padBottom,
      padLeft,
      padRight,
      plotWidth,
      plotHeight,
      colWidth,
    };
  }

  _hourFromClientX(clientX, metrics) {
    const rect = this._svg.getBoundingClientRect();
    const localX = clientX - rect.left;
    const minInteractiveX = metrics.padLeft - metrics.colWidth * 0.6;
    const maxInteractiveX =
      metrics.padLeft + metrics.plotWidth + metrics.colWidth * 0.6;

    if (localX < minInteractiveX || localX > maxInteractiveX) {
      return null;
    }

    const idx = Math.round((localX - metrics.padLeft) / metrics.colWidth);
    return Math.max(0, Math.min(23, idx));
  }

  _valueFromClientY(clientY, metrics) {
    const rect = this._svg.getBoundingClientRect();
    const localY = clientY - rect.top;
    const ratio = Math.max(
      0,
      Math.min(1, 1 - (localY - metrics.padTop) / metrics.plotHeight)
    );
    const { min, max } = this._config;
    return this._snapValue(min + ratio * (max - min));
  }

  _bindPointerEvents() {
    // Prevent Bubble Card pop-up swipe-down listeners from intercepting vertical drags
    const stopTouch = (e) => e.stopPropagation();
    this._svg.addEventListener("touchstart", stopTouch, { passive: true });
    this._svg.addEventListener("touchmove", stopTouch, { passive: true });

    this._svg.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const { schedule, entityId } = this._getActiveContext();
      if (!schedule || !entityId || !this._values) return;

      const metrics = this._getMetrics();
      const hour = this._hourFromClientX(e.clientX, metrics);
      if (hour === null) return;

      e.preventDefault();
      e.stopPropagation();

      this._draggingHour = hour;
      this._hoverHour = hour;
      try {
        this._svg.setPointerCapture(e.pointerId);
      } catch (_err) {
        // Ignore if capture is unsupported
      }

      this._values[hour] = this._valueFromClientY(e.clientY, metrics);
      this._render();
    });

    this._svg.addEventListener("pointermove", (e) => {
      const { schedule, entityId } = this._getActiveContext();
      if (!schedule || !entityId || !this._values) return;
      const metrics = this._getMetrics();

      if (this._draggingHour !== null) {
        e.preventDefault();
        e.stopPropagation();
        const nextVal = this._valueFromClientY(e.clientY, metrics);
        if (this._values[this._draggingHour] !== nextVal) {
          this._values[this._draggingHour] = nextVal;
          this._render();
        }
        return;
      }

      if (e.pointerType === "mouse") {
        const hover = this._hourFromClientX(e.clientX, metrics);
        if (hover !== this._hoverHour) {
          this._hoverHour = hover;
          this._render();
        }
      }
    });

    const finishDrag = (e) => {
      if (this._draggingHour === null) return;
      e.preventDefault();
      e.stopPropagation();

      try {
        if (this._svg.hasPointerCapture(e.pointerId)) {
          this._svg.releasePointerCapture(e.pointerId);
        }
      } catch (_err) {
        // Ignore
      }

      this._draggingHour = null;
      this._saveValues();
      this._render();
    };

    this._svg.addEventListener("pointerup", finishDrag);
    this._svg.addEventListener("pointercancel", finishDrag);

    this._svg.addEventListener("pointerleave", () => {
      if (this._draggingHour === null && this._hoverHour !== null) {
        this._hoverHour = null;
        this._render();
      }
    });
  }

  /* -------------------------------------------------------------------------- */
  /* Formatting & Rendering                                                     */
  /* -------------------------------------------------------------------------- */

  _formatValue(val) {
    const { decimals, unit } = this._config;
    const num =
      Number.isInteger(val) && decimals === 0
        ? String(val)
        : Number(val).toFixed(decimals);
    return unit ? `${num}${unit}` : num;
  }

  _formatAxisTick(val) {
    const num =
      Math.abs(val - Math.round(val)) < 1e-6
        ? String(Math.round(val))
        : Number(val).toFixed(1);
    return this._config.unit ? `${num}${this._config.unit}` : num;
  }

  _render() {
    if (!this._domBuilt || !this._config) return;

    const { selectedDay, isViewingOtherDay, schedule, entityId } =
      this._getActiveContext();
    const dayMeta = WEEKDAY_BY_KEY[selectedDay] || WEEKDAYS[0];
    const isUnassigned = !schedule;

    const entityMissing = Boolean(
      !isUnassigned && entityId && this._hass && !this._hass.states[entityId]
    );

    if (entityMissing) {
      this._headerEl.classList.add("hidden");
      this._chartWrap.style.display = "none";
      this._errorSlot.innerHTML = `
        <div class="error-box">
          <strong>Entity not found (${escapeHtml(dayMeta.full)}):</strong>
          <code>${escapeHtml(entityId)}</code>
          <br />Open the card editor and select an existing <code>input_text</code> helper with max length 255.
        </div>
      `;
      return;
    }

    this._errorSlot.innerHTML = "";
    this._chartWrap.style.display = "block";
    this._svg.classList.toggle("unassigned", isUnassigned);
    this._svg.classList.toggle("disabled", !isUnassigned && !entityId);

    if (!this._values) {
      this._values = this._buildDefaultCurve();
      this._isDefaultUnsaved = true;
    }

    // 1. Header & Badges
    const showCurrent =
      this._config.show_current_value && !isUnassigned && !isViewingOtherDay;

    const badges = [];
    if (isUnassigned) {
      badges.push(
        `<span class="pill unsaved">No schedule for ${escapeHtml(dayMeta.full)}</span>`
      );
    } else {
      if (isViewingOtherDay) {
        badges.push(
          `<span class="pill"><span class="pill-dot"></span>Viewing ${escapeHtml(dayMeta.full)}</span>`
        );
      }
      if (!entityId) {
        badges.push(`<span class="pill unsaved">Select a helper to save</span>`);
      } else if (this._isDefaultUnsaved) {
        badges.push(`<span class="pill unsaved">Drag any point to save</span>`);
      }
      if (showCurrent) {
        const hrLabel = String(this._currentHour).padStart(2, "0");
        const currVal = this._formatValue(this._values[this._currentHour]);
        badges.push(
          `<span class="pill"><span class="pill-dot"></span>${hrLabel}:00 · ${escapeHtml(currVal)}</span>`
        );
      }
    }

    this._headerEl.classList.toggle(
      "hidden",
      !this._config.title && badges.length === 0
    );
    this._titleEl.textContent = this._config.title || "";
    this._badgesEl.innerHTML = badges.join("");

    // 2. Geometry & Points
    const m = this._getMetrics();
    const { min, max, show_gradient, highlight_current_hour, show_y_axis } =
      this._config;
    const showActiveHour =
      highlight_current_hour && !isUnassigned && !isViewingOtherDay;

    this._svg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);

    const points = this._values.map((val, hour) => {
      const clamped = Math.max(min, Math.min(max, val));
      const ratio = (clamped - min) / (max - min);
      return {
        hour,
        value: val,
        x: m.padLeft + hour * m.colWidth,
        y: m.padTop + (1 - ratio) * m.plotHeight,
        isDragging: this._draggingHour === hour,
        isHovered: this._hoverHour === hour,
        isCurrent: showActiveHour && this._currentHour === hour,
      };
    });

    const parts = [];
    const baselineY = m.padTop + m.plotHeight;

    // 3. Horizontal Grid Lines + Right Y-Axis Scale
    const intervals = m.plotHeight < 130 ? 3 : 4;
    for (let i = 0; i <= intervals; i++) {
      const ratio = i / intervals;
      const tickVal = min + ratio * (max - min);
      const y = m.padTop + (1 - ratio) * m.plotHeight;

      parts.push(
        `<line x1="${m.padLeft.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(m.padLeft + m.plotWidth).toFixed(1)}" y2="${y.toFixed(1)}" stroke="var(--dcc-text)" stroke-opacity="0.06" stroke-width="1" />`
      );

      if (show_y_axis) {
        parts.push(
          `<text x="${(m.padLeft + m.plotWidth + 8).toFixed(1)}" y="${(y + 3.5).toFixed(1)}" fill="var(--dcc-muted)" fill-opacity="0.58" font-size="10" font-weight="500" style="font-variant-numeric: tabular-nums;">${escapeHtml(this._formatAxisTick(tickVal))}</text>`
        );
      }
    }

    // 4. Vertical Slider Tracks (24 hours)
    for (const pt of points) {
      let stroke = "var(--dcc-text)";
      let opacity = 0.12;
      let strokeWidth = 1.25;

      if (pt.isCurrent) {
        stroke = "var(--dcc-accent)";
        opacity = 0.35;
        strokeWidth = 2;
      }
      if (pt.isHovered || pt.isDragging) {
        stroke = "var(--dcc-accent)";
        opacity = pt.isDragging ? 0.65 : 0.4;
        strokeWidth = pt.isDragging ? 2.5 : 2;
      }

      parts.push(
        `<line x1="${pt.x.toFixed(1)}" y1="${m.padTop.toFixed(1)}" x2="${pt.x.toFixed(1)}" y2="${baselineY.toFixed(1)}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" stroke-linecap="round" />`
      );
    }

    // 5. Gradient Area Fill & Smooth Monotone Spline
    const splinePath = buildMonotoneSplinePath(points);

    if (show_gradient) {
      const areaPath = `${splinePath} L ${points[23].x.toFixed(2)} ${baselineY.toFixed(2)} L ${points[0].x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
      parts.push(`<path d="${areaPath}" fill="url(#dcc-grad-${this._uid})" />`);
    }

    parts.push(
      `<path d="${splinePath}" fill="none" stroke="var(--dcc-accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />`
    );

    // 6. Draggable Nodes
    const compactDots = m.colWidth < 13;
    for (const pt of points) {
      if (pt.isDragging || pt.isCurrent || pt.isHovered) {
        const haloR = pt.isDragging ? 11 : pt.isHovered ? 8.5 : 7.5;
        const haloOpacity = pt.isDragging ? 0.28 : pt.isHovered ? 0.2 : 0.22;
        parts.push(
          `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${haloR}" fill="var(--dcc-accent)" fill-opacity="${haloOpacity}" />`
        );
      }

      const r = pt.isDragging
        ? 5.5
        : pt.isHovered
          ? 4.8
          : pt.isCurrent
            ? 4.5
            : compactDots
              ? 3.2
              : 3.8;
      parts.push(
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r}" fill="var(--dcc-bg)" stroke="var(--dcc-accent)" stroke-width="2.2" />`
      );
    }

    // 7. X-Axis Hour Labels (00 - 23)
    const showAllLabels = m.colWidth >= 13.5;
    const labelFontSize = m.colWidth >= 16 ? 10 : 9;
    const labelY = m.height - 5;

    for (const pt of points) {
      const isHighlighted = pt.isDragging || pt.isHovered || pt.isCurrent;
      if (!showAllLabels && pt.hour % 2 !== 0 && !isHighlighted) {
        continue;
      }

      const label = String(pt.hour).padStart(2, "0");
      const fill = isHighlighted ? "var(--dcc-accent)" : "var(--dcc-muted)";
      const opacity = isHighlighted ? 1 : 0.72;
      const weight = isHighlighted ? 700 : 500;

      parts.push(
        `<text x="${pt.x.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="${fill}" fill-opacity="${opacity}" font-size="${labelFontSize}" font-weight="${weight}" style="font-variant-numeric: tabular-nums;">${label}</text>`
      );
    }

    this._svgContent.innerHTML = parts.join("");

    // 8. Floating Drag Tooltip
    if (this._draggingHour !== null) {
      const pt = points[this._draggingHour];
      const hrStr = String(this._draggingHour).padStart(2, "0");
      this._tooltipEl.textContent = `${hrStr}:00 · ${this._formatValue(pt.value)}`;

      const clampedX = Math.max(48, Math.min(m.width - 48, pt.x));
      const tipY = Math.max(24, pt.y - 12);

      this._tooltipEl.style.left = `${clampedX}px`;
      this._tooltipEl.style.top = `${tipY}px`;
      this._tooltipEl.classList.add("visible");
    } else {
      this._tooltipEl.classList.remove("visible");
    }
  }
}

if (!customElements.get("daily-curve-card-editor")) {
  customElements.define("daily-curve-card-editor", DailyCurveCardEditor);
}

if (!customElements.get("daily-curve-card")) {
  customElements.define("daily-curve-card", DailyCurveCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "daily-curve-card")) {
  window.customCards.push({
    type: "daily-curve-card",
    name: "Daily Curve Card",
    description:
      "Modern 24-hour interactive curve editor with weekday schedules for Home Assistant.",
    preview: true,
  });
}

console.info(
  `%c DAILY-CURVE-CARD %c v${CARD_VERSION} `,
  "color: white; background: #03a9f4; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #03a9f4; background: #1c1c1e; font-weight: 700; border-radius: 0 4px 4px 0;"
);
