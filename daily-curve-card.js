/**
 * Daily Curve Card
 * A modern, Bubble-Card-friendly 24-hour curve editor for Home Assistant.
 * Stores 24 numeric values (hours 00-23) as a JSON array in an input_text helper.
 */

const CARD_VERSION = "1.0.0";
const DEFAULT_CHART_HEIGHT = 220;
const DEFAULT_CURVE_VALUES = [
  17.5, 17.5, 17.5, 17.5, 18.5, 23,
  25, 25, 21.5, 18.5, 17.5, 17.5,
  17.5, 17.5, 18.5, 20.5, 23.5, 25,
  25.5, 25.5, 24.5, 20.5, 17.5, 17.5,
];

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

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getStepDecimals(step) {
  const s = String(step);
  if (!s.includes(".")) return 0;
  return Math.min(3, s.split(".")[1].length);
}

function resolveColor(color) {
  if (!color || typeof color !== "string") return "";
  const trimmed = color.trim();
  if (!trimmed) return "";
  if (HA_COLOR_NAMES.has(trimmed.toLowerCase())) {
    return `var(--${trimmed.toLowerCase()}-color)`;
  }
  return trimmed;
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
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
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

class DailyCurveCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });

    this._uid = Math.random().toString(36).slice(2, 9);
    this._config = null;
    this._hass = null;

    this._values = null;
    this._isDefaultUnsaved = false;
    this._lastRawState = undefined;
    this._lastSavedJson = null;
    this._lastSaveTime = 0;

    this._draggingHour = null;
    this._hoverHour = null;
    this._width = 420;
    this._measuredHeight = null;

    this._cachedTimeZone = undefined;
    this._hourFormatter = null;
    this._lastHourCheck = 0;
    this._currentHour = new Date().getHours();

    this._domBuilt = false;
    this._resizeObserver = null;
    this._clockTimer = null;
  }

  /* -------------------------------------------------------------------------- */
  /* Home Assistant Lovelace Card API                                           */
  /* -------------------------------------------------------------------------- */

  static getStubConfig() {
    return {
      entity: "",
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
  }

  static getConfigForm() {
    return {
      schema: [
        {
          name: "entity",
          required: true,
          selector: { entity: { domain: "input_text" } },
        },
        {
          name: "title",
          selector: { text: {} },
        },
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
            {
              name: "unit",
              selector: { text: {} },
            },
          ],
        },
        {
          name: "accent_color",
          selector: { text: {} },
        },
        { name: "show_gradient", selector: { boolean: {} } },
        { name: "highlight_current_hour", selector: { boolean: {} } },
        { name: "show_current_value", selector: { boolean: {} } },
        { name: "show_y_axis", selector: { boolean: {} } },
      ],
      computeLabel: (schema) => {
        const labels = {
          entity: "Curve Storage Helper (input_text)",
          title: "Title",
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
      },
      computeHelper: (schema) => {
        const helpers = {
          entity: "Text helper with maximum length set to 255.",
          accent_color:
            "Hex (#ff9800), HA color name (amber), or leave blank for theme default.",
          show_gradient:
            "Adds a soft color gradient fading down beneath the curve line.",
          highlight_current_hour:
            "Indicates the current hour on the chart.",
          show_current_value:
            "Displays a top-right badge showing the target value for the current hour.",
        };
        return helpers[schema.name] || undefined;
      },
    };
  }

  setConfig(config) {
    if (!config) {
      throw new Error("Invalid configuration for Daily Curve Card.");
    }

    const rawMin = Number(config.min ?? 15);
    const rawMax = Number(config.max ?? 30);
    const min = Number.isFinite(rawMin) ? Math.max(0, Math.min(99, rawMin)) : 15;
    const max =
      Number.isFinite(rawMax) && rawMax > min
        ? Math.min(99.9, rawMax)
        : Math.min(99.9, min + 1);

    const rawStep = Number(config.step ?? 0.5);
    const step = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 0.5;

    this._config = {
      entity: config.entity || "",
      title: config.title ?? "",
      min,
      max,
      step,
      decimals: getStepDecimals(step),
      unit: config.unit !== undefined ? String(config.unit) : "°C",
      accent_color: resolveColor(config.accent_color),
      show_gradient: config.show_gradient !== false,
      highlight_current_hour: config.highlight_current_hour !== false,
      show_current_value: config.show_current_value !== false,
      show_y_axis: config.show_y_axis !== false,
    };

    // Reset cached raw state so values re-evaluate against new min/max if unsaved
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
    let hourChanged = false;

    if (tz !== this._cachedTimeZone || nowMs - this._lastHourCheck >= 15000) {
      this._lastHourCheck = nowMs;
      const haHour = this._getCurrentHour();
      if (haHour !== this._currentHour) {
        this._currentHour = haHour;
        hourChanged = true;
      }
    }

    if (this._syncFromHass() || hourChanged) {
      this._render();
    }
  }

  getCardSize() {
    return Math.max(4, Math.ceil((DEFAULT_CHART_HEIGHT + 64) / 50));
  }

  getGridOptions() {
    const hasHeader =
      Boolean(this._config?.title) ||
      this._config?.show_current_value !== false ||
      !this._config?.entity;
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
    this._setupResizeObserver();
    if (!this._clockTimer) {
      this._clockTimer = window.setInterval(() => {
        const hr = this._getCurrentHour();
        if (hr !== this._currentHour) {
          this._currentHour = hr;
          this._render();
        }
      }, 30000);
    }
  }

  disconnectedCallback() {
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
  /* Time, Data Parsing & Persistence                                           */
  /* -------------------------------------------------------------------------- */

  _getCurrentHour() {
    const tz = this._hass?.config?.time_zone;
    if (tz) {
      try {
        if (tz !== this._cachedTimeZone || !this._hourFormatter) {
          this._hourFormatter = new Intl.DateTimeFormat("en-US", {
            timeZone: tz,
            hour: "numeric",
            hourCycle: "h23",
          });
          this._cachedTimeZone = tz;
        }
        const parts = this._hourFormatter.formatToParts(new Date());
        const hourPart = parts.find((p) => p.type === "hour");
        if (hourPart) {
          const parsed = Number.parseInt(hourPart.value, 10);
          if (Number.isFinite(parsed)) {
            return parsed % 24;
          }
        }
      } catch (_err) {
        this._hourFormatter = null;
        this._cachedTimeZone = tz;
      }
    } else {
      this._cachedTimeZone = null;
      this._hourFormatter = null;
    }
    return new Date().getHours();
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
    return DEFAULT_CURVE_VALUES.map((val) => {
      const ratio = (val - 15) / (30 - 15);
      return this._snapValue(min + ratio * (max - min));
    });
  }

  _syncFromHass() {
    if (!this._hass || !this._config) return false;
    if (this._draggingHour !== null) return false;

    const entityId = this._config.entity;
    const stateObj = entityId ? this._hass.states[entityId] : null;
    const rawState = !entityId
      ? "__unselected__"
      : stateObj
        ? stateObj.state
        : "__missing__";

    // Avoid snap-back during the brief round-trip right after saving
    const withinSaveGrace = Date.now() - this._lastSaveTime < 1500;
    if (withinSaveGrace && this._lastSavedJson && rawState !== this._lastSavedJson) {
      return false;
    }

    if (rawState === this._lastRawState && this._values) {
      return false;
    }

    this._lastRawState = rawState;

    if (rawState === "__unselected__" || rawState === "__missing__") {
      this._values = this._buildDefaultCurve();
      this._isDefaultUnsaved = true;
      return true;
    }

    if (
      rawState &&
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
    if (!this._hass || !this._config?.entity || !this._values) return;

    const payload = JSON.stringify(this._values);
    this._lastSavedJson = payload;
    this._lastSaveTime = Date.now();
    this._isDefaultUnsaved = false;

    this._hass.callService("input_text", "set_value", {
      entity_id: this._config.entity,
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
        }

        .pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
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
    if (!this._chartWrap || this._resizeObserver || typeof ResizeObserver === "undefined") {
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
    const showY = this._config?.show_y_axis !== false;

    const padTop = 18;
    const padBottom = 24;
    const padLeft = 12;
    const padRight = showY ? 44 : 12;

    const plotWidth = Math.max(100, width - padLeft - padRight);
    const plotHeight = Math.max(60, height - padTop - padBottom);
    const colWidth = plotWidth / 23;

    return { width, height, padTop, padBottom, padLeft, padRight, plotWidth, plotHeight, colWidth };
  }

  _hourFromClientX(clientX, metrics) {
    const rect = this._svg.getBoundingClientRect();
    const localX = clientX - rect.left;
    const maxInteractiveX = metrics.padLeft + metrics.plotWidth + metrics.colWidth * 0.6;
    const minInteractiveX = metrics.padLeft - metrics.colWidth * 0.6;

    if (localX < minInteractiveX || localX > maxInteractiveX) {
      return null;
    }

    const idx = Math.round((localX - metrics.padLeft) / metrics.colWidth);
    return Math.max(0, Math.min(23, idx));
  }

  _valueFromClientY(clientY, metrics) {
    const rect = this._svg.getBoundingClientRect();
    const localY = clientY - rect.top;
    const ratio = 1 - (localY - metrics.padTop) / metrics.plotHeight;
    const clampedRatio = Math.max(0, Math.min(1, ratio));
    const { min, max } = this._config;
    return this._snapValue(min + clampedRatio * (max - min));
  }

  _bindPointerEvents() {
    // Prevent Bubble Card pop-up swipe-down listeners from intercepting vertical drags
    const stopTouchPropagation = (e) => {
      e.stopPropagation();
    };
    this._svg.addEventListener("touchstart", stopTouchPropagation, { passive: true });
    this._svg.addEventListener("touchmove", stopTouchPropagation, { passive: true });

    this._svg.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!this._config?.entity || !this._values) return;

      const metrics = this._getMetrics();
      const hour = this._hourFromClientX(e.clientX, metrics);
      if (hour === null) return;

      e.preventDefault();
      e.stopPropagation();

      // Lock strictly to this single hour until release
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
      if (!this._config?.entity || !this._values) return;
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

  _formatValue(val, includeUnit = true) {
    const { decimals, unit } = this._config;
    const num =
      Number.isInteger(val) && decimals === 0
        ? String(val)
        : Number(val).toFixed(decimals);
    return includeUnit && unit ? `${num}${unit}` : num;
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

    const entityId = this._config.entity;
    const entityMissing = Boolean(
      entityId && this._hass && !this._hass.states[entityId]
    );

    if (entityMissing) {
      this._headerEl.classList.add("hidden");
      this._chartWrap.style.display = "none";
      this._errorSlot.innerHTML = `
        <div class="error-box">
          <strong>Entity not found:</strong> <code>${escapeHtml(entityId)}</code>
          <br />Open the card editor and select an existing <code>input_text</code> helper with max length 255.
        </div>
      `;
      return;
    }

    this._errorSlot.innerHTML = "";
    this._chartWrap.style.display = "block";
    this._svg.classList.toggle("disabled", !entityId);

    if (!this._values) {
      this._values = this._buildDefaultCurve();
      this._isDefaultUnsaved = true;
    }

    // 1. Header & Badges
    const hasTitle = Boolean(this._config.title);
    const showCurrent = this._config.show_current_value;
    const showHeader =
      hasTitle || showCurrent || !entityId || this._isDefaultUnsaved;

    this._headerEl.classList.toggle("hidden", !showHeader);
    this._titleEl.textContent = this._config.title || "";

    const badges = [];
    if (!entityId) {
      badges.push(`<span class="pill unsaved">Select a helper to save</span>`);
    } else if (this._isDefaultUnsaved) {
      badges.push(`<span class="pill unsaved">Drag any point to save</span>`);
    }
    if (showCurrent) {
      const hr = this._currentHour;
      const hrLabel = String(hr).padStart(2, "0");
      const currVal = this._formatValue(this._values[hr], true);
      badges.push(
        `<span class="pill"><span class="pill-dot"></span>${hrLabel}:00 · ${escapeHtml(currVal)}</span>`
      );
    }
    this._badgesEl.innerHTML = badges.join("");

    // 2. Geometry & Points
    const m = this._getMetrics();
    const { min, max, show_gradient, highlight_current_hour, show_y_axis } = this._config;

    this._svg.setAttribute("viewBox", `0 0 ${m.width} ${m.height}`);

    const yForValue = (val) => {
      const clamped = Math.max(min, Math.min(max, val));
      const ratio = (clamped - min) / (max - min);
      return m.padTop + (1 - ratio) * m.plotHeight;
    };

    const points = this._values.map((val, hour) => ({
      hour,
      value: val,
      x: m.padLeft + hour * m.colWidth,
      y: yForValue(val),
    }));

    const parts = [];
    const baselineY = m.padTop + m.plotHeight;

    // 3. Faint Horizontal Grid Lines + Right Y-Axis Scale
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
    for (let h = 0; h < 24; h++) {
      const x = points[h].x;
      const isDragging = this._draggingHour === h;
      const isHovered = this._hoverHour === h;
      const isCurrent = highlight_current_hour && this._currentHour === h;

      let stroke = "var(--dcc-text)";
      let opacity = 0.12;
      let strokeWidth = 1.25;

      if (isCurrent) {
        stroke = "var(--dcc-accent)";
        opacity = 0.35;
        strokeWidth = 2;
      }
      if (isHovered || isDragging) {
        stroke = "var(--dcc-accent)";
        opacity = isDragging ? 0.65 : 0.4;
        strokeWidth = isDragging ? 2.5 : 2;
      }

      parts.push(
        `<line x1="${x.toFixed(1)}" y1="${m.padTop.toFixed(1)}" x2="${x.toFixed(1)}" y2="${baselineY.toFixed(1)}" stroke="${stroke}" stroke-opacity="${opacity}" stroke-width="${strokeWidth}" stroke-linecap="round" />`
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
    for (let h = 0; h < 24; h++) {
      const pt = points[h];
      const isDragging = this._draggingHour === h;
      const isHovered = this._hoverHour === h;
      const isCurrent = highlight_current_hour && this._currentHour === h;

      if (isDragging || isCurrent || isHovered) {
        const haloR = isDragging ? 11 : isHovered ? 8.5 : 7.5;
        const haloOpacity = isDragging ? 0.28 : isHovered ? 0.2 : 0.22;
        parts.push(
          `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${haloR}" fill="var(--dcc-accent)" fill-opacity="${haloOpacity}" />`
        );
      }

      const r = isDragging ? 5.5 : isHovered ? 4.8 : isCurrent ? 4.5 : compactDots ? 3.2 : 3.8;
      parts.push(
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r}" fill="var(--dcc-bg)" stroke="var(--dcc-accent)" stroke-width="2.2" />`
      );
    }

    // 7. X-Axis Hour Labels (00 - 23)
    // On very narrow screens, thin out labels so digits never overlap
    const showAllLabels = m.colWidth >= 13.5;
    const labelFontSize = m.colWidth >= 16 ? 10 : 9;
    const labelY = m.height - 5;

    for (let h = 0; h < 24; h++) {
      const isActive = this._draggingHour === h || this._hoverHour === h;
      const isCurrent = highlight_current_hour && this._currentHour === h;

      if (!showAllLabels && h % 2 !== 0 && !isActive && !isCurrent) {
        continue;
      }

      const label = String(h).padStart(2, "0");
      const fill = isActive || isCurrent ? "var(--dcc-accent)" : "var(--dcc-muted)";
      const opacity = isActive || isCurrent ? 1 : 0.72;
      const weight = isActive || isCurrent ? 700 : 500;

      parts.push(
        `<text x="${points[h].x.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" fill="${fill}" fill-opacity="${opacity}" font-size="${labelFontSize}" font-weight="${weight}" style="font-variant-numeric: tabular-nums;">${label}</text>`
      );
    }

    this._svgContent.innerHTML = parts.join("");

    // 8. Floating Drag Tooltip
    if (this._draggingHour !== null) {
      const pt = points[this._draggingHour];
      const hrStr = String(this._draggingHour).padStart(2, "0");
      this._tooltipEl.textContent = `${hrStr}:00 · ${this._formatValue(pt.value, true)}`;

      // Clamp horizontally so hours 00 and 23 never clip outside the card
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

if (!customElements.get("daily-curve-card")) {
  customElements.define("daily-curve-card", DailyCurveCard);
}

window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "daily-curve-card")) {
  window.customCards.push({
    type: "daily-curve-card",
    name: "Daily Curve Card",
    description:
      "Modern 24-hour interactive curve editor for heating schedules and hourly targets.",
    preview: true,
  });
}

console.info(
  `%c DAILY-CURVE-CARD %c v${CARD_VERSION} `,
  "color: white; background: #03a9f4; font-weight: 700; border-radius: 4px 0 0 4px;",
  "color: #03a9f4; background: #1c1c1e; font-weight: 700; border-radius: 0 4px 4px 0;"
);
