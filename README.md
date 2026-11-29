# Daily Curve Card

A modern, Bubble-Card-friendly 24-hour curve editor for Home Assistant. Drag individual hourly sliders (`00`–`23`) connected by a smooth monotone curve to define daily schedules for heating, lighting, fans, or any numeric target.

## Features

- **24 independent vertical sliders (`00`–`23`)** with single-axis drag locking so finger drift never alters neighboring hours
- **Bubble Card & HA theme integration** with touch-scroll protection inside Bubble Card pop-ups
- **Home Assistant server timezone support** so the current-hour indicator stays accurate while traveling
- **Native visual editor** with customizable scale (`min`, `max`, `step`, `unit`), accent color, and display toggles
- **Automation-agnostic storage** using a single standard `input_text` helper per curve

## Installation (HACS)

1. Open **HACS** in Home Assistant.
2. Click the three-dot menu (top right) and select **Custom repositories**.
3. Add `https://github.com/MaxWelzig/daily-curve-card` with category **Dashboard**.
4. Search for **Daily Curve Card**, click **Download**, and refresh your browser.

## Setup

### 1. Create a Storage Helper
1. Go to **Settings → Devices & services → Helpers → + Create helper → Text**.
2. Give it a name (e.g., `Daily Temperature Curve`).
3. Set **Maximum length** to **`255`** *(required — 24 decimal values exceed the default 100-character limit)*.

### 2. Add the Card
Click **+ Add Card** on any dashboard (or inside a Bubble Card Pop-up), search for **Daily Curve Card**, and pick your `input_text` helper in the visual editor. Drag any point to initialize and save the curve.

## Reading Values in Automations

The helper stores a 24-number JSON array indexed `0` (00:00) through `23` (23:00).

**Home Assistant (Jinja2 template):**
```jinja
{{ (states('input_text.daily_temperature_curve') | from_json)[now().hour] }}
