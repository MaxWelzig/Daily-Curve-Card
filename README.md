# Daily Curve Card

A custom 24-hour curve editor card for Home Assistant dashboards. It lets you drag 24 individual hourly sliders (00:00 to 23:00) connected by a smooth curve to set daily schedules for heating, lighting, fans, or any other numeric target.

<!-- Screenshot: Main card on the dashboard -->
![Daily Curve Card on Dashboard](images/dashboard-card2.png)

</br>

## Features

- 24 hourly vertical sliders (00 to 23): Drag any hour up or down to adjust its target value.
- Smooth curve without overshoot: Uses a monotone cubic spline so flat plateaus stay flat instead of dipping or bulging between points.
- Multiple weekday schedules: Assign different `input_text` helpers to different days of the week (for example, one curve for Mon - Fri and another for Sat & Sun) inside a single card.
- Built-in visual editor: Add schedules, assign weekdays, preview and edit other days right in the editor, adjust the scale, and toggle visual elements.
- Auto-saves on release: Changes write directly to the assigned `input_text` helper as soon as you let go of a slider.
- Bubble Card friendly: Automatically picks up Bubble Card theme variables when present and blocks touch-swipe propagation so dragging a slider down inside a Bubble Card pop-up will not swipe the pop-up closed.
- Responsive sizing: Works in Home Assistant Sections views, Masonry views, and pop-ups. On narrow mobile screens, odd hour labels hide automatically to prevent text overlap while keeping the current or active hour visible.

</br>

## How It Works

This card is frontend-only and does not require a custom backend integration.

Each schedule stores its 24 hourly values in a standard Home Assistant `input_text` helper as a plain JSON array of 24 numbers. Index `0` is `00:00` and index `23` is `23:00`:

```json
[17.5,17.5,17.5,17.5,18.5,23,25,25,21.5,18.5,17.5,17.5,17.5,17.5,18.5,20.5,23.5,25,25.5,25.5,24.5,20.5,17.5,17.5]
```

Because the values live in normal `input_text` helpers, they survive Home Assistant restarts automatically and can be read from Home Assistant blueprints, automations, templates, or Node-RED.

Important note about multiple schedules: Since Home Assistant's backend cannot read a dashboard card's configuration, the card only handles displaying and editing the right helper for each weekday. Your Home Assistant blueprint, automation, or Node-RED flow needs to match the same weekday grouping.

</br>

## Installation

### HACS

1. Open **HACS** in Home Assistant (or **Settings > Marketplace** on newer HA versions).
2. Click the three-dot menu in the top right and select **Custom repositories**.
3. Add the repository URL:
   ```text
   https://github.com/MaxWelzig/Daily-Curve-Card
   ```
4. Set the category/type to **Dashboard** and click **Add**.
5. Search for **Daily Curve Card**, open it, and click **Download**.
6. Hard-refresh your browser (`Ctrl+Shift+R` on Windows/Linux, `Cmd+Shift+R` on macOS). If you use the Home Assistant mobile app, reset the frontend cache under **Settings > Companion App > Debugging > Reset frontend cache**.

HACS automatically downloads the file to `/config/www/community/Daily-Curve-Card/daily-curve-card.js` and registers `/hacsfiles/Daily-Curve-Card/daily-curve-card.js` as a dashboard resource.

</br>

## Setup

### 1. Create the Storage Helper(s)

Create one `input_text` helper for each distinct schedule you want (for example, one for weekdays and one for weekends):

1. Go to **Settings > Devices & services > Helpers**.
2. Click **+ Create helper** and choose **Text**.
3. Give it a clear name, such as `Weekday Temperature Curve` (which creates `input_text.weekday_temperature_curve`).
4. Set **Maximum length** to **`255`**.
   - **Do not skip this step.** The default limit of 100 characters is too short to hold 24 decimal values in JSON format, and Home Assistant will reject saves if the limit is left at 100.
5. Repeat if you want additional curves (for example, `Weekend Temperature Curve`).

### 2. Add and Configure the Card

1. Open your dashboard in edit mode, click **+ Add Card**, and search for **Daily Curve Card**.
2. In the visual editor:
   - Title: Optional card title displayed at the top left. Leave blank to hide.
   - Schedules: Select your `input_text` helper for Schedule 1 and pick its weekdays (`Mon` through `Sun`). Click **+ Add Schedule** to add another helper for other days. Clicking a day that is already assigned to another schedule moves it automatically so no day can be assigned twice.
   - Preview: Click any assigned day (`Mon` through `Sun`) to inspect or edit that day's curve in the preview card on the right without changing what appears on your live dashboard. Today is marked with a small dot. Unassigned days are greyed out.
   - Scale & Appearance: Set your `min`, `max`, `step`, `unit`, optional `accent_color`, and display toggles.
3. Click Save. If a helper is brand new and empty, the card displays a default starter curve with a `Drag any point to save` badge. Dragging any point saves all 24 values into the helper.

<!-- Screenshot: Visual editor showing schedules and preview selector -->
![Visual Card Editor](images/card-editor.png)

<!-- Screenshot: Previewing another day in the editor or dragging a point with tooltip -->
![Dragging Tooltip and Day Preview](images/drag-tooltip.png)

</br>

## Configuration Reference

Everything can be configured through the visual editor, or directly in YAML if you prefer.

### Example YAML

```yaml
type: custom:daily-curve-card
title: Temperatures
schedules:
  - entity: input_text.weekday_temperature_curve
    days:
      - mon
      - tue
      - wed
      - thu
      - fri
  - entity: input_text.weekend_temperature_curve
    days:
      - sat
      - sun
min: 15
max: 30
step: 0.5
unit: °C
accent_color: ""
show_gradient: true
highlight_current_hour: true
show_current_value: true
show_y_axis: true
```

### Options

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `schedules` | list | *Required* | List of schedule objects, each containing an `entity` (`input_text`) and a `days` list (`mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`). |
| `title` | string | `""` | Optional header title on the top left. If blank and all badges are hidden, the header collapses to give the chart more space. |
| `min` | number | `15` | Lower bound of the Y-axis (`0` to `99`). |
| `max` | number | `30` | Upper bound of the Y-axis (`1` to `99.9`, must be greater than `min`). |
| `step` | number | `0.5` | Snap increment when dragging sliders (`0.1` to `10`). Also determines how many decimal places are shown. |
| `unit` | string | `"°C"` | Suffix shown on the Y-axis, drag tooltip, and current target badge. Can be left empty. |
| `accent_color` | string | `""` | Custom line/dot color. Accepts a hex code (`#ff9800`), CSS color, or Home Assistant color name (see list below). Leave blank to inherit your theme or Bubble Card accent color. |
| `show_gradient` | boolean | `true` | Draws a subtle accent-colored gradient fading down under the curve. |
| `highlight_current_hour` | boolean | `true` | Highlights the vertical track, dot, and hour label for the current hour (in HA server time). |
| `show_current_value` | boolean | `true` | Shows a top-right pill badge with the current hour and its target value (for example, `14:00 · 18.5°C`). |
| `show_y_axis` | boolean | `true` | Shows the value scale along the right side of the chart. |

### Supported Home Assistant Color Names

When setting `accent_color`, you can type any valid CSS color or one of these built-in HA color names (they automatically map to `var(--<name>-color)`):

`primary`, `accent`, `red`, `pink`, `purple`, `deep-purple`, `indigo`, `blue`, `light-blue`, `cyan`, `teal`, `green`, `light-green`, `lime`, `yellow`, `amber`, `orange`, `deep-orange`, `brown`, `grey`, `blue-grey`

</br>

## Blueprints (Recommended)

The easiest way to connect your Daily-Curve-Card helpers to real devices is with the included Home Assistant blueprints. Once imported, you configure everything through Home Assistant's regular point-and-click automation GUI with no YAML required.

Note: HACS only installs and updates `daily-curve-card.js`. Blueprints are imported separately using the import button or link below. More blueprints for things like lighting brightness and fan speeds are planned for the future.

### Daily Heating/Cooling Curve Schedule
(**daily_temperature_curve.yaml**)

Applies hourly target temperatures from a Daily-Curve-Card `input_text` helper to one or more `climate` entities (such as radiator thermostats) on selected weekdays.

[![Open your Home Assistant instance and show the blueprint import dialog with a specific blueprint pre-filled.](https://my.home-assistant.io/badges/blueprint_import.svg)](https://my.home-assistant.io/redirect/blueprint_import/?blueprint_url=https%3A%2F%2Fgithub.com%2FMaxWelzig%2FDaily-Curve-Card%2Fblob%2Fmain%2Fblueprints%2Fdaily_temperature_curve.yaml)


What it does:
- Triggers at the start of every hour, 3 seconds after you finish dragging a point on the card, or when Home Assistant starts up.
- Rounds the target temperature to your thermostat's configured step size (for example, `0.5` or `1.0` degrees).
- Skips sending commands to thermostats that are already set to the target temperature, which avoids unnecessary wakeups on battery-powered devices.
- Optionally leaves thermostats turned off if you manually switched them off.

How to import and set it up:

1. Click the **Import Blueprint** button above, or go to **Settings > Automations & scenes > Blueprints > Import Blueprint** and paste this URL:
   ```text
   https://github.com/MaxWelzig/Daily-Curve-Card/blob/main/blueprints/daily_temperature_curve.yaml
   ```
2. Open **Daily Heating/Cooling Curve Schedule** from your Blueprints list to create an automation:
   - Input Text Helper: Select the `input_text` helper for this schedule.
   - Active Days: Select the weekdays this helper should control (matching your card setup, such as Mon - Fri).
   - Thermostats: Select one or more `climate` entities to control.
   - Temperature Step Size: Set the increment your thermostats support (default is `0.5`).
   - Skip thermostats turned off: Keep enabled if manually turned-off thermostats should stay off.
3. Click **Save** and give the automation a clear name (for example, `Heating - Weekdays`).
4. If you have a second helper for other days (such as Sat & Sun), create a second automation from the same blueprint with the weekend helper and days selected.

<!-- Screenshot: Blueprint configuration form in Home Assistant -->
![Daily Temperature Curve Blueprint](images/blueprint-temperature.png)

</br>

## Reading Values in Automations (Manual & Node-RED)

If you prefer writing your own YAML templates or using Node-RED instead of the blueprint above, you can read the `input_text` helpers directly.

### Home Assistant: Template Sensor

Creating a template sensor gives you a clean numeric entity for the current target temperature, which you can display on other cards or use as a trigger in automations.

Single schedule (same curve every day):

```yaml
template:
  - sensor:
      - name: "Living Room Target Temperature"
        unique_id: living_room_target_temperature
        unit_of_measurement: "°C"
        device_class: temperature
        state: >
          {% set raw = states('input_text.daily_temperature_curve') %}
          {% if raw not in ['unknown', 'unavailable', ''] %}
            {{ (raw | from_json)[now().hour] }}
          {% else %}
            18.0
          {% endif %}
```

### Home Assistant: Applying the Target to a Thermostat

Trigger whenever the template sensor changes (which happens automatically at the top of each hour and immediately whenever you drag the current hour on the card):

```yaml
automation:
  - alias: "Living Room - Sync Heating Curve to Thermostat"
    trigger:
      - platform: state
        entity_id: sensor.living_room_target_temperature
    condition:
      - condition: numeric_state
        entity_id: sensor.living_room_target_temperature
        above: 5
    action:
      - service: climate.set_temperature
        target:
          entity_id: climate.living_room_radiator
        data:
          temperature: "{{ states('sensor.living_room_target_temperature') | float }}"
```

### Node-RED

If you drive your heating from Node-RED, trigger your flow every hour (with an Inject node or Cron-Plus) and on state changes of your `input_text` helpers, then parse the active hour in a Function node.

Single schedule (helper state in `msg.payload`):

```javascript
const curve = JSON.parse(msg.payload);
const hour = new Date().getHours();
msg.payload = curve[hour];
return msg;
```

Weekday vs. Weekend schedules (reading directly from Home Assistant global context):

```javascript
const states = global.get("homeassistant").homeAssistant.states;
const now = new Date();
const day = now.getDay(); // 0 = Sun, 6 = Sat
const isWeekend = day === 0 || day === 6;

const entityId = isWeekend
  ? "input_text.weekend_temperature_curve"
  : "input_text.weekday_temperature_curve";

const raw = states[entityId]?.state;
if (!raw || !raw.startsWith("[")) {
  return null;
}

const curve = JSON.parse(raw);
msg.payload = curve[now.getHours()];
return msg;
```

*(Make sure your Node-RED container timezone matches Home Assistant's timezone so `new Date().getHours()` and `getDay()` stay aligned.)*

</br>

## Theming & Bubble Card Integration

The card reads these CSS variables in order of priority, so it blends into Bubble Card layouts and standard Home Assistant themes without extra configuration:

- Background: `--bubble-main-background-color`, then `--ha-card-background`, then `--card-background-color`
- Border radius: `--bubble-border-radius`, then `--ha-card-border-radius` (fallback `28px`)
- Accent color: `accent_color` option, then `--bubble-accent-color`, then `--primary-color`
- Shadow: `--bubble-box-shadow`, then `--ha-card-box-shadow`

<!-- Screenshot: Card inside a Bubble Card pop-up -->
![Inside Bubble Card Pop-up](images/bubble-popup.png)

</br>

## Troubleshooting & Notes

- Values do not save after dragging: Check the `input_text` helper under **Settings > Devices & services > Helpers** and verify **Maximum length** is set to `255`. A 24-element decimal array is roughly 110 to 130 characters long and will fail silently if the helper is capped at 100.
- Unassigned days show a greyed-out chart: If today is not assigned to any schedule in the card editor, the card renders greyed out and read-only with a `No schedule for <Day>` pill until you assign that day to a schedule.

</br>

## Contact

If you have any questions, run into issues, or have suggestions, feel free to send an email to [contact@zeropoint.com.na](mailto:contact@zeropoint.com.na).

</br>

## License

MIT License. See [LICENSE](LICENSE) for details.
