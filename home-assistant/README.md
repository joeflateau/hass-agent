# Home Assistant Integration

This directory contains Home Assistant components and configurations for the hass-agent macOS system monitor.

## Directory Structure

```
home-assistant/
├── README.md                       # This file
├── sample-lovelace-config.yaml     # Example dashboard configurations
└── custom-cards/                   # Custom Lovelace cards
    ├── README.md                   # Custom card documentation
    └── lol-status-card.js          # League of Legends status card
```

## Quick Start

1. **Agent Setup**: Make sure the hass-agent is running on your macOS system and publishing to your MQTT broker
2. **Custom Cards**: Copy cards from `custom-cards/` to your Home Assistant `config/www/` directory
3. **Configuration**: Use examples from `sample-lovelace-config.yaml` to set up your dashboard

## Available Components

### Mac music

See [Now Playing contract](../media/README.md) for default-on GUI-session metadata,
four media buttons, correlated frame requests through HA `mqtt.publish`, and
availability/unknown-outcome semantics. For native HA media cards and standard
`media_player` services, install [Hass Agent Overlay](../custom_components/hass_agent_overlay/README.md).
Enable it once to add a Media entity to every existing and future hass-agent
MQTT Mac. Sensors/buttons remain available without the companion. HA's native
MQTT platform itself does not support `media_player` discovery.

### Custom Cards

- **LoL Status Card** (`custom-cards/lol-status-card.js`) - Real-time League of Legends game monitoring

### Sensors Provided by hass-agent

The agent publishes the following sensors to Home Assistant via MQTT discovery:

#### Battery Sensors

- `sensor.{device_id}_battery_level` - Battery percentage
- `binary_sensor.{device_id}_battery_charging` - Charging status
- `binary_sensor.{device_id}_ac_power` - AC power connection
- `sensor.{device_id}_time_remaining_to_empty` - Time until battery empty
- `sensor.{device_id}_time_remaining_to_full` - Time until battery full

#### System Sensors

- `sensor.{device_id}_uptime` - System uptime in minutes
- `sensor.{device_id}_display_status` - Display status summary
- `sensor.{device_id}_external_display_count` - Number of external displays
- `binary_sensor.{device_id}_builtin_display_online` - Built-in display status
- `sensor.{device_id}_display_info` - Detailed display information

#### League of Legends Sensors

- `binary_sensor.{device_id}_lol_in_game` - Currently in a LoL game
- `sensor.{device_id}_lol_game_mode` - Current game mode
- `sensor.{device_id}_lol_game_time` - Game time in seconds
- `sensor.{device_id}_lol_champion` - Current champion name
- `sensor.{device_id}_lol_level` - Champion level
- `sensor.{device_id}_lol_gold` - Current gold amount
- `sensor.{device_id}_lol_kills` - Kill count
- `sensor.{device_id}_lol_deaths` - Death count
- `sensor.{device_id}_lol_assists` - Assist count
- `sensor.{device_id}_lol_game_info` - Combined LoL data (used by custom card)

#### Command Buttons

- `button.{device_id}_lock_screen` - Lock the current macOS session
- `button.{device_id}_sleep_display` - Sleep the Mac's displays
- `sensor.{device_id}_last_command` - Diagnostic command result and timestamp

Command buttons publish exact allowlisted IDs to
`hass-agent/{device_id}/command`; the agent does not execute arbitrary MQTT
payloads. Lock Screen calls macOS's native lock function through
`login.framework` and does not require AppleScript or Accessibility permission.
Before locking, it terminates same-user Spotify on that Mac (not just playback)
as well as the existing League game cleanup. Spotify's bundle and PID identity
are verified before signaling; absent Spotify does not prevent locking.

## Installation

1. **Install hass-agent**: Build and run the agent on your macOS system
2. **Configure MQTT**: Ensure your Home Assistant MQTT integration is set up
3. **Add Custom Cards**: Copy any desired custom cards to your `config/www/` directory
4. **Configure Lovelace**: Add resource references and card configurations

## Automation Ideas

- Get notified when your Mac's battery is low
- Track gaming sessions and time played
- Monitor system health and uptime
- Lock a Mac or sleep its display from an automation or dashboard
- Alert when external displays are connected/disconnected
- Create gaming mode automations based on LoL game status

## Support

For issues with:

- **Agent functionality**: Check the main project README and logs
- **Custom cards**: See individual card documentation in `custom-cards/`
- **Home Assistant integration**: Verify MQTT broker connection and entity states
