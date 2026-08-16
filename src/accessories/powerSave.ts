import { PlatformAccessory } from 'homebridge';
import { SwitchGroupAccessory, SwitchOption } from './switchGroup.js';
import { SpaNETHomebridgePlatform } from '../platform.js';
import { SpaSnapshot } from '../types.js';

/**
 * A power save level the spa can be in, pairing the SpaNET API's numeric mode with the switch
 * shown in HomeKit.
 */
interface PowerSaveMode extends SwitchOption {
  /** The numeric mode as reported by the settings summary and used when selecting the mode. */
  mode: number;
}

/** Power saving disabled, applied when the active power save switch is turned off. */
const POWER_SAVE_OFF: PowerSaveMode = { key: 'OFF', mode: 1, label: 'Off' };

const POWER_SAVE_MODES: PowerSaveMode[] = [
  { key: 'LOW', mode: 2, label: 'Low' },
  { key: 'HIGH', mode: 3, label: 'High' },
];

/**
 * Exposes the spa power save setting as two mutually exclusive HomeKit switches (Low, High).
 * Turning one on selects that level and turning the active one off disables power saving, so both
 * switches being off means the spa heats and filters without restriction. Power saving limits
 * heating during peak electricity hours and is independent of the spa's operation mode.
 */
export class PowerSaveAccessory extends SwitchGroupAccessory<PowerSaveMode> {
  constructor(platform: SpaNETHomebridgePlatform, accessory: PlatformAccessory) {
    super(platform, accessory, POWER_SAVE_MODES);
  }

  protected offOption(): PowerSaveMode | undefined {
    return POWER_SAVE_OFF;
  }

  protected isSelected(option: PowerSaveMode, snapshot: SpaSnapshot): boolean {
    return snapshot.information.settingsSummary.powersaveTimer.mode === option.mode;
  }

  protected select(option: PowerSaveMode): Promise<void> {
    return this.api.setPowerSave(this.spaId, option.mode);
  }
}
